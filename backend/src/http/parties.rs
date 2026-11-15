use axum::Json;
use axum::extract::{Path, Query, RawQuery, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::custom_properties::{RecordKind, custom_query_from_raw};
use crate::domain::customer_register::{
    CustomerBalance, CustomerRegisterFilter, CustomerRegisterPage, CustomerSort,
    SupplierRegisterFilter, SupplierRegisterPage, SupplierSort, list_customer_register_page,
    list_supplier_register_page,
};
use crate::domain::ledger::{DocumentSummary, list_party_documents};
use crate::domain::party::{
    ArchivePartyRequest, Party, PartyWrite, archive_party, create_party, get_party, list_parties,
    restore_party, update_party,
};
use crate::domain::party_avatar::{
    PartyAvatarWrite, party_avatar, remove_party_avatar, set_party_avatar,
};
use crate::domain::party_notes::{
    PartyNote, PartyNoteCreate, PartyNoteDone, PartyNoteEdit, PartyNoteList, create_party_note,
    edit_party_note, list_party_notes, remove_party_note, set_party_note_done,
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

#[derive(Debug, Deserialize)]
pub struct CustomerRegisterQuery {
    /// `active` (default) or `archived`.
    status: Option<String>,
    search: Option<String>,
    /// Comma-separated `overdue`, `owing`, `settled`.
    balance: Option<String>,
    entity_type: Option<String>,
    customer_group_id: Option<String>,
    /// One customer by id.
    id: Option<String>,
    /// `<name|owed|activity|added>_<asc|desc>`; default `name_asc`.
    sort: Option<String>,
    offset: Option<i64>,
    limit: Option<i64>,
}

/// One page of the Customers register, filtered and ordered by the server.
pub async fn customer_register(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<CustomerRegisterQuery>,
    RawQuery(raw_query): RawQuery,
) -> Result<Json<CustomerRegisterPage>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let archived = match query.status.as_deref() {
        None | Some("active") => false,
        Some("archived") => true,
        Some(_) => return Err(AppError::validation("Choose active or archived customers.")),
    };
    let balances = query
        .balance
        .as_deref()
        .map(CustomerBalance::parse_list)
        .transpose()?
        .unwrap_or_default();
    let sort = query
        .sort
        .as_deref()
        .map(CustomerSort::parse)
        .transpose()?
        .unwrap_or_default();
    let pool = &__tenant_pool;
    // `cp_filter` (repeatable) and `cp_sort` by the shop's customer properties.
    let custom =
        custom_query_from_raw(pool, RecordKind::Customer, user.role, raw_query.as_deref()).await?;
    let mut page = list_customer_register_page(
        pool,
        &CustomerRegisterFilter {
            archived,
            search: query.search.as_deref(),
            balances: &balances,
            entity_type: query
                .entity_type
                .as_deref()
                .filter(|value| !value.is_empty()),
            customer_group_id: query
                .customer_group_id
                .as_deref()
                .filter(|value| !value.is_empty()),
            party_id: query.id.as_deref().filter(|value| !value.is_empty()),
            custom: &custom,
            sort,
            offset: query.offset.unwrap_or(0),
            limit: query.limit.unwrap_or(50),
        },
    )
    .await?;
    page.rows = page
        .rows
        .into_iter()
        .map(|mut row| {
            row.party = redact_credit_for_role(row.party, user.role);
            row
        })
        .collect();
    Ok(Json(page))
}

#[derive(Debug, Deserialize)]
pub struct SupplierRegisterQuery {
    /// `active` (default) or `archived`.
    status: Option<String>,
    search: Option<String>,
    /// `person` (also unclassified) or `company`.
    entity_type: Option<String>,
    /// One supplier by id.
    id: Option<String>,
    /// `<name|added>_<asc|desc>`; default `name_asc`.
    sort: Option<String>,
    offset: Option<i64>,
    limit: Option<i64>,
}

/// One page of the Suppliers register, filtered and ordered by the server.
pub async fn supplier_register(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<SupplierRegisterQuery>,
    RawQuery(raw_query): RawQuery,
) -> Result<Json<SupplierRegisterPage>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let archived = match query.status.as_deref() {
        None | Some("active") => false,
        Some("archived") => true,
        Some(_) => return Err(AppError::validation("Choose active or archived suppliers.")),
    };
    let sort = query
        .sort
        .as_deref()
        .map(SupplierSort::parse)
        .transpose()?
        .unwrap_or_default();
    let pool = &__tenant_pool;
    // `cp_filter` (repeatable) and `cp_sort` by the shop's supplier properties.
    let custom =
        custom_query_from_raw(pool, RecordKind::Supplier, user.role, raw_query.as_deref()).await?;
    let mut page = list_supplier_register_page(
        pool,
        &SupplierRegisterFilter {
            archived,
            search: query.search.as_deref(),
            entity_type: query
                .entity_type
                .as_deref()
                .filter(|value| !value.is_empty()),
            party_id: query.id.as_deref().filter(|value| !value.is_empty()),
            custom: &custom,
            sort,
            offset: query.offset.unwrap_or(0),
            limit: query.limit.unwrap_or(50),
        },
    )
    .await?;
    page.rows = page
        .rows
        .into_iter()
        .map(|party| redact_credit_for_role(party, user.role))
        .collect();
    Ok(Json(page))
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

/// Staff notes for one customer or supplier, newest first.
pub async fn notes(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<PartyNoteList>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    Ok(Json(list_party_notes(&__tenant_pool, &id).await?))
}

pub async fn create_note(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<PartyNoteCreate>,
) -> Result<(StatusCode, Json<PartyNote>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    user.require_capability(Capability::PartyWrite)?;
    Ok((
        StatusCode::CREATED,
        Json(create_party_note(&__tenant_pool, &user.id, &id, body).await?),
    ))
}

pub async fn set_note_done(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, note_id)): Path<(String, String)>,
    Json(body): Json<PartyNoteDone>,
) -> Result<Json<PartyNote>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    user.require_capability(Capability::PartyWrite)?;
    Ok(Json(
        set_party_note_done(&__tenant_pool, &user.id, &id, &note_id, body).await?,
    ))
}

/// Corrects a note's text or follow-up date (author or owner only).
pub async fn edit_note(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, note_id)): Path<(String, String)>,
    Json(body): Json<PartyNoteEdit>,
) -> Result<Json<PartyNote>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    user.require_capability(Capability::PartyWrite)?;
    Ok(Json(
        edit_party_note(
            &__tenant_pool,
            &user.id,
            user.role == Role::Owner,
            &id,
            &note_id,
            body,
        )
        .await?,
    ))
}

pub async fn remove_note(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, note_id)): Path<(String, String)>,
) -> Result<StatusCode, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    user.require_capability(Capability::PartyWrite)?;
    remove_party_note(
        &__tenant_pool,
        &user.id,
        user.role == Role::Owner,
        &id,
        &note_id,
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The profile picture, cached by the browser until it changes.
pub async fn avatar(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    super::catalog_media::binary_response(party_avatar(&__tenant_pool, &id).await?, &headers)
}

pub async fn set_avatar(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<PartyAvatarWrite>,
) -> Result<Json<Party>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    user.require_capability(Capability::PartyWrite)?;
    set_party_avatar(&__tenant_pool, &user.id, &id, body).await?;
    Ok(Json(redact_credit_for_role(
        get_party(&__tenant_pool, &id).await?,
        user.role,
    )))
}

pub async fn remove_avatar(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Party>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    user.require_capability(Capability::PartyWrite)?;
    remove_party_avatar(&__tenant_pool, &user.id, &id).await?;
    Ok(Json(redact_credit_for_role(
        get_party(&__tenant_pool, &id).await?,
        user.role,
    )))
}

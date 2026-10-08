//! Invoice draft routes. Drafts are non-posting working state; posting stays
//! `POST /api/sales` with an optional `draft_id` + `draft_version` link.
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::invoice_drafts::{
    DraftActor, InvoiceDraftCreate, InvoiceDraftPage, InvoiceDraftUpdate, InvoiceDraftView,
    create_invoice_draft, discard_invoice_draft, get_invoice_draft, list_invoice_draft_page,
    update_invoice_draft,
};
use crate::error::AppError;

fn staff(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

fn actor(user: &AuthUser) -> DraftActor<'_> {
    DraftActor {
        user_id: &user.id,
        sees_all: user.role != Role::Cashier,
    }
}

#[derive(Debug, Deserialize)]
pub struct DraftPageQuery {
    pub mine: Option<bool>,
    pub search: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct DiscardQuery {
    pub expected_version: i32,
}

pub async fn page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<DraftPageQuery>,
) -> Result<Json<InvoiceDraftPage>, AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        list_invoice_draft_page(
            &pool,
            actor(&user),
            query.mine.unwrap_or(false),
            query.search.as_deref(),
            query.cursor.as_deref(),
            query.limit.unwrap_or(50),
        )
        .await?,
    ))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(request): Json<InvoiceDraftCreate>,
) -> Result<(StatusCode, Json<InvoiceDraftView>), AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentWrite)?;
    let pool = user.tenant_pool(&state)?;
    let view = create_invoice_draft(&pool, actor(&user), request).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<InvoiceDraftView>, AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(get_invoice_draft(&pool, actor(&user), &id).await?))
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<InvoiceDraftUpdate>,
) -> Result<Json<InvoiceDraftView>, AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentWrite)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        update_invoice_draft(&pool, actor(&user), &id, request).await?,
    ))
}

pub async fn discard(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Query(query): Query<DiscardQuery>,
) -> Result<StatusCode, AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentWrite)?;
    let pool = user.tenant_pool(&state)?;
    discard_invoice_draft(&pool, actor(&user), &id, query.expected_version).await?;
    Ok(StatusCode::NO_CONTENT)
}

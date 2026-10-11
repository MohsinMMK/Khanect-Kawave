//! Thin S1-owned adapters to S4's existing accounting engine.
use crate::auth::capabilities::Capability;
use crate::domain::payments::credits::{
    self, CreditDraftRequest, CreditNotePage, CreditNoteView, CreditTransitionRequest,
};
use crate::{
    AppState,
    auth::extract::{AuthUser, Role},
    error::AppError,
};
use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde::Deserialize;

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CreditDraftRequest>,
) -> Result<Json<CreditNoteView>, AppError> {
    user.require_capability(Capability::CorrectionIssue)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        credits::create_credit_draft(&pool, &user.id, user.role, body).await?,
    ))
}
pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<CreditNoteView>, AppError> {
    user.require_capability(Capability::CorrectionIssue)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(credits::get_credit_note(&pool, user.role, &id).await?))
}
#[derive(Deserialize)]
pub struct CreditListQuery {
    pub before_id: Option<String>,
    pub limit: Option<i64>,
}
pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(sale_id): Path<String>,
    Query(query): Query<CreditListQuery>,
) -> Result<Json<CreditNotePage>, AppError> {
    user.require_capability(Capability::CorrectionIssue)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        credits::list_credit_notes(
            &pool,
            user.role,
            &sale_id,
            query.before_id.as_deref(),
            query.limit.unwrap_or(50),
        )
        .await?,
    ))
}
pub async fn issue(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<CreditTransitionRequest>,
) -> Result<Json<CreditNoteView>, AppError> {
    user.require_capability(Capability::CorrectionIssue)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        credits::issue_credit_note(&pool, &user.id, user.role, &id, body).await?,
    ))
}
pub async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<CreditTransitionRequest>,
) -> Result<Json<CreditNoteView>, AppError> {
    user.require_capability(Capability::CorrectionIssue)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        credits::cancel_credit_draft(&pool, &user.id, user.role, &id, body).await?,
    ))
}
fn customer_entry(kind: &str) -> bool {
    matches!(kind, "receivable" | "customer_deposit")
}
pub async fn balances(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    let mut tx = pool.begin().await?;
    let kind: Option<String> = sqlx::query_scalar("SELECT doc_type FROM documents WHERE id=$1")
        .bind(&id)
        .fetch_optional(&mut *tx)
        .await?;
    let kind = kind.ok_or_else(|| AppError::not_found("Document not found."))?;
    if user.role == Role::Cashier && !super::business::cashier_may_view_doc(&kind) {
        return Err(AppError::not_found("Document not found."));
    }
    let mut balances = crate::domain::subledger::document_balances(&mut tx, &id).await?;
    let mut partial = false;
    if user.role == Role::Cashier {
        let before = balances.len();
        balances.retain(|row| customer_entry(&row.entry_kind));
        partial |= before != balances.len();
        let mut ids = Vec::new();
        for row in &balances {
            for a in &row.allocations {
                ids.push(a.counterpart_document_id.clone());
                if let Some(id) = &a.document_id {
                    ids.push(id.clone());
                }
            }
        }
        ids.sort();
        ids.dedup();
        let kinds: Vec<(String, String)> =
            sqlx::query_as("SELECT id,doc_type FROM documents WHERE id=ANY($1)")
                .bind(&ids)
                .fetch_all(&mut *tx)
                .await?;
        let allowed: std::collections::HashSet<String> = kinds
            .into_iter()
            .filter(|(_, kind)| super::business::cashier_may_view_doc(kind))
            .map(|(id, _)| id)
            .collect();
        for row in &mut balances {
            let before = row.allocations.len();
            row.allocations.retain(|a| {
                customer_entry(&a.counterpart_entry_kind)
                    && allowed.contains(&a.counterpart_document_id)
                    && a.document_id.as_ref().is_none_or(|id| allowed.contains(id))
            });
            partial |= before != row.allocations.len();
        }
    }
    tx.commit().await?;
    let business_id = user
        .business_id
        .as_deref()
        .unwrap_or(crate::tenancy::LEGACY_BUSINESS_ID);
    Ok(Json(
        serde_json::json!({"business_id":business_id,"document_id":id,"balances":balances,"allocation_detail_availability":if partial {"partial_for_role"} else {"available"}}),
    ))
}

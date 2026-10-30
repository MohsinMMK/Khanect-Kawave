//! Dedicated handlers. S1 mounts only after auth/S2 foundation propagation.
use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::document_delivery::contract::*;
use crate::document_delivery::render::PdfRenderer;
use crate::document_delivery::repository::DeliveryAccess;
use crate::document_delivery::service::SnapshotSource;
use crate::document_delivery::{artifact, repository, service};
use crate::error::AppError;
use axum::extract::{Path, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use std::sync::Arc;

#[derive(Clone)]
pub struct DocumentDeliveryDependencies {
    pub snapshot_source: Arc<dyn SnapshotSource>,
    pub renderer: Option<Arc<dyn PdfRenderer>>,
    /// False when this deployment has document email off (no renderer or
    /// transport). Email requests (delivery, reminder, quote send) then
    /// answer 503 `delivery_off` before anything is queued, and
    /// `/api/auth/me` reports it as `document_delivery_enabled`.
    pub delivery_enabled: bool,
}

pub struct DeliveryHttpError(AppError);
impl IntoResponse for DeliveryHttpError {
    fn into_response(self) -> Response {
        let mut response = self.0.into_response();
        response.headers_mut().insert(
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("private, no-store"),
        );
        response
    }
}
impl From<AppError> for DeliveryHttpError {
    fn from(error: AppError) -> Self {
        Self(error)
    }
}
impl From<DeliveryError> for DeliveryHttpError {
    fn from(error: DeliveryError) -> Self {
        Self(match error {
            DeliveryError::Validation(reason) => {
                AppError::validation(crate::error::delivery_validation_message(reason))
            }
            DeliveryError::Forbidden => AppError::forbidden(),
            DeliveryError::NotFound => AppError::not_found("Sending record not found."),
            DeliveryError::IdempotencyMismatch => AppError::idempotency_mismatch(),
            DeliveryError::VersionConflict | DeliveryError::StaleLease => AppError::new(
                StatusCode::CONFLICT,
                "version_conflict",
                "This changed. Reload and try again.",
            ),
            DeliveryError::Database(error) => AppError::from(error),
            DeliveryError::Plan(error) => error,
            DeliveryError::Render
            | DeliveryError::Storage
            | DeliveryError::Transport
            | DeliveryError::Integrity => AppError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "document_delivery_unavailable",
                "Sending is not available right now. Try again later.",
            ),
        })
    }
}
fn no_store(value: impl IntoResponse) -> Response {
    let mut response = value.into_response();
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("private, no-store"),
    );
    response
}
async fn authorized_document(
    state: &AppState,
    user: &AuthUser,
    id: &str,
    capability: Capability,
) -> Result<(sqlx::PgPool, DeliveryAccess), DeliveryHttpError> {
    user.require_capability(capability)?;
    let pool = user.tenant_pool(state)?;
    let kind: Option<String> = sqlx::query_scalar("SELECT doc_type FROM documents WHERE id=$1")
        .bind(id)
        .fetch_optional(&pool)
        .await
        .map_err(AppError::from)?;
    let kind = kind.ok_or_else(|| AppError::not_found("Document not found."))?;
    if user.role == Role::Cashier
        && !matches!(
            kind.as_str(),
            "sale"
                | "sale_return"
                | "customer_receipt"
                | "customer_deposit"
                | "customer_deposit_refund"
        )
    {
        return Err(AppError::not_found("Document not found.").into());
    }
    if !crate::document_delivery::snapshot_adapter::supported_document_type(&kind) {
        return Err(
            AppError::validation("This record cannot be sent as an invoice or quote.").into(),
        );
    }
    let business_id = match (&user.tenant, &user.business_id) {
        (crate::tenancy::TenantSelection::Legacy, None) => "legacy-public".to_owned(),
        (crate::tenancy::TenantSelection::Managed(_), Some(id)) => id.clone(),
        _ => return Err(AppError::forbidden().into()),
    };
    Ok((
        pool,
        DeliveryAccess {
            business_id,
            actor_id: user.id.clone(),
        },
    ))
}
pub async fn create_artifact(
    State(state): State<AppState>,
    user: AuthUser,
    Extension(dependencies): Extension<DocumentDeliveryDependencies>,
    Path(id): Path<String>,
    Json(request): Json<ArtifactRequest>,
) -> Result<Response, DeliveryHttpError> {
    let (pool, access) =
        authorized_document(&state, &user, &id, Capability::DocumentExport).await?;
    let renderer = dependencies.renderer.ok_or(DeliveryError::Render)?;
    let artifact = service::create_artifact(
        &pool,
        &access,
        dependencies.snapshot_source.as_ref(),
        renderer,
        &id,
        &request,
    )
    .await?;
    Ok(no_store((StatusCode::CREATED, Json(artifact))))
}
pub async fn artifact_status(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, artifact_id)): Path<(String, String)>,
) -> Result<Response, DeliveryHttpError> {
    let (pool, access) =
        authorized_document(&state, &user, &id, Capability::DocumentExport).await?;
    let metadata = artifact::metadata(&pool, &access.business_id, &id, &artifact_id).await?;
    Ok(no_store(Json(metadata)))
}
pub async fn download_artifact(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, artifact_id)): Path<(String, String)>,
) -> Result<Response, DeliveryHttpError> {
    let (pool, access) =
        authorized_document(&state, &user, &id, Capability::DocumentExport).await?;
    let (metadata, bytes) =
        artifact::download(&pool, &access.business_id, &id, &artifact_id).await?;
    let mut response = no_store(bytes);
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        header::HeaderValue::from_static("application/pdf"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        header::HeaderValue::from_str(&format!(
            "attachment; filename=\"document-{}.pdf\"",
            metadata.id
        ))
        .map_err(|_| DeliveryError::Integrity)?,
    );
    response.headers_mut().insert(
        header::HeaderName::from_static("x-content-type-options"),
        header::HeaderValue::from_static("nosniff"),
    );
    Ok(response)
}
pub async fn request_delivery(
    State(state): State<AppState>,
    user: AuthUser,
    Extension(dependencies): Extension<DocumentDeliveryDependencies>,
    Path(id): Path<String>,
    Json(request): Json<DeliveryRequest>,
) -> Result<Response, DeliveryHttpError> {
    let (pool, access) =
        authorized_document(&state, &user, &id, Capability::DeliveryRequest).await?;
    if !dependencies.delivery_enabled {
        return Err(AppError::document_delivery_off().into());
    }
    let result = service::enqueue_document(
        &pool,
        &access,
        dependencies.snapshot_source.as_ref(),
        &id,
        &request,
    )
    .await?;
    Ok(no_store((StatusCode::CREATED, Json(result))))
}
pub async fn list_deliveries(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Response, DeliveryHttpError> {
    let (pool, access) =
        authorized_document(&state, &user, &id, Capability::DeliveryRequest).await?;
    Ok(no_store(Json(repository::list(&pool, &access, &id).await?)))
}
pub async fn delivery_status(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, delivery_id)): Path<(String, String)>,
) -> Result<Response, DeliveryHttpError> {
    let (pool, access) =
        authorized_document(&state, &user, &id, Capability::DeliveryRequest).await?;
    Ok(no_store(Json(
        repository::get(&pool, &access, &id, &delivery_id).await?,
    )))
}
pub async fn retry_delivery(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, delivery_id)): Path<(String, String)>,
    Json(request): Json<RetryRequest>,
) -> Result<Response, DeliveryHttpError> {
    let (pool, access) =
        authorized_document(&state, &user, &id, Capability::DeliveryRequest).await?;
    let mut tx = pool.begin().await.map_err(AppError::from)?;
    let result = repository::retry(&mut tx, &access, &id, &delivery_id, &request).await?;
    tx.commit().await.map_err(AppError::from)?;
    Ok(no_store(Json(result)))
}

//! S1 mounts these routes after its tenant/capability and S5 delivery commits.
//! The public router wraps *all* responses in no-store/no-referrer headers.
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{HeaderMap, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::AuthUser;
use crate::domain::sales_work::quote_approval::{self as quotes, *};
use crate::error::AppError;
use crate::tenancy::resolve_registered_business;

pub fn staff_routes() -> Router<AppState> {
    Router::new()
        .route("/api/sales-work/{id}/quote-revision", get(current))
        .route(
            "/api/sales-work/{id}/quote-revisions",
            post(issue).get(list_revisions),
        )
        // ---- Lane BE-A: quote versions list and staff expiry (0136) ----
        .route("/api/sales-work/{id}/mark-expired", post(mark_expired))
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/send",
            post(send),
        )
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/accept",
            post(staff_approve),
        )
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/revise",
            post(revise),
        )
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/share-links",
            post(share_link),
        )
        .route("/api/sales-work/{id}/quote-links", get(list_links))
        .route(
            "/api/sales-work/{id}/quote-grants/{grant}/revoke",
            post(revoke),
        )
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/deliveries",
            get(list_quote_deliveries),
        )
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/deliveries/{delivery}",
            get(quote_delivery_status),
        )
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/artifacts",
            post(create_quote_artifact),
        )
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/artifacts/{artifact}",
            get(quote_artifact_status),
        )
        .route(
            "/api/sales-work/{id}/quote-revisions/{revision}/artifacts/{artifact}/download",
            get(download_quote_artifact),
        )
        .layer(middleware::from_fn(private_quote_headers))
}

const PUBLIC_QUOTE_COMMAND_MAX_BYTES: usize = 16 * 1024;

pub fn public_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/public/businesses/{business}/quotes/{id}",
            get(customer_view),
        )
        .route(
            "/api/public/businesses/{business}/quotes/{id}/approve",
            post(customer_approve),
        )
        .route(
            "/api/public/businesses/{business}/quotes/{id}/decline",
            post(customer_decline),
        )
        .route(
            "/api/public/businesses/{business}/quotes/{id}/logo",
            get(customer_logo),
        )
        .layer(DefaultBodyLimit::max(PUBLIC_QUOTE_COMMAND_MAX_BYTES))
        .layer(middleware::from_fn(private_quote_headers))
}

async fn private_quote_headers(request: axum::extract::Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        "private, no-store".parse().expect("static header"),
    );
    response.headers_mut().insert(
        "referrer-policy",
        "no-referrer".parse().expect("static header"),
    );
    response.headers_mut().insert(
        "x-content-type-options",
        "nosniff".parse().expect("static header"),
    );
    response
}

fn bearer(headers: &HeaderMap) -> Result<&str, AppError> {
    if headers.get_all(header::AUTHORIZATION).iter().count() != 1 {
        return Err(quotes::link_unavailable());
    }
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .ok_or_else(quotes::link_unavailable)?;
    quotes::quote_token_hash(token)?;
    Ok(token)
}

fn public_resolution_error(error: AppError) -> AppError {
    if error.status == axum::http::StatusCode::SERVICE_UNAVAILABLE {
        error
    } else {
        quotes::link_unavailable()
    }
}

/// The shop behind a customer quote link. A paused shop's quote links
/// answer as unavailable, like an expired link.
async fn resolve_public_business(
    state: &AppState,
    business: &str,
) -> Result<crate::tenancy::RegisteredBusinessLease, AppError> {
    let lease = resolve_registered_business(state, business)
        .await
        .map_err(public_resolution_error)?;
    if crate::tenancy::business_suspended(state, lease.business_id()).await? {
        return Err(quotes::link_unavailable());
    }
    Ok(lease)
}

fn business_id(user: &AuthUser) -> &str {
    user.business_id.as_deref().unwrap_or("legacy-public")
}
fn revision_path(revision: &str, requested: &str) -> Result<(), AppError> {
    if revision != requested {
        return Err(AppError::validation(
            "This request does not match the quote. Reload and try again.",
        ));
    }
    Ok(())
}

pub async fn current(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<QuoteRevisionView>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    Ok(Json(quotes::get_current_quote_revision(&scope, &id).await?))
}

pub async fn issue(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<QuoteIssueRequest>,
) -> Result<Json<QuoteRevisionView>, AppError> {
    user.require_capability(Capability::SalesDocumentIssue)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    Ok(Json(
        quotes::issue_quote_revision(&scope, &user.id, &id, request).await?,
    ))
}

pub async fn staff_approve(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, revision)): Path<(String, String)>,
    Json(request): Json<StaffQuoteApprove>,
) -> Result<Json<QuoteApprovalReceipt>, AppError> {
    user.require_capability(Capability::SalesDocumentIssue)?;
    revision_path(&revision, &request.revision_id)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    Ok(Json(
        quotes::approve_staff_quote(&scope, &user.id, &id, request).await?,
    ))
}

pub async fn revise(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, revision)): Path<(String, String)>,
    Json(request): Json<QuoteRevisionMutation>,
) -> Result<Json<QuoteRevisionMutationResult>, AppError> {
    user.require_capability(Capability::SalesDocumentIssue)?;
    revision_path(&revision, &request.revision_id)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    Ok(Json(
        quotes::revise_quote(&scope, &user.id, &id, request).await?,
    ))
}

pub async fn revoke(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, grant)): Path<(String, String)>,
    Json(request): Json<QuoteRevisionMutation>,
) -> Result<Json<QuoteRevisionMutationResult>, AppError> {
    user.require_capability(Capability::SalesDocumentIssue)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    Ok(Json(
        quotes::revoke_quote_grant(&scope, &user.id, &id, &grant, request).await?,
    ))
}

/// A view link for WhatsApp or copying; the channel goes into history.
pub async fn share_link(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, revision)): Path<(String, String)>,
    Json(request): Json<QuoteShareRequest>,
) -> Result<Response, AppError> {
    user.require_capability(Capability::DeliveryRequest)?;
    user.require_capability(Capability::SalesDocumentIssue)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    let created = quotes::share_quote_link(
        &scope,
        &user.id,
        &id,
        &revision,
        request,
        &state.lifecycle.email.public_app_url,
    )
    .await?;
    let status = if created.replayed {
        axum::http::StatusCode::OK
    } else {
        axum::http::StatusCode::CREATED
    };
    Ok((status, Json(created)).into_response())
}

pub async fn list_links(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<QuoteShareLinkView>>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    user.require_capability(Capability::DeliveryRequest)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    Ok(Json(quotes::list_quote_links(&scope, &id).await?))
}

pub async fn customer_view(
    State(state): State<AppState>,
    crate::auth::extract::ClientIp(ip): crate::auth::extract::ClientIp,
    Path((business, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Json<CustomerQuoteView>, AppError> {
    let token = bearer(&headers)?;
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let lease = resolve_public_business(&state, &business).await?;
    let scope = QuoteBusinessScope {
        business_id: lease.business_id(),
        pool: lease.pool(),
    };
    let view = quotes::view_customer_quote(&scope, &id, token).await?;
    // Counted only once the whole link check passed (0136). A failed count
    // is logged and never costs the customer the page.
    if let Err(error) = quotes::count_customer_quote_view(scope.pool, token).await {
        tracing::warn!(quote_id = %id, ?error, "customer quote view was not counted");
    }
    Ok(Json(view))
}

pub async fn list_revisions(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<QuoteRevisionSummary>>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(quotes::list_quote_revisions(&pool, &id).await?))
}

pub async fn mark_expired(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<QuoteMarkExpired>,
) -> Result<Json<crate::domain::sales_work::SalesWorkView>, AppError> {
    user.require_capability(Capability::SalesDocumentIssue)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    quotes::mark_quote_expired(&scope, &user.id, &id, request).await?;
    Ok(Json(
        crate::domain::sales_work::get_sales_work(&pool, &id).await?,
    ))
}

pub async fn customer_approve(
    State(state): State<AppState>,
    crate::auth::extract::ClientIp(ip): crate::auth::extract::ClientIp,
    Path((business, id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(request): Json<CustomerQuoteApprove>,
) -> Result<Json<QuoteApprovalReceipt>, AppError> {
    let token = bearer(&headers)?;
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let lease = resolve_public_business(&state, &business).await?;
    let scope = QuoteBusinessScope {
        business_id: lease.business_id(),
        pool: lease.pool(),
    };
    let agent = headers
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok());
    Ok(Json(
        quotes::approve_customer_quote(&scope, &id, token, request, agent).await?,
    ))
}

/// Logo frozen in the revision the customer's link is bound to, behind the
/// same bearer proof as the view (no cookie, no query token, uniform
/// `quote_link_unavailable`). The router adds private no-store headers.
pub async fn customer_logo(
    State(state): State<AppState>,
    crate::auth::extract::ClientIp(ip): crate::auth::extract::ClientIp,
    Path((business, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let token = bearer(&headers)?;
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let lease = resolve_public_business(&state, &business).await?;
    let scope = QuoteBusinessScope {
        business_id: lease.business_id(),
        pool: lease.pool(),
    };
    let logo = quotes::customer_quote_logo(&scope, &id, token).await?;
    crate::http::settings::logo_response(logo, &HeaderMap::new(), "private, no-store")
}

/// Customer decline with the same scoped bearer proof as approval: no staff
/// cookie/CSRF, uniform `quote_link_unavailable` and private response headers.
pub async fn customer_decline(
    State(state): State<AppState>,
    crate::auth::extract::ClientIp(ip): crate::auth::extract::ClientIp,
    Path((business, id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(request): Json<CustomerQuoteDecline>,
) -> Result<Json<QuoteDeclineReceipt>, AppError> {
    let token = bearer(&headers)?;
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let lease = resolve_public_business(&state, &business).await?;
    let scope = QuoteBusinessScope {
        business_id: lease.business_id(),
        pool: lease.pool(),
    };
    let agent = headers
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok());
    Ok(Json(
        quotes::decline_customer_quote(&scope, &id, token, request, agent).await?,
    ))
}

/// Trusted staff context plus a specific immutable commercial revision.
/// All existing sales roles see the same cost-free quote projection; no ledger,
/// supplier-payment, broad party balance or raw work DTO is serialized here.
async fn authorized_quote_revision(
    state: &AppState,
    user: &AuthUser,
    quote_id: &str,
    revision_id: &str,
    capability: Capability,
) -> Result<
    (
        sqlx::PgPool,
        crate::document_delivery::repository::DeliveryAccess,
        QuoteRevisionView,
    ),
    AppError,
> {
    user.require_capability(Capability::SalesDocumentRead)?;
    user.require_capability(capability)?;
    let business_id = match (&user.tenant, &user.business_id) {
        (crate::tenancy::TenantSelection::Legacy, None) => "legacy-public".to_string(),
        (crate::tenancy::TenantSelection::Managed(_), Some(id)) => id.clone(),
        _ => return Err(AppError::forbidden()),
    };
    let pool = user.tenant_pool(state)?;
    let scope = QuoteBusinessScope {
        business_id: &business_id,
        pool: &pool,
    };
    let mut tx = pool.begin().await?;
    quotes::recheck_quote_staff_actor_tx(&mut tx, &user.id).await?;
    let revision = quotes::get_quote_revision_tx(&mut tx, &scope, quote_id, revision_id).await?;
    tx.commit().await?;
    let access = crate::document_delivery::repository::DeliveryAccess {
        business_id,
        actor_id: user.id.clone(),
    };
    access.validate().map_err(delivery_error)?;
    Ok((pool, access, revision))
}

fn same_quote_revision(
    document_id: &str,
    version: i32,
    hash: &str,
    revision: &QuoteRevisionView,
) -> bool {
    document_id == revision.quote_id
        && version == revision.revision_number
        && hash == revision.snapshot_hash
}
fn require_quote_artifact_identity(
    artifact: &crate::document_delivery::contract::ArtifactView,
    revision: &QuoteRevisionView,
) -> Result<(), AppError> {
    if !crate::document_delivery::contract::safe_id(&artifact.id)
        || !same_quote_revision(
            &artifact.document_id,
            artifact.snapshot_version,
            &artifact.snapshot_checksum,
            revision,
        )
    {
        return Err(AppError::not_found("Quote PDF not found."));
    }
    Ok(())
}

/// S5 supplies the renderer/serialization/storage. The source below supplies
/// only the selected server-frozen quote; it never treats work as a ledger row.
struct QuoteRevisionSnapshotSource {
    revision_id: String,
}
impl crate::document_delivery::service::SnapshotSource for QuoteRevisionSnapshotSource {
    fn load<'a>(
        &'a self,
        pool: &'a sqlx::PgPool,
        access: &'a crate::document_delivery::repository::DeliveryAccess,
        document_id: &'a str,
        expected_version: i32,
    ) -> std::pin::Pin<
        Box<
            dyn std::future::Future<
                    Output = crate::document_delivery::contract::DeliveryResult<
                        crate::document_delivery::contract::RenderSnapshot,
                    >,
                > + Send
                + 'a,
        >,
    > {
        Box::pin(async move {
            use crate::document_delivery::contract::DeliveryError;
            access.validate()?;
            let mut tx = pool.begin().await?;
            quotes::recheck_quote_staff_actor_tx(&mut tx, &access.actor_id)
                .await
                .map_err(quote_source_error)?;
            let scope = QuoteBusinessScope {
                business_id: &access.business_id,
                pool,
            };
            let revision =
                quotes::get_quote_revision_tx(&mut tx, &scope, document_id, &self.revision_id)
                    .await
                    .map_err(quote_source_error)?;
            if revision.revision_number != expected_version {
                return Err(DeliveryError::VersionConflict);
            }
            let snapshot = render_quote_snapshot(&access.business_id, &revision)
                .map_err(quote_source_error)?;
            tx.commit().await?;
            Ok(snapshot)
        })
    }
}
fn quote_source_error(error: AppError) -> crate::document_delivery::contract::DeliveryError {
    use crate::document_delivery::contract::DeliveryError;
    match error.code {
        "not_found" => DeliveryError::NotFound,
        "forbidden" => DeliveryError::Forbidden,
        "conflict" | "quote_revision_conflict" => DeliveryError::VersionConflict,
        _ => DeliveryError::Storage,
    }
}

pub async fn create_quote_artifact(
    State(state): State<AppState>,
    user: AuthUser,
    Extension(dependencies): Extension<
        crate::http::document_delivery::DocumentDeliveryDependencies,
    >,
    Path((id, revision_id)): Path<(String, String)>,
    Json(request): Json<crate::document_delivery::contract::ArtifactRequest>,
) -> Result<Response, AppError> {
    let (pool, access, revision) =
        authorized_quote_revision(&state, &user, &id, &revision_id, Capability::DocumentExport)
            .await?;
    if request.expected_snapshot_version != revision.revision_number {
        return Err(AppError::conflict(
            "This quote changed. Reload and try again.",
        ));
    }
    let renderer = dependencies.renderer.ok_or_else(AppError::unavailable)?;
    let source = QuoteRevisionSnapshotSource { revision_id };
    let metadata = crate::document_delivery::service::create_artifact(
        &pool, &access, &source, renderer, &id, &request,
    )
    .await
    .map_err(delivery_error)?;
    require_quote_artifact_identity(&metadata, &revision)?;
    Ok((axum::http::StatusCode::CREATED, Json(metadata)).into_response())
}

pub async fn quote_artifact_status(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, revision_id, artifact_id)): Path<(String, String, String)>,
) -> Result<Response, AppError> {
    let (pool, access, revision) =
        authorized_quote_revision(&state, &user, &id, &revision_id, Capability::DocumentExport)
            .await?;
    let metadata =
        crate::document_delivery::artifact::metadata(&pool, &access.business_id, &id, &artifact_id)
            .await
            .map_err(delivery_error)?;
    require_quote_artifact_identity(&metadata, &revision)?;
    Ok(Json(metadata).into_response())
}

pub async fn download_quote_artifact(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, revision_id, artifact_id)): Path<(String, String, String)>,
) -> Result<Response, AppError> {
    let (pool, access, revision) =
        authorized_quote_revision(&state, &user, &id, &revision_id, Capability::DocumentExport)
            .await?;
    let (metadata, bytes) =
        crate::document_delivery::artifact::download(&pool, &access.business_id, &id, &artifact_id)
            .await
            .map_err(delivery_error)?;
    require_quote_artifact_identity(&metadata, &revision)?;
    let mut response = bytes.into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        "application/pdf".parse().expect("static header"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        axum::http::HeaderValue::from_str(&format!(
            "attachment; filename=\"quote-{}.pdf\"",
            metadata.id
        ))
        .map_err(|_| AppError::internal())?,
    );
    Ok(response)
}

pub async fn list_quote_deliveries(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, revision_id)): Path<(String, String)>,
) -> Result<Response, AppError> {
    let (pool, access, revision) = authorized_quote_revision(
        &state,
        &user,
        &id,
        &revision_id,
        Capability::DeliveryRequest,
    )
    .await?;
    let mut records = crate::document_delivery::repository::list_for_snapshot(
        &pool,
        &access,
        &id,
        revision.revision_number,
        &revision.snapshot_hash,
    )
    .await
    .map_err(delivery_error)?;
    records.retain(|record| {
        same_quote_revision(
            &record.document_id,
            record.snapshot_version,
            &record.snapshot_checksum,
            &revision,
        )
    });
    Ok(Json(records).into_response())
}

pub async fn quote_delivery_status(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, revision_id, delivery_id)): Path<(String, String, String)>,
) -> Result<Response, AppError> {
    let (pool, access, revision) = authorized_quote_revision(
        &state,
        &user,
        &id,
        &revision_id,
        Capability::DeliveryRequest,
    )
    .await?;
    let record = crate::document_delivery::repository::get(&pool, &access, &id, &delivery_id)
        .await
        .map_err(delivery_error)?;
    if !same_quote_revision(
        &record.document_id,
        record.snapshot_version,
        &record.snapshot_checksum,
        &revision,
    ) {
        return Err(AppError::not_found("Sending record not found."));
    }
    Ok(Json(record).into_response())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuoteSendRequest {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub snapshot_hash: String,
    pub recipient_email: String,
    pub recipient_name: Option<String>,
    pub expires_at: DateTime<Utc>,
    pub selection: crate::document_delivery::contract::ArtifactSelection,
}

#[derive(Serialize, Deserialize)]
pub struct QuoteSendResult {
    pub quote_id: String,
    pub revision_id: String,
    pub grant_id: String,
    pub delivery_id: String,
    pub delivery_status: String,
    pub version: i32,
}

/// Queues only; S5's required PDF gate and registered worker decide dispatch.
/// No SMTP/provider call happens in a quote request.
pub async fn send(
    State(state): State<AppState>,
    user: AuthUser,
    Extension(dependencies): Extension<
        crate::http::document_delivery::DocumentDeliveryDependencies,
    >,
    Path((id, revision)): Path<(String, String)>,
    Json(request): Json<QuoteSendRequest>,
) -> Result<Json<QuoteSendResult>, AppError> {
    use crate::document_delivery::contract::{
        DeliveryRequest, RecipientSnapshot, SealedNotification,
    };
    use crate::document_delivery::repository::{DeliveryAccess, enqueue};
    user.require_capability(Capability::DeliveryRequest)?;
    user.require_capability(Capability::SalesDocumentIssue)?;
    let pool = user.tenant_pool(&state)?;
    let scope = QuoteBusinessScope {
        business_id: business_id(&user),
        pool: &pool,
    };
    let command_hash = crate::domain::ledger::hash_payload(
        &serde_json::json!({"operation":"send_quote","business_id":scope.business_id,"actor_id":user.id,"quote_id":id,"revision_id":revision,"expected_version":request.expected_version,"snapshot_hash":request.snapshot_hash,"recipient_email":normalize_recipient(&request.recipient_email)?,"recipient_name":request.recipient_name,"expires_at":request.expires_at,"selection":request.selection}),
    );
    let mut tx = pool.begin().await?;
    quotes::lock_staff_send_tx(&mut tx, &scope, &user.id, &request.idempotency_key).await?;
    if let Some(result) = quotes::replay_staff_send_tx::<QuoteSendResult>(
        &mut tx,
        &user.id,
        &request.idempotency_key,
        &command_hash,
    )
    .await?
    {
        tx.commit().await?;
        return Ok(Json(result));
    }
    // Current staff authority gates replay; a later mail-disable switch cannot
    // invalidate the receipt of an already committed queued request.
    // With document email off nothing new is queued (the open transaction
    // rolls back on return).
    if !dependencies.delivery_enabled {
        return Err(AppError::document_delivery_off());
    }
    let config = crate::email::EmailConfig::from_env().map_err(|_| AppError::unavailable())?;
    config.validate().map_err(|_| AppError::unavailable())?;
    if !config.can_send() {
        return Err(AppError::unavailable());
    }
    let key = config.require_key().map_err(|_| AppError::unavailable())?;
    let frozen = quotes::get_current_quote_revision_tx(&mut tx, &scope, &id).await?;
    if frozen.revision_id != revision
        || frozen.snapshot_hash != request.snapshot_hash
        || frozen.version != request.expected_version
    {
        return Err(AppError::conflict(
            "This quote changed. Reload and try again.",
        ));
    }
    let grant = prepare_quote_grant_tx(
        &mut tx,
        &scope,
        &user.id,
        &id,
        &QuoteGrantRequest {
            expected_version: request.expected_version,
            revision_id: revision.clone(),
            snapshot_hash: request.snapshot_hash.clone(),
            recipient_email: request.recipient_email.clone(),
            scope: QuoteGrantScope::Approve,
            expires_at: request.expires_at,
        },
    )
    .await?;
    let delivery_id = crate::ids::new_id();
    let binding = crate::email::QuoteNotificationBinding {
        business_id: scope.business_id.into(),
        document_id: id.clone(),
        revision: frozen.revision_number,
        snapshot_sha256: frozen.snapshot_hash.clone(),
        grant_id: grant.grant_id.clone(),
        delivery_id: delivery_id.clone(),
        recipient_email: grant.recipient_email.clone(),
        expires_unix: grant.expires_at.timestamp(),
    };
    // Trusted startup URL, server business/resource IDs and fragment-only secret.
    let link = format!(
        "{}/quotes/{}/{}#token={}",
        config.public_app_url.trim_end_matches('/'),
        scope.business_id,
        id,
        grant.secret.delivery_secret()
    );
    let content = crate::email::QuoteNotificationContent {
        subject: format!(
            "Quotation {} ready for review",
            frozen.snapshot.quote_number
        ),
        text: format!(
            "Review your quotation and displayed terms: {link}\nApproval does not reserve stock."
        ),
    };
    let envelope = crate::email::seal_quote_notification(&key, &binding, &content)
        .map_err(|_| AppError::internal())?;
    let render = render_quote_snapshot(scope.business_id, &frozen)?;
    let delivery = enqueue(
        &mut tx,
        &DeliveryAccess {
            business_id: scope.business_id.into(),
            actor_id: user.id.clone(),
        },
        &render,
        &DeliveryRequest {
            expected_snapshot_version: frozen.revision_number,
            selection: request.selection,
            recipient: RecipientSnapshot {
                email: grant.recipient_email,
                display_name: request.recipient_name,
            },
            idempotency_key: request.idempotency_key.clone(),
        },
        Some(&SealedNotification {
            delivery_id,
            envelope,
            grant_id: grant.grant_id.clone(),
            revision: frozen.revision_number,
        }),
    )
    .await
    .map_err(delivery_error)?;
    let result = QuoteSendResult {
        quote_id: id.clone(),
        revision_id: revision,
        grant_id: grant.grant_id,
        delivery_id: delivery.id,
        delivery_status: "queued".into(),
        version: frozen.version,
    };
    quotes::record_staff_send_tx(
        &mut tx,
        &user.id,
        &request.idempotency_key,
        &command_hash,
        &id,
        &result,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(result))
}

fn delivery_error(error: crate::document_delivery::contract::DeliveryError) -> AppError {
    use crate::document_delivery::contract::DeliveryError;
    match error {
        DeliveryError::Validation(reason) => {
            AppError::validation(crate::error::delivery_validation_message(reason))
        }
        DeliveryError::IdempotencyMismatch => AppError::idempotency_mismatch(),
        DeliveryError::Forbidden => AppError::forbidden(),
        DeliveryError::NotFound => AppError::not_found("Sending record not found."),
        DeliveryError::VersionConflict | DeliveryError::StaleLease => {
            AppError::conflict("This quote's sending status changed. Reload and try again.")
        }
        DeliveryError::Plan(error) => error,
        _ => AppError::unavailable(),
    }
}

fn render_quote_snapshot(
    business_id: &str,
    revision: &QuoteRevisionView,
) -> Result<crate::document_delivery::contract::RenderSnapshot, AppError> {
    use crate::document_delivery::contract::{DisplayFact, RenderLine, RenderSnapshot};
    use crate::document_delivery::snapshot_adapter::recorded_identity_facts;
    use crate::domain::ledger::document_snapshot::render_document_sha256;
    let document = &revision.render_document;
    if document.contract_version != 1
        || document.document_type != "quotation"
        || !crate::locale::is_currency_code(&document.currency)
        || document.tax_applied
        || document.document_id != revision.quote_id
        || document.snapshot_version != revision.revision_number
        || render_document_sha256(document)? != revision.render_document_sha256
    {
        return Err(AppError::internal());
    }
    let snapshot = &revision.snapshot;
    let mut terms = Vec::new();
    if let Some(days) = document.terms.payment_terms_days {
        terms.push(DisplayFact {
            label: "Payment terms (days)".into(),
            value: days.to_string(),
        });
    }
    if let Some(text) = &snapshot.terms {
        terms.push(DisplayFact {
            label: "Terms".into(),
            value: text.clone(),
        });
    }
    terms.push(DisplayFact {
        label: "Valid until".into(),
        value: revision.expires_at.clone(),
    });
    let render = RenderSnapshot {
        business_id: business_id.into(),
        document_id: document.document_id.clone(),
        snapshot_version: document.snapshot_version,
        // Quote identity covers the shared DTO's immutable public facts plus
        // exact offered text/reference and revision/business binding. The S2
        // DTO's own official digest is separately exposed in the quote envelope.
        snapshot_checksum: revision.snapshot_hash.clone(),
        identity_provenance: "recorded_at_issue".into(),
        document_number: document.document_number.clone(),
        document_label: "Quotation".into(),
        counterparty_label: "Customer".into(),
        document_state: "issued".into(),
        issued_on: document.issued_at.clone().ok_or_else(AppError::internal)?,
        currency: document.currency.clone(),
        business_name: document
            .issuer
            .name
            .clone()
            .ok_or_else(AppError::internal)?,
        business_identity: recorded_identity_facts(&document.issuer),
        customer_name: document
            .customer
            .as_ref()
            .and_then(|customer| customer.name.clone()),
        customer_identity: document
            .customer
            .as_ref()
            .map(recorded_identity_facts)
            .unwrap_or_default(),
        references: snapshot
            .customer_reference
            .as_ref()
            .map(|reference| {
                vec![DisplayFact {
                    label: "Customer reference".into(),
                    value: reference.clone(),
                }]
            })
            .unwrap_or_default(),
        terms,
        lines: document
            .lines
            .iter()
            .map(|line| {
                let identity = &line.identity;
                let mut facts = [
                    identity.brand.clone(),
                    identity.variant_name.clone(),
                    identity.sku.clone(),
                    identity.pack_name.clone(),
                    identity.pack_symbol.clone(),
                ]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>();
                facts.extend(identity.imeis.iter().map(|imei| format!("IMEI {imei}")));
                if let Some(serial) = &identity.serial {
                    facts.push(format!("Serial {serial}"));
                }
                Ok(RenderLine {
                    description: identity
                        .product_name
                        .clone()
                        .or_else(|| identity.service_name.clone())
                        .ok_or_else(AppError::internal)?,
                    identity: facts,
                    quantity: identity
                        .transaction_quantity
                        .clone()
                        .unwrap_or_else(|| line.quantity.clone()),
                    unit_price: identity
                        .transaction_unit_price
                        .clone()
                        .unwrap_or_else(|| line.unit_price.clone()),
                    amount: line.net_amount.clone().ok_or_else(AppError::internal)?,
                    discount: None,
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?,
        totals: vec![
            DisplayFact {
                label: format!("Subtotal {}", document.currency),
                value: document.amounts.subtotal.clone(),
            },
            DisplayFact {
                label: format!("Discount {}", document.currency),
                value: document.amounts.discount.clone(),
            },
            DisplayFact {
                label: format!("Total {}", document.currency),
                value: document.amounts.total.clone(),
            },
        ],
        // A quote has no payment/AR posting; the canonical DTO records zero
        // original_on_account but the artifact makes no settlement claim.
        payment_at_posting: Vec::new(),
        customer_note: Some("Not a tax invoice. Approval does not reserve stock.".into()),
        transaction_date: None,
        transaction_date_source: None,
        issuer_presentation: document.issuer_presentation.clone(),
        service: Vec::new(),
        title: None,
        appearance: None,
        prepared_by: None,
        headline: None,
        meta: Vec::new(),
    };
    // Version 2 facts (0136) only for a revision that froze a look.
    let render = match &snapshot.appearance {
        None => render,
        Some(appearance) => {
            use crate::document_delivery::contract::display_day;
            let valid_until = snapshot.valid_until.as_deref().map(display_day);
            let mut meta = vec![DisplayFact {
                label: "Quote no.".into(),
                value: format!(
                    "{} · v{}",
                    document.document_number, revision.revision_number
                ),
            }];
            if let Some(day) = &snapshot.issued_on {
                meta.push(DisplayFact {
                    label: "Issued".into(),
                    value: display_day(day),
                });
            }
            if let Some(day) = &valid_until {
                meta.push(DisplayFact {
                    label: "Valid until".into(),
                    value: day.clone(),
                });
            }
            RenderSnapshot {
                title: snapshot.title.clone(),
                appearance: Some(appearance.clone()),
                prepared_by: snapshot.prepared_by.clone(),
                headline: Some(DisplayFact {
                    label: valid_until
                        .map(|day| format!("valid until {day}"))
                        .unwrap_or_default(),
                    value: document.amounts.total.clone(),
                }),
                meta,
                ..render
            }
        }
    };
    render.validate().map_err(delivery_error)?;
    Ok(render)
}

/// S5 registers this for purpose=quote_approval after the shared foundations are
/// accepted. A caller must retain S1's registered business lease for the worker.
pub struct QuoteDispatchGuard {
    key: [u8; 32],
}

impl QuoteDispatchGuard {
    pub fn new(key: [u8; 32]) -> Self {
        Self { key }
    }
}

impl crate::document_delivery::service::DispatchGuard for QuoteDispatchGuard {
    fn prepare<'a>(
        &'a self,
        tx: &'a mut sqlx::Transaction<'_, sqlx::Postgres>,
        claim: &'a crate::document_delivery::repository::Claim,
    ) -> std::pin::Pin<
        Box<
            dyn std::future::Future<
                    Output = crate::document_delivery::contract::DeliveryResult<
                        crate::document_delivery::service::GuardDecision,
                    >,
                > + Send
                + 'a,
        >,
    > {
        Box::pin(async move {
            use crate::document_delivery::contract::DeliveryError;
            use crate::document_delivery::service::{GuardDecision, PreparedMessage};
            use sqlx::Row;
            if claim.purpose != "quote_approval" || claim.snapshot.business_id != claim.business_id
            {
                return Ok(GuardDecision::Suppress("quote_scope_mismatch"));
            }
            if let Err(error) = quotes::recheck_quote_staff_actor_tx(tx, &claim.actor_id).await {
                if error.code == "forbidden" {
                    return Ok(GuardDecision::Suppress("sender_authority_lost"));
                }
                return Err(DeliveryError::Storage);
            }
            let Some(grant_id) = claim.grant_id.as_deref() else {
                return Ok(GuardDecision::Suppress("quote_grant_missing"));
            };
            let row=sqlx::query("SELECT g.revision_id,g.snapshot_hash,g.recipient_email,g.expires_at,qr.revision_number FROM quote_resource_grants g JOIN quote_revisions qr ON qr.id=g.revision_id WHERE g.id=$1 AND g.business_id=$2 AND g.work_item_id=$3")
                .bind(grant_id).bind(&claim.business_id).bind(&claim.delivery.document_id).fetch_optional(&mut **tx).await?;
            let Some(row) = row else {
                return Ok(GuardDecision::Suppress("quote_grant_unavailable"));
            };
            let revision_id: String = row.try_get("revision_id")?;
            let snapshot_hash: String = row.try_get("snapshot_hash")?;
            // A shared view link has no email and is never mailed.
            let Some(recipient) = row.try_get::<Option<String>, _>("recipient_email")? else {
                return Ok(GuardDecision::Suppress("quote_binding_mismatch"));
            };
            let revision: i32 = row.try_get("revision_number")?;
            if claim.quote_revision != Some(revision)
                || claim.snapshot.snapshot_version != revision
                || claim.snapshot.snapshot_checksum != snapshot_hash
                || claim.delivery.recipient.email != recipient
            {
                return Ok(GuardDecision::Suppress("quote_binding_mismatch"));
            }
            if !quotes::quote_delivery_eligible_tx(
                tx,
                &claim.business_id,
                &claim.delivery.document_id,
                &revision_id,
                &snapshot_hash,
                grant_id,
                &recipient,
            )
            .await
            .map_err(|_| DeliveryError::Storage)?
            {
                return Ok(GuardDecision::Suppress("quotation_no_longer_pending"));
            }
            let expires_at: DateTime<Utc> = row.try_get("expires_at")?;
            let binding = crate::email::QuoteNotificationBinding {
                business_id: claim.business_id.clone(),
                document_id: claim.delivery.document_id.clone(),
                revision,
                snapshot_sha256: snapshot_hash,
                grant_id: grant_id.into(),
                delivery_id: claim.delivery.id.clone(),
                recipient_email: recipient,
                expires_unix: expires_at.timestamp(),
            };
            let Some(envelope) = claim.sealed_notification.as_deref() else {
                return Ok(GuardDecision::Suppress("quote_notification_missing"));
            };
            let observed_at: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
                .fetch_one(&mut **tx)
                .await?;
            let content = match crate::email::open_quote_notification(
                &self.key,
                &binding,
                envelope,
                observed_at.timestamp(),
            ) {
                Ok(content) => content,
                Err(_) => {
                    return Ok(GuardDecision::Suppress(
                        "quote_notification_invalid_or_expired",
                    ));
                }
            };
            Ok(GuardDecision::Send(PreparedMessage {
                subject: content.subject,
                text: content.text,
            }))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    fn router() -> Router {
        // Exercise S1's actual shared mounting. No pool/socket/database exists;
        // invalid bearer proof must fail before the business resolver is used.
        crate::app(AppState::for_tests(crate::DatabaseState::Missing))
    }
    fn private_headers(response: &Response) {
        assert_eq!(
            response.headers()[header::CACHE_CONTROL],
            "private, no-store"
        );
        assert_eq!(response.headers()["referrer-policy"], "no-referrer");
        assert_eq!(response.headers()["x-content-type-options"], "nosniff");
    }
    #[tokio::test]
    async fn quote_public_http_rejects_cookie_query_and_duplicate_bearer_proof() {
        let raw = NewQuoteGrant::generate().unwrap();
        let path = "/api/public/businesses/legacy-public/quotes/quote-a";
        let mut cases = vec![
            Request::builder().uri(path).body(Body::empty()).unwrap(),
            Request::builder()
                .uri(path)
                .header(
                    header::COOKIE,
                    "khanect_session=synthetic-staff-session; khanect_csrf=synthetic-csrf",
                )
                .body(Body::empty())
                .unwrap(),
            Request::builder()
                .uri(format!("{path}?token={}", raw.delivery_secret()))
                .body(Body::empty())
                .unwrap(),
            Request::builder()
                .uri(path)
                .header(header::AUTHORIZATION, "Bearer malformed")
                .body(Body::empty())
                .unwrap(),
        ];
        let mut duplicate = Request::builder()
            .uri(path)
            .header(
                header::AUTHORIZATION,
                format!("Bearer {}", raw.delivery_secret()),
            )
            .body(Body::empty())
            .unwrap();
        duplicate
            .headers_mut()
            .append(header::AUTHORIZATION, "Bearer malformed".parse().unwrap());
        cases.push(duplicate);
        for request in cases {
            let response = router().oneshot(request).await.unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
            private_headers(&response);
            let bytes = response.into_body().collect().await.unwrap().to_bytes();
            let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(value["error"]["code"], "quote_link_unavailable");
            assert!(!String::from_utf8_lossy(&bytes).contains(raw.delivery_secret()));
        }
    }

    #[tokio::test]
    async fn quote_public_http_approval_needs_no_staff_cookie_or_csrf_and_bounds_private_errors() {
        let path = "/api/public/businesses/legacy-public/quotes/quote-a/approve";
        let body = serde_json::json!({
            "idempotency_key":"synthetic-approval", "expected_version":1,
            "revision_id":"revision-a","snapshot_hash":"a".repeat(64),
            "recipient_email":"customer@example.com","signer_name":"Example Customer",
            "consent":true,"consent_version":APPROVAL_CONSENT_VERSION,
        });
        let request = Request::builder()
            .method("POST")
            .uri(path)
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, "Bearer malformed")
            .body(Body::from(serde_json::to_vec(&body).unwrap()))
            .unwrap();
        let response = router().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        private_headers(&response);
        // JSON extraction/body-limit failures must also remain uncacheable.
        for text in [
            "{".to_string(),
            "x".repeat(PUBLIC_QUOTE_COMMAND_MAX_BYTES + 1),
        ] {
            let request = Request::builder()
                .method("POST")
                .uri(path)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(text))
                .unwrap();
            let response = router().oneshot(request).await.unwrap();
            assert!(response.status().is_client_error());
            private_headers(&response);
        }
    }

    #[tokio::test]
    async fn quote_public_http_decline_needs_bearer_proof_and_bounds_private_errors() {
        let raw = NewQuoteGrant::generate().unwrap();
        let path = "/api/public/businesses/legacy-public/quotes/quote-a/decline";
        let body = serde_json::json!({
            "idempotency_key":"synthetic-decline", "expected_version":1,
            "revision_id":"revision-a","snapshot_hash":"a".repeat(64),
            "recipient_email":"customer@example.com","reason":"Found a better price",
        });
        for authorization in [None, Some("Bearer malformed".to_string())] {
            let mut builder = Request::builder()
                .method("POST")
                .uri(path)
                .header(header::CONTENT_TYPE, "application/json")
                .header(
                    header::COOKIE,
                    "khanect_session=synthetic-staff-session; khanect_csrf=synthetic-csrf",
                );
            if let Some(value) = authorization {
                builder = builder.header(header::AUTHORIZATION, value);
            }
            let response = router()
                .oneshot(
                    builder
                        .body(Body::from(serde_json::to_vec(&body).unwrap()))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
            private_headers(&response);
            let bytes = response.into_body().collect().await.unwrap().to_bytes();
            let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(value["error"]["code"], "quote_link_unavailable");
        }
        let mut unknown = body.clone();
        unknown["signer_name"] = serde_json::json!("Not part of a decline");
        for text in [
            serde_json::to_string(&unknown).unwrap(),
            "{".to_string(),
            "x".repeat(PUBLIC_QUOTE_COMMAND_MAX_BYTES + 1),
        ] {
            let request = Request::builder()
                .method("POST")
                .uri(path)
                .header(header::CONTENT_TYPE, "application/json")
                .header(
                    header::AUTHORIZATION,
                    format!("Bearer {}", raw.delivery_secret()),
                )
                .body(Body::from(text))
                .unwrap();
            let response = router().oneshot(request).await.unwrap();
            assert!(response.status().is_client_error());
            private_headers(&response);
        }
    }

    #[derive(Default)]
    struct CapturingFixtureRenderer(std::sync::Mutex<Vec<String>>);
    impl crate::document_delivery::render::PdfRenderer for CapturingFixtureRenderer {
        fn render(
            &self,
            html: &str,
        ) -> crate::document_delivery::contract::DeliveryResult<Vec<u8>> {
            self.0.lock().unwrap().push(html.to_string());
            // Explicit synthetic fixture: proves adapter/storage integrity only,
            // never production PDF pagination, visual quality or rendering.
            Ok(b"%PDF-1.4\nsynthetic quote adapter fixture only\n%%EOF\n".to_vec())
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs coordinator-scheduled owned Docker DB and combined S1/S2/S5 routes"]
    async fn live_tests_quote_approval_staff_artifact_history_scope_and_redaction() {
        use crate::document_delivery::contract::*;
        use crate::document_delivery::repository::{self, DeliveryAccess};
        use crate::document_delivery::service::SnapshotSource;
        use crate::test_support::{self, LIVE_DB, OwnedTestPostgres};
        use axum::http::Method;
        use chrono::Timelike;
        use std::sync::Arc;

        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let (base_router, pool) = postgres.router().await;
        test_support::wait_until_ready(&base_router).await;
        let actor = quotes::tests::fixture(&pool).await;
        let scope = QuoteBusinessScope {
            business_id: "legacy-public",
            pool: &pool,
        };
        // Force caller precision beyond PostgreSQL's stored microseconds on
        // every platform, rather than relying on the local clock resolution.
        let requested_expiry = (Utc::now() + chrono::Duration::hours(1))
            .with_nanosecond(123_456_789)
            .unwrap();
        let revision =
            quotes::tests::issued_with_expiry(&scope, &actor, "staff-artifact", requested_expiry)
                .await;
        assert_eq!(
            DateTime::parse_from_rfc3339(&revision.expires_at)
                .unwrap()
                .timestamp_subsec_nanos(),
            123_456_000,
            "the issue response must use the persisted expiry"
        );
        let foreign_work = quotes::tests::issued(&scope, &actor, "foreign-work").await;
        let renderer = Arc::new(CapturingFixtureRenderer::default());
        let source = QuoteRevisionSnapshotSource {
            revision_id: revision.revision_id.clone(),
        };
        // Use the shared constructor: layering outside base_router would let
        // its inner renderer=None Extension shadow this fixture dependency.
        let app = crate::http::router_with_document_dependencies(
            AppState::for_tests(crate::DatabaseState::Configured(pool.clone())),
            crate::http::document_delivery::DocumentDeliveryDependencies {
                // Quote handlers deliberately use their exact revision source.
                snapshot_source: Arc::new(QuoteRevisionSnapshotSource {
                    revision_id: "unused-global-source".into(),
                }),
                renderer: Some(renderer.clone()),
                delivery_enabled: true,
            },
        );
        let path = format!(
            "/api/sales-work/{}/quote-revisions/{}",
            revision.quote_id, revision.revision_id
        );
        let wrong_access = DeliveryAccess {
            business_id: "foreign-business".into(),
            actor_id: actor.clone(),
        };
        assert!(matches!(
            source
                .load(
                    &pool,
                    &wrong_access,
                    &revision.quote_id,
                    revision.revision_number
                )
                .await,
            Err(DeliveryError::NotFound)
        ));
        let access = DeliveryAccess {
            business_id: scope.business_id.into(),
            actor_id: actor.clone(),
        };
        assert!(matches!(
            source
                .load(
                    &pool,
                    &access,
                    &revision.quote_id,
                    revision.revision_number + 1
                )
                .await,
            Err(DeliveryError::VersionConflict)
        ));

        let selection = ArtifactSelection {
            template: Template::Detailed,
            template_version: 1,
            paper: Paper::A4,
        };
        let snapshot = render_quote_snapshot(scope.business_id, &revision).unwrap();
        assert_eq!(snapshot.snapshot_checksum, revision.snapshot_hash);
        assert_ne!(snapshot.snapshot_checksum, revision.render_document_sha256);
        let mut tx = pool.begin().await.unwrap();
        let prepared = prepare_quote_grant_tx(
            &mut tx,
            &scope,
            &actor,
            &revision.quote_id,
            &QuoteGrantRequest {
                expected_version: revision.version,
                revision_id: revision.revision_id.clone(),
                snapshot_hash: revision.snapshot_hash.clone(),
                recipient_email: "customer@example.com".into(),
                scope: QuoteGrantScope::Approve,
                expires_at: Utc::now() + chrono::Duration::minutes(30),
            },
        )
        .await
        .unwrap();
        let queued = repository::enqueue(
            &mut tx,
            &access,
            &snapshot,
            &DeliveryRequest {
                expected_snapshot_version: revision.revision_number,
                selection: selection.clone(),
                recipient: RecipientSnapshot {
                    email: "customer@example.com".into(),
                    display_name: Some("Frozen Customer".into()),
                },
                idempotency_key: "staff-history-queue".into(),
            },
            Some(&SealedNotification {
                delivery_id: "synthetic-history-job".into(),
                grant_id: prepared.grant_id.clone(),
                revision: revision.revision_number,
                envelope: "synthetic-private-envelope".into(),
            }),
        )
        .await
        .unwrap();
        // The envelope fixture is never decrypted/dispatched; no transport runs.
        tx.commit().await.unwrap();

        let mut created: Option<ArtifactView> = None;
        let mut owner_cookies = None;
        for role in ["owner", "accountant", "cashier"] {
            let username = if role == "owner" {
                "quote_owner".to_string()
            } else {
                let username = format!("quote_{role}");
                sqlx::query("INSERT INTO users(id,username,password_hash,role) SELECT $1,$2,password_hash,$3 FROM users WHERE id=$4")
                    .bind(format!("quote-{role}")).bind(&username).bind(role).bind(&actor).execute(&pool).await.unwrap();
                username
            };
            let login = test_support::send(
                app.clone(),
                test_support::json_request(
                    Method::POST,
                    "/api/auth/login",
                    serde_json::json!({"username":username,"password":"correct-horse-battery"}),
                    None,
                    true,
                ),
            )
            .await;
            assert_eq!(login.status(), StatusCode::OK);
            let cookies = test_support::cookies_from(&login);
            if role == "owner" {
                owner_cookies = Some(test_support::cookies_from(&login));
            }
            let response = test_support::send(
                app.clone(),
                test_support::json_request(
                    Method::POST,
                    &format!("{path}/artifacts"),
                    serde_json::json!({
                        "expected_snapshot_version":revision.revision_number,"selection":selection,
                        "idempotency_key":format!("staff-artifact-{role}")
                    }),
                    Some(&cookies),
                    true,
                ),
            )
            .await;
            assert_eq!(response.status(), StatusCode::CREATED);
            private_headers(&response);
            let bytes = response.into_body().collect().await.unwrap().to_bytes();
            // ArtifactView is a server output DTO. Decode the HTTP response as
            // JSON and compare every field to S5's typed persisted metadata;
            // production deserialization authority is unnecessary here.
            let response_json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            let response_id = response_json["id"].as_str().unwrap();
            let artifact = crate::document_delivery::artifact::metadata(
                &pool,
                &access.business_id,
                &revision.quote_id,
                response_id,
            )
            .await
            .unwrap();
            assert_eq!(response_json, serde_json::to_value(&artifact).unwrap());
            assert_eq!(artifact.document_id, revision.quote_id);
            assert_eq!(artifact.snapshot_version, revision.revision_number);
            assert_eq!(artifact.snapshot_checksum, revision.snapshot_hash);
            assert_eq!(artifact.selection, selection);
            if let Some(first) = &created {
                assert_eq!(artifact.id, first.id);
            }
            created = Some(artifact.clone());
            let response = test_support::get_authed(
                app.clone(),
                &format!("{path}/artifacts/{}/download", artifact.id),
                &cookies,
            )
            .await;
            assert_eq!(response.status(), StatusCode::OK);
            private_headers(&response);
            assert_eq!(response.headers()[header::CONTENT_TYPE], "application/pdf");
            let bytes = response.into_body().collect().await.unwrap().to_bytes();
            assert_eq!(checksum(&bytes), artifact.pdf_checksum);
            assert_eq!(bytes.len() as i64, artifact.byte_length);
            for suffix in [
                "deliveries".to_string(),
                format!("deliveries/{}", queued.id),
            ] {
                let response =
                    test_support::get_authed(app.clone(), &format!("{path}/{suffix}"), &cookies)
                        .await;
                assert_eq!(response.status(), StatusCode::OK);
                private_headers(&response);
                let bytes = response.into_body().collect().await.unwrap().to_bytes();
                let text = String::from_utf8(bytes.to_vec()).unwrap();
                for forbidden in [
                    "INTERNAL SECRET",
                    "unit_cost",
                    "password_hash",
                    "sealed_notification",
                    "synthetic-private-envelope",
                    prepared.secret.delivery_secret(),
                ] {
                    assert!(!text.contains(forbidden), "private quote field leaked");
                }
                let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                let item = if suffix == "deliveries" {
                    assert_eq!(value.as_array().unwrap().len(), 1);
                    &value[0]
                } else {
                    &value
                };
                assert_eq!(item["id"], queued.id);
                assert_eq!(item["snapshot_checksum"], revision.snapshot_hash);
            }
        }
        let cookies = owner_cookies.unwrap();
        let artifact = created.unwrap();
        assert!(matches!(
            crate::document_delivery::artifact::metadata(
                &pool,
                &wrong_access.business_id,
                &revision.quote_id,
                &artifact.id
            )
            .await,
            Err(DeliveryError::NotFound)
        ));
        assert!(matches!(
            repository::get(&pool, &wrong_access, &revision.quote_id, &queued.id).await,
            Err(DeliveryError::NotFound)
        ));
        // Mutable profiles and pricing do not rewrite an older revision's PDF.
        sqlx::raw_sql("UPDATE shop_settings SET shop_name='Changed Shop',business_email='changed@example.com'; UPDATE parties SET display_name='Changed Customer',legal_name='Changed Legal',address='Changed address',contact_name='Changed Contact',customer_payment_terms_days=1 WHERE id='quote-customer'; UPDATE services SET name='Changed Service',base_selling_price=99 WHERE id='quote-service'").execute(&pool).await.unwrap();
        revise_quote(
            &scope,
            &actor,
            &revision.quote_id,
            QuoteRevisionMutation {
                idempotency_key: "staff-history-revise".into(),
                expected_version: revision.version,
                revision_id: revision.revision_id.clone(),
                snapshot_hash: revision.snapshot_hash.clone(),
                reason: "New offer needed".into(),
            },
        )
        .await
        .unwrap();
        let draft = crate::domain::sales_work::get_sales_work(&pool, &revision.quote_id)
            .await
            .unwrap();
        let next = issue_quote_revision(
            &scope,
            &actor,
            &revision.quote_id,
            QuoteIssueRequest {
                idempotency_key: "staff-history-reissue".into(),
                expected_version: draft.version,
                revalidation_token: draft.revalidation_token,
                price_action: "keep".into(),
                expires_at: Some(Utc::now() + chrono::Duration::hours(1)),
                terms: Some("New terms".into()),
                customer_reference: Some("PO-101".into()),
            },
        )
        .await
        .unwrap();
        // A busy newer revision must not consume the older revision's 100-row
        // history budget. S5 must filter the exact snapshot before LIMIT 100.
        let next_snapshot = render_quote_snapshot(scope.business_id, &next).unwrap();
        let mut tx = pool.begin().await.unwrap();
        for index in 0..101 {
            repository::enqueue(
                &mut tx,
                &access,
                &next_snapshot,
                &DeliveryRequest {
                    expected_snapshot_version: next.revision_number,
                    selection: selection.clone(),
                    recipient: RecipientSnapshot {
                        email: "customer@example.com".into(),
                        display_name: None,
                    },
                    idempotency_key: format!("next-revision-history-{index}"),
                },
                None,
            )
            .await
            .unwrap();
        }
        tx.commit().await.unwrap();
        let history =
            test_support::get_authed(app.clone(), &format!("{path}/deliveries"), &cookies).await;
        assert_eq!(history.status(), StatusCode::OK);
        let history = test_support::json_body(history).await;
        assert_eq!(
            history.as_array().unwrap().len(),
            1,
            "old revision history must survive newer revision activity"
        );
        assert_eq!(history[0]["id"], queued.id);
        let frozen = source
            .load(&pool, &access, &revision.quote_id, revision.revision_number)
            .await
            .unwrap();
        assert_eq!(frozen, snapshot);
        let response = test_support::get_authed(
            app.clone(),
            &format!("{path}/artifacts/{}/download", artifact.id),
            &cookies,
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        private_headers(&response);
        let next_path = format!(
            "/api/sales-work/{}/quote-revisions/{}",
            revision.quote_id, next.revision_id
        );
        for suffix in [
            format!("artifacts/{}", artifact.id),
            format!("artifacts/{}/download", artifact.id),
            format!("deliveries/{}", queued.id),
        ] {
            let response =
                test_support::get_authed(app.clone(), &format!("{next_path}/{suffix}"), &cookies)
                    .await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
            private_headers(&response);
        }
        let response =
            test_support::get_authed(app.clone(), &format!("{next_path}/deliveries"), &cookies)
                .await;
        assert_eq!(response.status(), StatusCode::OK);
        let next_history = test_support::json_body(response).await;
        assert_eq!(next_history.as_array().unwrap().len(), 100);
        assert!(next_history.as_array().unwrap().iter().all(|row| {
            row["id"] != queued.id && row["snapshot_checksum"] == next.snapshot_hash
        }));
        for invalid in [
            format!("{path}/artifacts/nonexistent"),
            format!("{path}/deliveries/nonexistent"),
            format!(
                "/api/sales-work/{}/quote-revisions/{}/artifacts/{}",
                foreign_work.quote_id, revision.revision_id, artifact.id
            ),
            format!(
                "/api/sales-work/{}/quote-revisions/nonexistent/artifacts/{}",
                revision.quote_id, artifact.id
            ),
            format!(
                "/api/sales-work/nonexistent/quote-revisions/{}/deliveries",
                revision.revision_id
            ),
        ] {
            let response = test_support::get_authed(app.clone(), &invalid, &cookies).await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
            private_headers(&response);
        }
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("{path}/deliveries"))
                    .header(
                        header::AUTHORIZATION,
                        format!("Bearer {}", prepared.secret.delivery_secret()),
                    )
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        private_headers(&response);
        let html = renderer.0.lock().unwrap();
        assert!(!html.is_empty());
        for rendered in html.iter() {
            for expected in [
                "Frozen Shop",
                "Frozen Customer",
                "Professional service",
                "Frozen Legal",
                "Frozen Contact",
                "Frozen customer address",
                "PO-100",
                "18.90",
            ] {
                assert!(rendered.contains(expected));
            }
            for forbidden in [
                "INTERNAL SECRET",
                "unit_cost",
                "Changed Shop",
                "Changed Customer",
                "Changed Service",
                "Changed Legal",
                "Changed Contact",
                "Changed address",
                prepared.secret.delivery_secret(),
            ] {
                assert!(!rendered.contains(forbidden));
            }
        }
    }
}

//! Round 2 (R2-BB) invoice follow-up routes: register summary totals,
//! activity timelines, payment reminders and public invoice links.
//! Staff routes sit behind the staff Origin/CSRF middleware; the public
//! bearer routes are merged outside it with private/no-store headers on
//! every response, exactly like the quote approval public router.
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::AuthUser;
use crate::document_delivery::contract::{ArtifactSelection, DeliveryError, Paper, Template};
use crate::document_delivery::repository::DeliveryAccess;
use crate::domain::document_activity::{ActivityEvent, invoice_activity, quote_activity};
use crate::domain::invoice_links::{
    InvoiceLinkScope, ShareLinkCreate, ShareLinkCreated, ShareLinkView, authorize_public_pdf,
    create_share_link, invoice_token_hash, link_unavailable, list_share_links, load_pdf_selection,
    public_invoice_logo, record_public_pdf_download, revoke_share_link, view_public_invoice,
};
use crate::domain::invoice_reminders::{
    ReminderRequest, ReminderView, list_reminders, send_reminder,
};
use crate::domain::ledger::{SalesSummary, sales_summary};
use crate::error::AppError;
use crate::http::document_delivery::DocumentDeliveryDependencies;
use crate::tenancy::resolve_registered_business;

pub fn staff_routes() -> Router<AppState> {
    Router::new()
        .route("/api/documents/sales-summary", get(summary))
        .route("/api/documents/{id}/activity", get(document_activity))
        .route("/api/sales-work/{id}/activity", get(work_activity))
        .route(
            "/api/documents/{id}/reminders",
            get(reminders).post(create_reminder),
        )
        .route(
            "/api/documents/{id}/share-links",
            get(share_links).post(create_link),
        )
        .route(
            "/api/documents/{id}/share-links/{link}/revoke",
            post(revoke_link),
        )
        .layer(middleware::from_fn(private_headers))
}

const PUBLIC_INVOICE_MAX_BYTES: usize = 4 * 1024;

pub fn public_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/public/businesses/{business}/invoices/{id}",
            get(public_invoice),
        )
        .route(
            "/api/public/businesses/{business}/invoices/{id}/pdf",
            get(public_invoice_pdf),
        )
        .route(
            "/api/public/businesses/{business}/invoices/{id}/logo",
            get(public_invoice_logo_asset),
        )
        .layer(DefaultBodyLimit::max(PUBLIC_INVOICE_MAX_BYTES))
        .layer(middleware::from_fn(private_headers))
}

async fn private_headers(request: axum::extract::Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        "private, no-store".parse().expect("static header"),
    );
    headers.insert(
        "referrer-policy",
        "no-referrer".parse().expect("static header"),
    );
    headers.insert(
        "x-content-type-options",
        "nosniff".parse().expect("static header"),
    );
    response
}

fn staff_business_id(user: &AuthUser) -> Result<String, AppError> {
    match (&user.tenant, &user.business_id) {
        (crate::tenancy::TenantSelection::Legacy, None) => Ok("legacy-public".to_owned()),
        (crate::tenancy::TenantSelection::Managed(_), Some(id)) => Ok(id.clone()),
        _ => Err(AppError::forbidden()),
    }
}

/// Sales invoice read access. Sale invoices are cashier-visible; any other
/// document type is reported as not found so IDs are not probed by type.
async fn require_sale_invoice(pool: &sqlx::PgPool, id: &str) -> Result<(), AppError> {
    let kind: Option<String> = sqlx::query_scalar("SELECT doc_type FROM documents WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    match kind.as_deref() {
        Some("sale") => Ok(()),
        _ => Err(AppError::not_found("Invoice not found.")),
    }
}

#[derive(Debug, Deserialize)]
pub struct SummaryQuery {
    pub date_from: Option<chrono::NaiveDate>,
    pub date_to: Option<chrono::NaiveDate>,
}

pub async fn summary(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<SummaryQuery>,
) -> Result<Json<SalesSummary>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        sales_summary(&pool, query.date_from, query.date_to).await?,
    ))
}

pub async fn document_activity(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<ActivityEvent>>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(invoice_activity(&pool, &id, user.role).await?))
}

pub async fn work_activity(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<ActivityEvent>>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(quote_activity(&pool, &id, user.role).await?))
}

pub async fn reminders(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<ReminderView>>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    user.require_capability(Capability::DeliveryRequest)?;
    let pool = user.tenant_pool(&state)?;
    require_sale_invoice(&pool, &id).await?;
    Ok(Json(list_reminders(&pool, &id).await?))
}

pub async fn create_reminder(
    State(state): State<AppState>,
    user: AuthUser,
    Extension(dependencies): Extension<DocumentDeliveryDependencies>,
    Path(id): Path<String>,
    Json(request): Json<ReminderRequest>,
) -> Result<Response, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    user.require_capability(Capability::DeliveryRequest)?;
    let pool = user.tenant_pool(&state)?;
    require_sale_invoice(&pool, &id).await?;
    // A reminder is an email; refuse it before anything is queued.
    if !dependencies.delivery_enabled {
        return Err(AppError::document_delivery_off());
    }
    let access = DeliveryAccess {
        business_id: staff_business_id(&user)?,
        actor_id: user.id.clone(),
    };
    access.validate().map_err(|_| AppError::forbidden())?;
    let view = send_reminder(&pool, &access, &id, request).await?;
    let status = if view.replayed {
        StatusCode::OK
    } else {
        StatusCode::CREATED
    };
    Ok((status, Json(view)).into_response())
}

pub async fn share_links(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<ShareLinkView>>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    user.require_capability(Capability::DeliveryRequest)?;
    let pool = user.tenant_pool(&state)?;
    require_sale_invoice(&pool, &id).await?;
    Ok(Json(list_share_links(&pool, &id).await?))
}

pub async fn create_link(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<ShareLinkCreate>,
) -> Result<Response, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    user.require_capability(Capability::DeliveryRequest)?;
    let pool = user.tenant_pool(&state)?;
    require_sale_invoice(&pool, &id).await?;
    let business_id = staff_business_id(&user)?;
    let scope = InvoiceLinkScope {
        business_id: &business_id,
        pool: &pool,
    };
    let created: ShareLinkCreated = create_share_link(
        &scope,
        &user.id,
        &id,
        request,
        &state.lifecycle.email.public_app_url,
    )
    .await?;
    let status = if created.replayed {
        StatusCode::OK
    } else {
        StatusCode::CREATED
    };
    Ok((status, Json(created)).into_response())
}

pub async fn revoke_link(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, link)): Path<(String, String)>,
) -> Result<Json<ShareLinkView>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    user.require_capability(Capability::DeliveryRequest)?;
    let pool = user.tenant_pool(&state)?;
    require_sale_invoice(&pool, &id).await?;
    Ok(Json(revoke_share_link(&pool, &user.id, &id, &link).await?))
}

/// Exactly one `Authorization: Bearer <canonical secret>`; cookies, query
/// strings and duplicate headers never substitute for it.
fn bearer(headers: &HeaderMap) -> Result<&str, AppError> {
    if headers.get_all(header::AUTHORIZATION).iter().count() != 1 {
        return Err(link_unavailable());
    }
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .ok_or_else(link_unavailable)?;
    invoice_token_hash(token)?;
    Ok(token)
}

fn public_resolution_error(error: AppError) -> AppError {
    if error.status == StatusCode::SERVICE_UNAVAILABLE {
        error
    } else {
        link_unavailable()
    }
}

pub async fn public_invoice(
    State(state): State<AppState>,
    crate::auth::extract::ClientIp(ip): crate::auth::extract::ClientIp,
    Path((business, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let token = bearer(&headers)?;
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let lease = resolve_registered_business(&state, &business)
        .await
        .map_err(public_resolution_error)?;
    let scope = InvoiceLinkScope {
        business_id: lease.business_id(),
        pool: lease.pool(),
    };
    Ok(Json(view_public_invoice(&scope, &id, token).await?).into_response())
}

/// Logo frozen in the issued snapshot the customer's link is bound to, behind
/// the same bearer proof as the view (no cookie, no query token, uniform
/// `invoice_link_unavailable`). Verify-only: view/download counters are not
/// touched. The router adds private no-store headers; the logo response adds
/// a sandbox CSP.
pub async fn public_invoice_logo_asset(
    State(state): State<AppState>,
    crate::auth::extract::ClientIp(ip): crate::auth::extract::ClientIp,
    Path((business, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let token = bearer(&headers)?;
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let lease = resolve_registered_business(&state, &business)
        .await
        .map_err(public_resolution_error)?;
    let scope = InvoiceLinkScope {
        business_id: lease.business_id(),
        pool: lease.pool(),
    };
    let logo = public_invoice_logo(&scope, &id, token).await?;
    crate::http::settings::logo_response(logo, &HeaderMap::new(), "private, no-store")
}

fn selection(template: &str, paper: &str) -> ArtifactSelection {
    ArtifactSelection {
        template: if template == "detailed" {
            Template::Detailed
        } else {
            Template::Simple
        },
        template_version: 1,
        paper: match paper {
            "a5" => Paper::A5,
            "thermal" => Paper::Thermal,
            _ => Paper::A4,
        },
    }
}

fn pdf_unavailable() -> AppError {
    AppError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "document_delivery_unavailable",
        "The invoice PDF is not available right now. Try again later.",
    )
}

fn pdf_error(error: DeliveryError) -> AppError {
    match error {
        DeliveryError::Database(error) => AppError::from(error),
        _ => pdf_unavailable(),
    }
}

/// Verified immutable artifact for the bound frozen snapshot. An existing
/// artifact for the business default selection is reused; otherwise the
/// shared bounded renderer creates it once (S5 first-committed-bytes rule).
pub async fn public_invoice_pdf(
    State(state): State<AppState>,
    crate::auth::extract::ClientIp(ip): crate::auth::extract::ClientIp,
    Extension(dependencies): Extension<DocumentDeliveryDependencies>,
    Path((business, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    use crate::document_delivery::{
        artifact,
        render::render_html_with_logo,
        service::{frozen_logo, render_pdf},
    };
    let token = bearer(&headers)?;
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let lease = resolve_registered_business(&state, &business)
        .await
        .map_err(public_resolution_error)?;
    let scope = InvoiceLinkScope {
        business_id: lease.business_id(),
        pool: lease.pool(),
    };
    let document = authorize_public_pdf(&scope, &id, token).await?;
    let snapshot = crate::document_delivery::snapshot_adapter::from_render_document(
        scope.business_id,
        &document,
    )
    .map_err(pdf_error)?;
    let defaults = load_pdf_selection(scope.pool).await?;
    // The template version follows the document's frozen look (0136).
    let selection = selection(&defaults.template, &defaults.paper).for_snapshot(&snapshot);
    let metadata = match artifact::find(scope.pool, &snapshot, &selection)
        .await
        .map_err(pdf_error)?
    {
        Some(existing) => existing,
        None => {
            let renderer = dependencies.renderer.ok_or_else(pdf_unavailable)?;
            // Same as the delivery paths: a frozen logo is loaded by its id
            // and exact hash, and a missing or altered asset fails the render.
            let logo = frozen_logo(scope.pool, &snapshot)
                .await
                .map_err(pdf_error)?;
            let html =
                render_html_with_logo(&snapshot, &selection, logo.as_ref()).map_err(pdf_error)?;
            let bytes = render_pdf(renderer, html).await.map_err(pdf_error)?;
            let mut tx = scope.pool.begin().await?;
            let stored = artifact::store(&mut tx, &snapshot, &selection, &bytes)
                .await
                .map_err(pdf_error)?;
            tx.commit().await?;
            stored
        }
    };
    let (_, bytes) = artifact::download(scope.pool, scope.business_id, &id, &metadata.id)
        .await
        .map_err(pdf_error)?;
    record_public_pdf_download(&scope, &id, token).await?;
    let number: String = snapshot
        .document_number
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(80)
        .collect();
    let filename = if number.is_empty() {
        "invoice.pdf".to_owned()
    } else {
        format!("invoice-{number}.pdf")
    };
    let mut response = bytes.into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        header::HeaderValue::from_static("application/pdf"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        header::HeaderValue::from_str(&format!("attachment; filename=\"{filename}\""))
            .map_err(|_| pdf_unavailable())?,
    );
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    fn router() -> Router {
        // Real shared mounting without a database: malformed bearer proof must
        // fail before the business resolver is consulted.
        crate::app(AppState::for_tests(crate::DatabaseState::Missing))
    }
    fn assert_private(response: &Response) {
        assert_eq!(
            response.headers()[header::CACHE_CONTROL],
            "private, no-store"
        );
        assert_eq!(response.headers()["referrer-policy"], "no-referrer");
        assert_eq!(response.headers()["x-content-type-options"], "nosniff");
    }

    #[tokio::test]
    async fn public_invoice_routes_need_one_canonical_bearer() {
        let secret = crate::domain::invoice_links::NewInvoiceLinkSecret::generate().unwrap();
        for path in [
            "/api/public/businesses/legacy-public/invoices/doc-a",
            "/api/public/businesses/legacy-public/invoices/doc-a/pdf",
            "/api/public/businesses/legacy-public/invoices/doc-a/logo",
        ] {
            let mut cases = vec![
                Request::builder().uri(path).body(Body::empty()).unwrap(),
                Request::builder()
                    .uri(path)
                    .header(
                        header::COOKIE,
                        "khanect_session=synthetic-staff-session; khanect_csrf=synthetic",
                    )
                    .body(Body::empty())
                    .unwrap(),
                Request::builder()
                    .uri(format!("{path}?token={}", secret.delivery_secret()))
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
                    format!("Bearer {}", secret.delivery_secret()),
                )
                .body(Body::empty())
                .unwrap();
            duplicate
                .headers_mut()
                .append(header::AUTHORIZATION, "Bearer malformed".parse().unwrap());
            cases.push(duplicate);
            for request in cases {
                let response = router().oneshot(request).await.unwrap();
                assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
                assert_private(&response);
                let bytes = response.into_body().collect().await.unwrap().to_bytes();
                let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                assert_eq!(value["error"]["code"], "invoice_link_unavailable");
                assert!(!String::from_utf8_lossy(&bytes).contains(secret.delivery_secret()));
            }
        }
    }

    #[tokio::test]
    async fn public_invoice_logo_route_is_mounted_and_serves_sandboxed_private_bytes() {
        // A canonical bearer reaches the business resolver (mounted, GET only);
        // without a database that is a private 503, never a route 404/405.
        let secret = crate::domain::invoice_links::NewInvoiceLinkSecret::generate().unwrap();
        let path = "/api/public/businesses/legacy-public/invoices/doc-a/logo";
        let response = router()
            .oneshot(
                Request::builder()
                    .uri(path)
                    .header(
                        header::AUTHORIZATION,
                        format!("Bearer {}", secret.delivery_secret()),
                    )
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_private(&response);
        let response = router()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(path)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert_private(&response);

        // The bytes response the handler returns: exact MIME, hash ETag,
        // private no-store, nosniff and a sandboxed no-fetch CSP.
        let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        let logo = crate::domain::document_settings::LogoBytes {
            asset_id: "asset-a".into(),
            bytes: png.clone(),
            mime: "image/png".into(),
            sha256: "a".repeat(64),
        };
        let response =
            crate::http::settings::logo_response(logo, &HeaderMap::new(), "private, no-store")
                .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(
            response.headers()[header::CACHE_CONTROL],
            "private, no-store"
        );
        assert_eq!(response.headers()["x-content-type-options"], "nosniff");
        assert_eq!(
            response.headers()[header::CONTENT_SECURITY_POLICY],
            "default-src 'none'; sandbox"
        );
        assert_eq!(
            response.headers()[header::ETAG],
            format!("\"{}\"", "a".repeat(64)).as_str()
        );
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(bytes.as_ref(), png.as_slice());
    }

    #[tokio::test]
    async fn staff_followup_routes_require_a_session_and_stay_private() {
        for (method, path) in [
            ("GET", "/api/documents/sales-summary"),
            ("GET", "/api/documents/doc-a/activity"),
            ("GET", "/api/sales-work/work-a/activity"),
            ("GET", "/api/documents/doc-a/reminders"),
            ("GET", "/api/documents/doc-a/share-links"),
        ] {
            let response = router()
                .oneshot(
                    Request::builder()
                        .method(method)
                        .uri(path)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert!(
                response.status().is_client_error() || response.status().is_server_error(),
                "{path}"
            );
            assert_ne!(
                response.status(),
                StatusCode::NOT_FOUND,
                "{path} must be mounted"
            );
            assert_ne!(response.status(), StatusCode::METHOD_NOT_ALLOWED, "{path}");
            assert_private(&response);
        }
        // Staff mutations keep the shared Origin/CSRF middleware.
        for path in [
            "/api/documents/doc-a/reminders",
            "/api/documents/doc-a/share-links",
            "/api/documents/doc-a/share-links/link-a/revoke",
        ] {
            let response = router()
                .oneshot(
                    Request::builder()
                        .method("POST")
                        .uri(path)
                        .header(header::CONTENT_TYPE, "application/json")
                        .header(header::ORIGIN, "https://evil.example")
                        .body(Body::from("{}"))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{path}");
        }
    }
}

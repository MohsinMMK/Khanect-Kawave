use axum::Json;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Serialize;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::business_type::{self, BusinessTypeOption};
use crate::domain::document_settings::{
    self, DocumentSettingsPatch, LogoBytes, LogoRemove, LogoUpload,
};
use crate::domain::readiness::{LocalReadiness, local_readiness};
use crate::domain::settings::{SettingsPatch, ShopSettings, get_settings, patch_settings};
use crate::error::AppError;

/// Shop settings as the browser keeps them, with the list of business types
/// it offers. Every answer that replaces those settings carries the list, so
/// the browser never loses it.
#[derive(Debug, Serialize)]
pub struct SettingsResponse {
    #[serde(flatten)]
    settings: ShopSettings,
    business_types: Vec<BusinessTypeOption>,
}

impl From<ShopSettings> for SettingsResponse {
    fn from(settings: ShopSettings) -> Self {
        Self {
            settings,
            business_types: business_type::options(),
        }
    }
}

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<SettingsResponse>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    let pool = &__tenant_pool;
    Ok(Json(get_settings(pool).await?.into()))
}

pub async fn readiness(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<LocalReadiness>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    let pool = &__tenant_pool;
    Ok(Json(local_readiness(pool).await?))
}

pub async fn patch(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<SettingsPatch>,
) -> Result<Json<SettingsResponse>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    let pool = &__tenant_pool;
    let result = if user.identity_id.is_some() {
        crate::domain::business_setup::patch_compatible(
            &crate::domain::business_access::ManagedActor::from_user(&user)?,
            body,
        )
        .await?
    } else {
        patch_settings(pool, &user.id, body).await?
    };
    Ok(Json(result.into()))
}

/// Owner/accountant "Invoices & quotes" configuration with configuration_version CAS.
pub async fn patch_documents(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<DocumentSettingsPatch>,
) -> Result<Json<SettingsResponse>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant])?;
    Ok(Json(
        document_settings::patch_document_settings(&pool, &user.id, body)
            .await?
            .into(),
    ))
}

/// Settings › Tables: the shop's service charge (0122).
pub async fn put_service_charge(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<crate::domain::sale_charges::ServiceChargeSettings>,
) -> Result<Json<SettingsResponse>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(crate::auth::capabilities::Capability::BusinessConfigure)?;
    Ok(Json(
        crate::domain::sale_charges::update_service_charge(&pool, &user.id, body)
            .await?
            .into(),
    ))
}

pub async fn upload_logo(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<LogoUpload>,
) -> Result<Json<SettingsResponse>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant])?;
    Ok(Json(
        document_settings::upload_logo(&pool, &user.id, body)
            .await?
            .into(),
    ))
}

pub async fn remove_logo(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<LogoRemove>,
) -> Result<Json<SettingsResponse>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant])?;
    Ok(Json(
        document_settings::remove_logo(&pool, &user.id, body)
            .await?
            .into(),
    ))
}

/// Current logo bytes for any signed-in staff role. Revalidated on each use
/// because the current logo can change; the ETag is the content SHA-256.
pub async fn current_logo(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    logo_response(
        document_settings::current_logo(&pool).await?,
        &headers,
        "private, no-cache",
    )
}

/// One immutable asset (e.g. the logo frozen in an issued invoice). Content
/// never changes for an id, so private clients may cache it long-term.
pub async fn logo_asset(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    logo_response(
        document_settings::logo_asset(&pool, &id, None).await?,
        &headers,
        "private, max-age=31536000, immutable",
    )
}

pub(crate) fn logo_response(
    logo: LogoBytes,
    headers: &HeaderMap,
    cache_control: &'static str,
) -> Result<Response, AppError> {
    let etag = format!("\"{}\"", logo.sha256);
    let mut response = if headers
        .get(header::IF_NONE_MATCH)
        .is_some_and(|value| value.as_bytes() == etag.as_bytes())
    {
        StatusCode::NOT_MODIFIED.into_response()
    } else {
        logo.bytes.into_response()
    };
    let response_headers = response.headers_mut();
    // MIME comes from the 0079 allow-list (PNG/JPEG/WebP) and sniffed bytes.
    response_headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&logo.mime).map_err(|_| AppError::internal())?,
    );
    response_headers.insert(
        header::ETAG,
        HeaderValue::from_str(&etag).map_err(|_| AppError::internal())?,
    );
    response_headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(cache_control),
    );
    response_headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response_headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; sandbox"),
    );
    Ok(response)
}

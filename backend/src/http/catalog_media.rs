use axum::Json;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::db::require_pool;
use crate::domain::catalog_media::{
    self, BinaryImage, Brand, BrandCreate, BrandPatch, ImageCreate, ImagePatch, ProductImage,
};
use crate::error::AppError;

fn read(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

fn write(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

fn binary_response(image: BinaryImage, headers: &HeaderMap) -> Result<Response, AppError> {
    let mut response = if headers
        .get(header::IF_NONE_MATCH)
        .is_some_and(|value| value.as_bytes() == image.etag.as_bytes())
    {
        StatusCode::NOT_MODIFIED.into_response()
    } else {
        image.bytes.into_response()
    };
    let response_headers = response.headers_mut();
    response_headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&image.mime).map_err(|_| AppError::internal())?,
    );
    response_headers.insert(
        header::ETAG,
        HeaderValue::from_str(&image.etag).map_err(|_| AppError::internal())?,
    );
    response_headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-cache"),
    );
    response_headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    if image.mime == "image/svg+xml" {
        // SVG is intended for authenticated <img> use, not navigable active content.
        response_headers.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("sandbox; default-src 'none'; script-src 'none'"),
        );
        response_headers.insert(
            header::CONTENT_DISPOSITION,
            HeaderValue::from_static("attachment; filename=brand-logo.svg"),
        );
    }
    Ok(response)
}

pub async fn list_brands(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<Brand>>, AppError> {
    read(&user)?;
    Ok(Json(
        catalog_media::list_brands(require_pool(&state.database)?).await?,
    ))
}

pub async fn create_brand(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<BrandCreate>,
) -> Result<(StatusCode, Json<Brand>), AppError> {
    write(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(catalog_media::create_brand(require_pool(&state.database)?, &user.id, body).await?),
    ))
}

pub async fn get_brand(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Brand>, AppError> {
    read(&user)?;
    Ok(Json(
        catalog_media::get_brand(require_pool(&state.database)?, &id).await?,
    ))
}

pub async fn update_brand(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<BrandPatch>,
) -> Result<Json<Brand>, AppError> {
    write(&user)?;
    Ok(Json(
        catalog_media::update_brand(require_pool(&state.database)?, &user.id, &id, body).await?,
    ))
}

pub async fn get_logo(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    read(&user)?;
    binary_response(
        catalog_media::brand_logo(require_pool(&state.database)?, &id).await?,
        &headers,
    )
}

pub async fn list_images(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<ProductImage>>, AppError> {
    read(&user)?;
    Ok(Json(
        catalog_media::list_images(require_pool(&state.database)?, &id).await?,
    ))
}

pub async fn create_image(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<ImageCreate>,
) -> Result<(StatusCode, Json<ProductImage>), AppError> {
    write(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(
            catalog_media::create_image(require_pool(&state.database)?, &user.id, &id, body)
                .await?,
        ),
    ))
}

pub async fn get_image(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, image_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    read(&user)?;
    binary_response(
        catalog_media::image_bytes(require_pool(&state.database)?, &id, &image_id).await?,
        &headers,
    )
}

pub async fn update_image(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, image_id)): Path<(String, String)>,
    Json(body): Json<ImagePatch>,
) -> Result<Json<ProductImage>, AppError> {
    write(&user)?;
    Ok(Json(
        catalog_media::update_image(
            require_pool(&state.database)?,
            &user.id,
            &id,
            &image_id,
            body,
        )
        .await?,
    ))
}

pub async fn delete_image(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, image_id)): Path<(String, String)>,
) -> Result<StatusCode, AppError> {
    write(&user)?;
    catalog_media::delete_image(require_pool(&state.database)?, &user.id, &id, &image_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn svg_response_is_sandboxed_and_conditional() {
        let image = BinaryImage {
            bytes: b"<svg/>".to_vec(),
            mime: "image/svg+xml".into(),
            etag: "\"digest\"".into(),
        };
        let response = binary_response(image, &HeaderMap::new()).unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[header::CONTENT_DISPOSITION],
            "attachment; filename=brand-logo.svg"
        );
        assert_eq!(
            response.headers()[header::CONTENT_SECURITY_POLICY],
            "sandbox; default-src 'none'; script-src 'none'"
        );
        let mut conditional = HeaderMap::new();
        conditional.insert(
            header::IF_NONE_MATCH,
            HeaderValue::from_static("\"digest\""),
        );
        let image = BinaryImage {
            bytes: b"<svg/>".to_vec(),
            mime: "image/svg+xml".into(),
            etag: "\"digest\"".into(),
        };
        assert_eq!(
            binary_response(image, &conditional).unwrap().status(),
            StatusCode::NOT_MODIFIED
        );
    }
}

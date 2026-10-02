use axum::http::{Method, Request, header};
use axum::middleware::Next;
use axum::response::Response;

use crate::AppState;
use crate::error::AppError;

pub fn is_origin_allowed(origin: &str, allowed: &[String]) -> bool {
    allowed.iter().any(|item| item == origin)
}

fn referer_origin(referer: &str) -> Option<String> {
    let without_hash = referer.split('#').next().unwrap_or(referer);
    let scheme_end = without_hash.find("://")?;
    let rest = &without_hash[scheme_end + 3..];
    let host = rest.split('/').next()?.split('?').next()?;
    if host.is_empty() {
        return None;
    }
    Some(format!("{}://{}", &without_hash[..scheme_end], host))
}

pub fn extract_origin(headers: &axum::http::HeaderMap) -> Option<String> {
    if let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok())
        && !origin.is_empty()
        && origin != "null"
    {
        return Some(origin.to_string());
    }
    headers
        .get(header::REFERER)
        .and_then(|v| v.to_str().ok())
        .and_then(referer_origin)
}

pub async fn require_write_origin(
    axum::extract::State(state): axum::extract::State<AppState>,
    request: Request<axum::body::Body>,
    next: Next,
) -> Result<Response, AppError> {
    if matches!(
        *request.method(),
        Method::GET | Method::HEAD | Method::OPTIONS
    ) {
        return Ok(next.run(request).await);
    }
    let origin = extract_origin(request.headers()).ok_or_else(AppError::csrf)?;
    if !is_origin_allowed(&origin, &state.allowed_origins) {
        return Err(AppError::csrf());
    }
    Ok(next.run(request).await)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderMap;

    #[test]
    fn referer_origin_strips_path() {
        assert_eq!(
            referer_origin("http://127.0.0.1:5173/check?x=1"),
            Some("http://127.0.0.1:5173".to_string())
        );
    }

    #[test]
    fn origin_header_wins() {
        let mut headers = HeaderMap::new();
        headers.insert(header::ORIGIN, "http://127.0.0.1:5173".parse().unwrap());
        headers.insert(header::REFERER, "http://evil.example/".parse().unwrap());
        assert_eq!(
            extract_origin(&headers).as_deref(),
            Some("http://127.0.0.1:5173")
        );
    }
}

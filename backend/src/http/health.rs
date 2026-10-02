use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Json, Response};
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::db::{DatabaseState, ping_database};

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct HealthResponse {
    pub status: String,
    pub service: String,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DatabaseReadiness {
    Ok,
    Missing,
    Unreachable,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ReadyResponse {
    pub ready: bool,
    pub database: DatabaseReadiness,
}

pub fn openapi_document() -> serde_json::Value {
    serde_json::json!({
        "openapi": "3.1.0",
        "info": {
            "title": "Khanect Kawave foundation probes",
            "version": "0.1.0",
            "description": "Process health and database readiness only. Business contract is docs/api.md."
        },
        "paths": {
            "/api/health": {
                "get": {
                    "summary": "Process health",
                    "responses": { "200": { "description": "Process is up" } }
                }
            },
            "/api/ready": {
                "get": {
                    "summary": "Database readiness",
                    "responses": {
                        "200": { "description": "PostgreSQL accepted a probe query" },
                        "503": { "description": "Database missing or unreachable" }
                    }
                }
            }
        }
    })
}

pub async fn health() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok".to_string(),
        service: "khanect-api".to_string(),
    })
}

pub async fn ready(State(state): State<AppState>) -> Response {
    let response = match &state.database {
        DatabaseState::Missing => ReadyResponse {
            ready: false,
            database: DatabaseReadiness::Missing,
        },
        DatabaseState::Unreachable => ReadyResponse {
            ready: false,
            database: DatabaseReadiness::Unreachable,
        },
        DatabaseState::Configured(pool) => match ping_database(pool).await {
            Ok(()) => match sqlx::query("SELECT 1 FROM shop_settings WHERE id = 1")
                .fetch_optional(pool)
                .await
            {
                Ok(Some(_)) => ReadyResponse {
                    ready: true,
                    database: DatabaseReadiness::Ok,
                },
                Ok(None) | Err(_) => {
                    tracing::warn!("PostgreSQL reachable but schema is not ready");
                    ReadyResponse {
                        ready: false,
                        database: DatabaseReadiness::Unreachable,
                    }
                }
            },
            Err(_) => {
                tracing::warn!("PostgreSQL ping failed or timed out");
                ReadyResponse {
                    ready: false,
                    database: DatabaseReadiness::Unreachable,
                }
            }
        },
    };

    let status = if response.ready {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    (status, Json(response)).into_response()
}

pub async fn openapi() -> Json<serde_json::Value> {
    Json(openapi_document())
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    use super::*;
    use crate::app;
    use crate::db::connect_database;

    async fn json_body(response: axum::response::Response) -> serde_json::Value {
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        serde_json::from_slice(&bytes).unwrap()
    }

    async fn call(router: axum::Router, path: &str) -> axum::response::Response {
        router
            .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn health_is_ok_without_database() {
        let response = call(
            app(AppState::for_tests(DatabaseState::Missing)),
            "/api/health",
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        let body = json_body(response).await;
        assert_eq!(body["status"], "ok");
        assert_eq!(body["service"], "khanect-api");
    }

    #[tokio::test]
    async fn ready_is_not_healthy_when_database_url_missing() {
        let response = call(
            app(AppState::for_tests(DatabaseState::Missing)),
            "/api/ready",
        )
        .await;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let body = json_body(response).await;
        assert_eq!(body["ready"], false);
        assert_eq!(body["database"], "missing");
    }

    #[tokio::test]
    async fn ready_is_not_healthy_when_database_url_malformed() {
        let response = call(
            app(AppState::for_tests(DatabaseState::Unreachable)),
            "/api/ready",
        )
        .await;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let body = json_body(response).await;
        assert_eq!(body["ready"], false);
        assert_eq!(body["database"], "unreachable");
    }

    #[tokio::test]
    async fn lazy_pool_to_closed_port_is_configured_but_not_ready() {
        let database = connect_database(Some("postgres://khanect:khanect@127.0.0.1:1/khanect"));
        assert!(
            matches!(database, DatabaseState::Configured(_)),
            "parseable URL must keep a lazy pool"
        );
        let response = call(app(AppState::for_tests(database)), "/api/ready").await;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let body = json_body(response).await;
        assert_eq!(body["ready"], false);
        assert_eq!(body["database"], "unreachable");
    }

    #[tokio::test]
    async fn openapi_contract_lists_probe_paths_only() {
        let response = call(
            app(AppState::for_tests(DatabaseState::Missing)),
            "/api/openapi.json",
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        let body = json_body(response).await;
        assert!(body["paths"]["/api/health"].is_object());
        assert!(body["paths"]["/api/ready"].is_object());
        assert!(body["paths"]["/api/sales"].is_null());
    }
}

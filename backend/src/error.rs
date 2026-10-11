use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;

#[derive(Debug, Clone)]
pub struct AppError {
    pub status: StatusCode,
    pub code: &'static str,
    pub message: String,
    pub details: Option<serde_json::Value>,
}

#[derive(Serialize)]
struct ErrorEnvelope<'a> {
    error: ErrorBody<'a>,
}

#[derive(Serialize)]
struct ErrorBody<'a> {
    code: &'a str,
    message: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<&'a serde_json::Value>,
}

impl AppError {
    pub fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn version_conflict(current_version: i32) -> Self {
        let mut error = Self::new(
            StatusCode::CONFLICT,
            "version_conflict",
            "resource changed; reload and retry",
        );
        error.details = Some(serde_json::json!({"current_version": current_version}));
        error
    }
    pub fn last_active_admin() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            "last_active_admin",
            "business must retain at least one active admin",
        )
    }
    pub fn unauthenticated() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "unauthenticated",
            "authentication required",
        )
    }

    pub fn forbidden() -> Self {
        Self::new(StatusCode::FORBIDDEN, "forbidden", "not permitted")
    }

    pub fn csrf() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "csrf_rejected",
            "origin or csrf check failed",
        )
    }

    pub fn validation(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "validation_failed", message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, "not_found", message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, "conflict", message)
    }

    pub fn idempotency_mismatch() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            "idempotency_mismatch",
            "idempotency key reused with a different payload",
        )
    }

    pub fn period_closed() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            "period_closed",
            "period is closed or missing",
        )
    }

    pub fn unbalanced_journal() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "unbalanced_journal",
            "journal debits must equal credits",
        )
    }

    pub fn rate_limited() -> Self {
        Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "too many login attempts",
        )
    }

    pub fn saturated() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "pool_saturated",
            "server is busy; retry shortly",
        )
    }

    /// A deadlock or serialization failure rolled the change back; nothing was saved
    /// and the same request can be sent again.
    pub fn try_again() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "try_again",
            "another change was in progress; nothing was saved, please try again",
        )
    }

    /// True for authentication failures (401) only. Used to decide whether a
    /// legacy miss may fall through to managed-session resolution; every
    /// other error (DB outage, saturation) propagates with its own status.
    pub fn is_auth_failure(&self) -> bool {
        self.status == StatusCode::UNAUTHORIZED
    }

    pub fn unavailable() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            "database is not ready",
        )
    }

    /// Lifecycle delivery misconfigured while registration is enabled.
    /// Same envelope code as `unavailable`; the message names the
    /// subsystem without secrets or account detail.
    pub fn delivery_unavailable() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            "lifecycle delivery is not configured",
        )
    }

    pub fn internal() -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal",
            "request failed",
        )
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let body = Json(ErrorEnvelope {
            error: ErrorBody {
                code: self.code,
                message: &self.message,
                details: self.details.as_ref(),
            },
        });
        (self.status, body).into_response()
    }
}

impl From<sqlx::Error> for AppError {
    fn from(error: sqlx::Error) -> Self {
        match &error {
            sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
                Self::conflict(unique_conflict_message(db.constraint()))
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("variants_base_unit_history_lock")
                    || db.constraint() == Some("catalog_base_units_referenced_active") =>
            {
                Self::conflict("catalog unit is locked by existing quantity history")
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("variants_purchase_order_receiving_semantics_lock") =>
            {
                Self::conflict(
                    "catalog receiving settings are locked by an outstanding confirmed purchase order",
                )
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("variants_sales_order_fulfillment_semantics_lock") =>
            {
                Self::conflict(
                    "catalog fulfillment settings are locked by an outstanding accepted sales order",
                )
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("variants_reorder_policy_semantics_lock") =>
            {
                Self::conflict(
                    "catalog unit and tracking mode are locked while a reorder policy exists",
                )
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("inventory_locations_current_active")
                    || db.constraint() == Some("shop_settings_current_location_active") =>
            {
                Self::conflict("the current shop location must remain active")
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("shop_settings_location_change_after_stock_history") =>
            {
                Self::conflict("current location cannot change after stock history exists")
            }
            sqlx::Error::Database(db) if db.code().as_deref() == Some("23514") => {
                Self::validation("stored values violate a data constraint")
            }
            sqlx::Error::Database(db) if db.code().as_deref() == Some("22003") => {
                Self::validation("an amount or quantity is too large")
            }
            sqlx::Error::Database(db)
                if matches!(db.code().as_deref(), Some("40P01" | "40001")) =>
            {
                Self::try_again()
            }
            sqlx::Error::Database(db) if db.code().as_deref() == Some("57014") => Self::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "statement_timeout",
                "report took too long; narrow the date range",
            ),
            sqlx::Error::RowNotFound => Self::not_found("not found"),
            sqlx::Error::PoolTimedOut => Self::saturated(),
            _ => {
                tracing::error!(error = %error, "database operation failed");
                Self::internal()
            }
        }
    }
}

fn unique_conflict_message(constraint: Option<&str>) -> &'static str {
    match constraint {
        Some("cash_sessions_one_open") => {
            "A till is already open. Ask the owner or accountant to review and close it before opening another."
        }
        _ => "duplicate value",
    }
}

#[cfg(test)]
mod tests {
    use super::{AppError, unique_conflict_message};
    use axum::http::StatusCode;

    #[test]
    fn existing_open_till_conflict_has_scoped_recovery_guidance() {
        let error = AppError::conflict(unique_conflict_message(Some("cash_sessions_one_open")));
        assert_eq!(error.status, StatusCode::CONFLICT);
        assert_eq!(error.code, "conflict");
        assert!(error.message.contains("owner or accountant"));
        assert!(error.message.contains("before opening another"));
        for other_constraint in [None, Some("users_username_key"), Some("other_unique_key")] {
            assert_eq!(unique_conflict_message(other_constraint), "duplicate value");
        }
    }
}

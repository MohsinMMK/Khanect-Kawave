use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;

/// What a stock posting for a made-to-order item (migration 0118) answers.
pub const MADE_TO_ORDER_NO_STOCK: &str =
    "This item is made to order, so it has no stock to receive, count, move or hold.";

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
            "This changed since you opened it. Reload and try again.",
        );
        error.details = Some(serde_json::json!({"current_version": current_version}));
        error
    }
    pub fn last_active_admin() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            "last_active_admin",
            "The shop must keep at least one active admin.",
        )
    }
    pub fn unauthenticated() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "unauthenticated",
            "Sign in to continue.",
        )
    }

    pub fn forbidden() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "forbidden",
            "You do not have permission to do this.",
        )
    }

    /// The shop's own property is one the caller's role may read but not
    /// change (`custom_property_access`).
    pub fn field_locked(field: &str) -> Self {
        let mut error = Self::new(
            StatusCode::FORBIDDEN,
            "field_locked",
            "Only the owner can change this.",
        );
        error.details = Some(serde_json::json!({ "field": field }));
        error
    }

    /// The Console suspended this shop (`docs/specs/platform.md`, Shop
    /// states): staff sign-in, switch and every staff route.
    pub fn shop_suspended() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "shop_suspended",
            "This shop is paused. Contact Kawave.",
        )
    }

    pub fn csrf() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "csrf_rejected",
            "Your session could not be checked. Refresh the page and try again.",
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
            "This was already sent with different details. Start it again.",
        )
    }

    pub fn period_closed() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            "period_closed",
            "The books are not open for this date. Ask the owner or accountant to open them.",
        )
    }

    pub fn unbalanced_journal() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "unbalanced_journal",
            "Debits and credits must be equal.",
        )
    }

    pub fn rate_limited() -> Self {
        Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "Too many sign-in attempts. Wait a few minutes and try again.",
        )
    }

    /// Short per-address cooldown on invitation links (open and accept). Not a
    /// sign-in limit, so it does not mention signing in.
    pub fn cooldown_limited() -> Self {
        Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "Too many attempts. Wait a moment and try again.",
        )
    }

    pub fn saturated() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "pool_saturated",
            "The system is busy. Try again in a moment.",
        )
    }

    /// A deadlock or serialization failure rolled the change back; nothing was saved
    /// and the same request can be sent again.
    pub fn try_again() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "try_again",
            "Another change was saving at the same time. Nothing was saved. Try again.",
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
            "The system is not ready yet. Try again shortly.",
        )
    }

    /// Lifecycle delivery misconfigured while registration is enabled.
    /// Same envelope code as `unavailable`; the message names the
    /// subsystem without secrets or account detail.
    pub fn delivery_unavailable() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            "Email sending is not set up yet.",
        )
    }

    /// Document email (PDF delivery, reminders, quote sends) is switched off
    /// for this deployment; refused before anything is queued.
    pub fn document_delivery_off() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "delivery_off",
            "Sending documents by email is turned off for now.",
        )
    }

    pub fn internal() -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal",
            "Something went wrong. Try again.",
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
                Self::conflict("This unit cannot change because stock already uses it.")
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("variants_purchase_order_receiving_semantics_lock") =>
            {
                Self::conflict(
                    "This item's unit and tracking cannot change while a confirmed purchase order uses it.",
                )
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("variants_sales_order_fulfillment_semantics_lock") =>
            {
                Self::conflict(
                    "This item's unit and tracking cannot change while an accepted sales order uses it.",
                )
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("variants_reorder_policy_semantics_lock") =>
            {
                Self::conflict(
                    "This item's unit and tracking cannot change while a reorder rule exists for it.",
                )
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("inventory_locations_current_active")
                    || db.constraint() == Some("shop_settings_current_location_active") =>
            {
                Self::conflict("The main location must stay active.")
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("shop_settings_location_change_after_stock_history") =>
            {
                Self::conflict("The main location cannot change once stock has moved.")
            }
            sqlx::Error::Database(db) if db.constraint() == Some("shop_settings_locale_locked") => {
                Self::new(
                    StatusCode::CONFLICT,
                    "currency_locked",
                    "The country, time zone and currency cannot change after the first sale or purchase.",
                )
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("shop_settings_time_zone_known") =>
            {
                // The country list names a zone the server's time zone data lacks.
                Self::new(
                    StatusCode::BAD_REQUEST,
                    "time_zone_invalid",
                    "This time zone isn't available. Choose another one.",
                )
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("documents_currency_is_book_currency") =>
            {
                Self::conflict("This document is not in the shop's currency.")
            }
            sqlx::Error::Database(db) if db.constraint() == Some("journal_lines_balanced") => {
                // The deferred balance trigger (migration 0095) is a backstop: every
                // posting path checks balance first, so reaching it is a server bug.
                tracing::error!(
                    constraint = "journal_lines_balanced",
                    "an unbalanced journal reached commit"
                );
                Self::unbalanced_journal()
            }
            // Made-to-order items (migration 0118) never hold counted stock.
            sqlx::Error::Database(db)
                if db.constraint() == Some("variants_made_to_order_no_stock") =>
            {
                Self::conflict(MADE_TO_ORDER_NO_STOCK)
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("variants_made_to_order_without_stock") =>
            {
                Self::conflict(
                    "This item still has stock, holds or batch tracking. Bring its stock to zero before making it to order.",
                )
            }
            // Recipes (migration 0124) keep their items' stock modes.
            sqlx::Error::Database(db)
                if db.constraint() == Some("variants_ingredient_stays_counted") =>
            {
                Self::conflict(
                    "This item is an ingredient in a recipe or option, so it stays counted by quantity.",
                )
            }
            sqlx::Error::Database(db)
                if db.constraint() == Some("variants_recipe_stays_made_to_order") =>
            {
                Self::conflict(
                    "This item has a recipe, so it stays made to order. Clear its recipe first.",
                )
            }
            sqlx::Error::Database(db) if db.code().as_deref() == Some("23514") => {
                Self::validation("A value is not valid. Check what you entered and try again.")
            }
            sqlx::Error::Database(db) if db.code().as_deref() == Some("22003") => {
                // Numeric overflow reached the database: input validation let a value
                // through that the column cannot hold. Log codes only, never values.
                tracing::warn!(
                    sqlstate = "22003",
                    constraint = db.constraint().unwrap_or(""),
                    "database numeric overflow answered as validation_failed"
                );
                Self::validation("An amount or quantity is too large.")
            }
            sqlx::Error::Database(db)
                if matches!(db.code().as_deref(), Some("40P01" | "40001")) =>
            {
                tracing::warn!(
                    sqlstate = db.code().as_deref().unwrap_or(""),
                    constraint = db.constraint().unwrap_or(""),
                    "database rolled back a deadlock or serialization failure; answered try_again"
                );
                Self::try_again()
            }
            sqlx::Error::Database(db) if db.code().as_deref() == Some("57014") => Self::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "statement_timeout",
                "This took too long to finish. Try again; for a report, choose a shorter date range.",
            ),
            sqlx::Error::RowNotFound => Self::not_found("Not found."),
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
        Some("variants_variations_unique") => {
            "This product already has an active item like this. Change or archive one of them."
        }
        _ => "This value is already used.",
    }
}

/// Plain words for a snake_case request field name, for use inside a message
/// shown to staff ("unit_cost" becomes "unit cost").
pub fn field_label(field: &str) -> String {
    // Whole names the screens call something else: Cash & payments says
    // "Amount to apply" for a receipt allocation, New sale shows each
    // settlement as a payment, and staff never see request keys.
    match field.replace('_', " ").trim() {
        "allocation amount" | "allocation" => return "amount to apply".to_owned(),
        "settlement amount" | "settlement" => return "payment amount".to_owned(),
        "idempotency key" => return "request".to_owned(),
        _ => {}
    }
    field
        .split('_')
        .filter(|word| !word.is_empty() && *word != "id")
        .map(|word| match word {
            "party" => "customer or supplier",
            "variant" => "item",
            "qar" => "QAR",
            other => other,
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Plain message for a document-delivery validation failure. The delivery
/// layer reports short internal reasons; staff see a sentence instead.
pub fn delivery_validation_message(reason: &str) -> &'static str {
    match reason {
        "recipient email" => "Enter a valid email address for the recipient.",
        "recipient name" => "The recipient name is not valid.",
        _ => "This could not be sent. Reload the page and try again.",
    }
}

#[cfg(test)]
mod tests {
    use super::{AppError, field_label, unique_conflict_message};
    use axum::http::StatusCode;

    #[test]
    fn field_labels_use_the_names_staff_see() {
        assert_eq!(field_label("allocation amount"), "amount to apply");
        assert_eq!(field_label("allocation_amount"), "amount to apply");
        assert_eq!(field_label("settlement amount"), "payment amount");
        assert_eq!(field_label("party_id"), "customer or supplier");
        assert_eq!(field_label("variant_id"), "item");
        assert_eq!(field_label("unit_price"), "unit price");
        assert_eq!(field_label("idempotency_key"), "request");
        assert_eq!(field_label("held_sale_id"), "held sale");
    }

    #[test]
    fn existing_open_till_conflict_has_scoped_recovery_guidance() {
        let error = AppError::conflict(unique_conflict_message(Some("cash_sessions_one_open")));
        assert_eq!(error.status, StatusCode::CONFLICT);
        assert_eq!(error.code, "conflict");
        assert!(error.message.contains("owner or accountant"));
        assert!(error.message.contains("before opening another"));
        for other_constraint in [None, Some("users_username_key"), Some("other_unique_key")] {
            assert_eq!(
                unique_conflict_message(other_constraint),
                "This value is already used."
            );
        }
    }
}

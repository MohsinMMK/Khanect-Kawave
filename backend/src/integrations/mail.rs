//! What Resend says became of a document email: delivered or bounced. One
//! address for this Kawave, not for a shop; the shop and the delivery are the
//! tags Kawave put on the email, and Resend signs them with everything else.
//! <https://resend.com/docs/webhooks/introduction>
use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post;
use chrono::{DateTime, Utc};
use serde::Deserialize;

use super::incoming::standard;
use crate::AppState;
use crate::document_delivery::contract::{DeliveryError, DeliveryStatus};
use crate::document_delivery::repository::{ProviderConfirmation, record_confirmation};
use crate::error::AppError;
use crate::tenancy::resolve_registered_business;

pub(crate) const PATH: &str = "/api/hooks/mail";
const MAX_BODY_BYTES: usize = 64 * 1024;

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route(PATH, post(news))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
}

#[derive(Deserialize)]
struct News {
    #[serde(rename = "type")]
    kind: String,
    created_at: DateTime<Utc>,
    data: Email,
}

#[derive(Deserialize)]
struct Email {
    email_id: String,
    #[serde(default)]
    tags: Tags,
}

#[derive(Default, Deserialize)]
struct Tags {
    shop: Option<String>,
    delivery: Option<String>,
}

/// Anything but a 2xx is sent again for a day, so only what may work later
/// is refused: other mail, other news and closed shops are simply noted.
async fn news(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<StatusCode, AppError> {
    let secret = state
        .integrations
        .mail_secret()
        .ok_or_else(|| AppError::not_found("There is no such address."))?;
    let event_id = standard(secret, &headers, &body, Utc::now().timestamp()).map_err(|_| {
        AppError::new(
            StatusCode::UNAUTHORIZED,
            "integration_not_believed",
            "The signature does not match.",
        )
    })?;
    let done = Ok(StatusCode::NO_CONTENT);
    let Ok(news) = serde_json::from_slice::<News>(&body) else {
        return done;
    };
    let status = match news.kind.as_str() {
        "email.delivered" => DeliveryStatus::DeliveredConfirmed,
        "email.bounced" => DeliveryStatus::Bounced,
        _ => return done,
    };
    let (Some(shop), Some(delivery_id)) = (news.data.tags.shop, news.data.tags.delivery) else {
        return done;
    };
    let lease = match resolve_registered_business(&state, &shop).await {
        Ok(lease) => lease,
        Err(error) if error.status.is_server_error() => return Err(error),
        Err(_) => return done,
    };
    let mut tx = lease.pool().begin().await?;
    let sent: Option<(String, String)> = sqlx::query_as(
        "SELECT document_id, status FROM document_deliveries WHERE business_id = $1 AND id = $2",
    )
    .bind(&shop)
    .bind(&delivery_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((document_id, now)) = sent else {
        return done;
    };
    // The news was faster than our own note that Resend took the email.
    if now == DeliveryStatus::Dispatching.as_str() {
        return Err(AppError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "integration_not_ready",
            "This email is still being sent. Try again.",
        ));
    }
    let confirmation = ProviderConfirmation {
        business_id: &shop,
        document_id: &document_id,
        delivery_id: &delivery_id,
        provider_message_id: &news.data.email_id,
        event_id: &event_id,
        status,
        occurred_at: news.created_at,
    };
    match record_confirmation(&mut tx, &confirmation).await {
        Ok(_) => tx.commit().await?,
        Err(DeliveryError::Database(error)) => return Err(error.into()),
        Err(error) => {
            tracing::warn!(%delivery_id, ?error, "news about an email was not used");
        }
    }
    done
}

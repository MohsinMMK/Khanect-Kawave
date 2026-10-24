//! Help from inside a shop (CON-9, `docs/specs/platform.md`, Approved
//! Console contract): writing to Khanect support, and an owner downloading
//! the shop's records as a ZIP of CSV files.
use axum::{
    Json,
    extract::State,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use chrono::Utc;
use serde::Deserialize;

use crate::auth::console::support::{self, MyRequest};
use crate::auth::extract::{AllowAccessPending, AuthUser, Role};
use crate::db::require_pool;
use crate::domain::shop_export;
use crate::{AppState, error::AppError};

/// The shortest wait between two downloads of one shop's records.
const EXPORT_COOLDOWN_MINUTES: i64 = 10;
/// Shop downloads built at once on this server. Each is held in memory, up
/// to the export's size cap, so the rest wait for a free slot.
static EXPORTS_AT_ONCE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

#[derive(Debug, Deserialize)]
pub struct SupportRequestBody {
    pub topic: String,
    pub message: String,
    #[serde(default)]
    pub page: String,
}

pub async fn send_request(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<SupportRequestBody>,
) -> Result<(StatusCode, Json<MyRequest>), AppError> {
    let request = support::send(&state, &user, &body.topic, &body.message, &body.page).await?;
    Ok((StatusCode::CREATED, Json(request)))
}

pub async fn my_requests(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<Vec<MyRequest>>, AppError> {
    Ok(Json(support::mine(&state, &user).await?))
}

/// The shop's records as one ZIP, built now and never stored. Owners only.
pub async fn export_data(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Response, AppError> {
    user.require_role(&[Role::Owner])?;
    let (Some(identity_id), Some(business_id)) =
        (user.identity_id.as_deref(), user.business_id.as_deref())
    else {
        return Err(AppError::forbidden());
    };
    let control = require_pool(&state.control)?;
    let Ok(_slot) = EXPORTS_AT_ONCE.try_acquire() else {
        return Err(AppError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "Another shop's records are being prepared. Try again in a minute.",
        ));
    };
    // One download at a time per shop, so two clicks cannot both pass the
    // cooldown; the lock is held until the download is recorded.
    let mut tx = control.begin().await?;
    let locked: bool = sqlx::query_scalar(
        "SELECT pg_try_advisory_xact_lock(hashtextextended('shop-export:' || $1, 0))",
    )
    .bind(business_id)
    .fetch_one(&mut *tx)
    .await?;
    if !locked {
        return Err(AppError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "This shop's records are being prepared. Try again in a minute.",
        ));
    }
    let recent: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM kawave_control.shop_exports
                        WHERE business_id = $1
                          AND created_at > now() - make_interval(mins => $2))",
    )
    .bind(business_id)
    .bind(EXPORT_COOLDOWN_MINUTES as i32)
    .fetch_one(&mut *tx)
    .await?;
    if recent {
        return Err(AppError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "This shop's records were downloaded a few minutes ago. Try again in 10 minutes.",
        ));
    }
    let pool = user.tenant_pool(&state)?;
    let shop_name: String = sqlx::query_scalar("SELECT shop_name FROM shop_settings WHERE id = 1")
        .fetch_optional(&pool)
        .await?
        .unwrap_or_default();
    let now = Utc::now();
    let export = shop_export::build(&pool, &shop_name, now).await?;
    sqlx::query(
        "INSERT INTO kawave_control.shop_exports
             (export_id, business_id, identity_id, tables_count, rows_count, size_bytes)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(crate::ids::new_id())
    .bind(business_id)
    .bind(identity_id)
    .bind(export.tables)
    .bind(export.rows)
    .bind(export.bytes.len() as i64)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let mut response = export.bytes.into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/zip"),
    );
    headers.insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!(
            "attachment; filename=\"kawave-records-{}.zip\"",
            now.format("%Y-%m-%d")
        ))
        .map_err(|_| AppError::internal())?,
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    headers.insert(
        header::HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    Ok(response)
}

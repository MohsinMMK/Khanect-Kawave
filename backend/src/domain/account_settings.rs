//! A person's own Settings facts in this shop: their profile picture and
//! which Communication emails they get. Both are descriptive only; nothing
//! financial or stock-related reads them.
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use crate::error::AppError;
use crate::ids::new_id;

use super::catalog_media::{BinaryImage, decode_raster_image};

/// Matches the `user_avatars_size_valid` check.
pub const USER_AVATAR_MAX_BYTES: usize = 128 * 1024;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UserAvatarWrite {
    pub bytes_base64: String,
    pub mime: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NotificationPreferences {
    pub payment_received: bool,
    pub invoice_overdue: bool,
    pub quote_decided: bool,
    pub weekly_summary: bool,
}

impl Default for NotificationPreferences {
    /// Matches the column defaults in `user_notification_preferences`.
    fn default() -> Self {
        Self {
            payment_received: true,
            invoice_overdue: true,
            quote_decided: true,
            weekly_summary: false,
        }
    }
}

async fn audit(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: &str,
    action: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, 'user', $2, $4)",
    )
    .bind(new_id())
    .bind(user_id)
    .bind(action)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn set_user_avatar(
    pool: &PgPool,
    user_id: &str,
    write: UserAvatarWrite,
) -> Result<(), AppError> {
    let bytes = decode_raster_image(&write.bytes_base64, &write.mime, USER_AVATAR_MAX_BYTES)?;
    let sha256 = hex::encode(Sha256::digest(&bytes));
    let mut tx = pool.begin().await?;
    sqlx::query(
        "INSERT INTO user_avatars (user_id, bytes, mime, sha256)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE
         SET bytes = EXCLUDED.bytes, mime = EXCLUDED.mime, sha256 = EXCLUDED.sha256,
             updated_at = now()",
    )
    .bind(user_id)
    .bind(&bytes)
    .bind(&write.mime)
    .bind(&sha256)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        user_id,
        "user.avatar_set",
        json!({ "mime": write.mime, "bytes": bytes.len(), "sha256": sha256 }),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Removing a picture that is not there is a no-op.
pub async fn remove_user_avatar(pool: &PgPool, user_id: &str) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    let removed = sqlx::query("DELETE FROM user_avatars WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if removed > 0 {
        audit(&mut tx, user_id, "user.avatar_remove", json!({})).await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn user_avatar(pool: &PgPool, user_id: &str) -> Result<BinaryImage, AppError> {
    let (bytes, mime, sha256) = sqlx::query_as::<_, (Vec<u8>, String, String)>(
        "SELECT bytes, mime, sha256 FROM user_avatars WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("This person has no picture."))?;
    Ok(BinaryImage {
        bytes,
        mime,
        etag: format!("\"{sha256}\""),
    })
}

/// One person's picture in the Team list; `version` changes with the picture
/// so browsers fetch the new one.
#[derive(Debug, Serialize)]
pub struct AvatarVersion {
    pub user_id: String,
    pub version: String,
}

/// The people in this shop who have a picture, so lists ask only for those.
pub async fn users_with_avatars(pool: &PgPool) -> Result<Vec<AvatarVersion>, AppError> {
    let rows = sqlx::query_as::<_, (String, String)>(
        "SELECT user_id, left(sha256, 16) FROM user_avatars ORDER BY user_id",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(user_id, version)| AvatarVersion { user_id, version })
        .collect())
}

pub async fn notification_preferences(
    pool: &PgPool,
    user_id: &str,
) -> Result<NotificationPreferences, AppError> {
    let row = sqlx::query_as::<_, (bool, bool, bool, bool)>(
        "SELECT payment_received, invoice_overdue, quote_decided, weekly_summary
         FROM user_notification_preferences WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;
    Ok(row.map_or_else(
        NotificationPreferences::default,
        |(payment_received, invoice_overdue, quote_decided, weekly_summary)| {
            NotificationPreferences {
                payment_received,
                invoice_overdue,
                quote_decided,
                weekly_summary,
            }
        },
    ))
}

pub async fn set_notification_preferences(
    pool: &PgPool,
    user_id: &str,
    preferences: NotificationPreferences,
) -> Result<NotificationPreferences, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query(
        "INSERT INTO user_notification_preferences
            (user_id, payment_received, invoice_overdue, quote_decided, weekly_summary)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id) DO UPDATE
         SET payment_received = EXCLUDED.payment_received,
             invoice_overdue = EXCLUDED.invoice_overdue,
             quote_decided = EXCLUDED.quote_decided,
             weekly_summary = EXCLUDED.weekly_summary,
             updated_at = now()",
    )
    .bind(user_id)
    .bind(preferences.payment_received)
    .bind(preferences.invoice_overdue)
    .bind(preferences.quote_decided)
    .bind(preferences.weekly_summary)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        user_id,
        "user.notification_preferences",
        serde_json::to_value(preferences).map_err(|_| AppError::internal())?,
    )
    .await?;
    tx.commit().await?;
    Ok(preferences)
}

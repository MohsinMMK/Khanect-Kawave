//! A customer's or supplier's profile picture. The browser shrinks and
//! compresses it before upload; the server keeps one small PNG, WebP or JPEG
//! per party, checks that its content matches its type, and audits each
//! change. Pictures are descriptive only: nothing financial reads them.
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use crate::error::AppError;
use crate::ids::new_id;

use super::catalog_media::{BinaryImage, decode_raster_image};

/// Matches the `party_avatars_size_valid` check: small enough that the JSON
/// upload fits the default request limit.
pub const AVATAR_MAX_BYTES: usize = 128 * 1024;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PartyAvatarWrite {
    pub bytes_base64: String,
    pub mime: String,
}

async fn lock_party(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    party_id: &str,
) -> Result<(), AppError> {
    let active =
        sqlx::query_scalar::<_, bool>("SELECT is_active FROM parties WHERE id = $1 FOR UPDATE")
            .bind(party_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| AppError::not_found("Customer or supplier not found."))?;
    // An archived profile keeps its picture as it was until it is restored.
    if !active {
        return Err(super::party::party_archived());
    }
    Ok(())
}

async fn audit(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    actor_id: &str,
    action: &str,
    party_id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, 'party', $4, $5)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(party_id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Sets or replaces the picture.
pub async fn set_party_avatar(
    pool: &PgPool,
    actor_id: &str,
    party_id: &str,
    write: PartyAvatarWrite,
) -> Result<(), AppError> {
    let bytes = decode_raster_image(&write.bytes_base64, &write.mime, AVATAR_MAX_BYTES)?;
    let sha256 = hex::encode(Sha256::digest(&bytes));
    let mut tx = pool.begin().await?;
    lock_party(&mut tx, party_id).await?;
    sqlx::query(
        "INSERT INTO party_avatars (party_id, bytes, mime, sha256, updated_by_user_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (party_id) DO UPDATE
         SET bytes = EXCLUDED.bytes, mime = EXCLUDED.mime, sha256 = EXCLUDED.sha256,
             updated_at = now(), updated_by_user_id = EXCLUDED.updated_by_user_id",
    )
    .bind(party_id)
    .bind(&bytes)
    .bind(&write.mime)
    .bind(&sha256)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        actor_id,
        "party.avatar_set",
        party_id,
        json!({ "mime": write.mime, "bytes": bytes.len(), "sha256": sha256 }),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Removes the picture; removing one that is not there is a no-op.
pub async fn remove_party_avatar(
    pool: &PgPool,
    actor_id: &str,
    party_id: &str,
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    lock_party(&mut tx, party_id).await?;
    let removed = sqlx::query("DELETE FROM party_avatars WHERE party_id = $1")
        .bind(party_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if removed > 0 {
        audit(
            &mut tx,
            actor_id,
            "party.avatar_remove",
            party_id,
            json!({}),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn party_avatar(pool: &PgPool, party_id: &str) -> Result<BinaryImage, AppError> {
    let (bytes, mime, sha256) = sqlx::query_as::<_, (Vec<u8>, String, String)>(
        "SELECT bytes, mime, sha256 FROM party_avatars WHERE party_id = $1",
    )
    .bind(party_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("This profile has no picture."))?;
    Ok(BinaryImage {
        bytes,
        mime,
        etag: format!("\"{sha256}\""),
    })
}

#[cfg(test)]
mod tests {
    use base64::{Engine, engine::general_purpose::STANDARD};

    use super::*;

    #[test]
    fn avatar_rejects_large_mismatched_and_vector_images() {
        let png = |len: usize| {
            let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
            bytes.resize(len, 0);
            STANDARD.encode(bytes)
        };
        assert!(decode_raster_image(&png(AVATAR_MAX_BYTES), "image/png", AVATAR_MAX_BYTES).is_ok());
        assert!(
            decode_raster_image(&png(AVATAR_MAX_BYTES + 1), "image/png", AVATAR_MAX_BYTES).is_err()
        );
        assert!(decode_raster_image(&png(64), "image/jpeg", AVATAR_MAX_BYTES).is_err());
        assert!(
            decode_raster_image(
                &STANDARD.encode(b"<svg/>"),
                "image/svg+xml",
                AVATAR_MAX_BYTES
            )
            .is_err()
        );
    }
}

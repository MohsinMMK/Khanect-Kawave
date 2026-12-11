//! "Invoices & quotes" configuration (0078) and the immutable business logo
//! (0079). Owner/accountant manage; every staff role reads through
//! `GET /api/settings`. Issued invoices and quote revisions freeze what they
//! print at issue, so nothing here rewrites or re-reads history.
use base64::{Engine, engine::general_purpose::STANDARD};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::domain::settings::{ShopSettings, get_settings_tx};
use crate::error::AppError;
use crate::ids::new_id;

pub const INVOICE_DEFAULT_NOTES_MAX: usize = 2000;
pub const QUOTE_DEFAULT_TERMS_MAX: usize = 4000;
pub const PAYMENT_DETAILS_MAX: usize = 2000;
pub const RECEIPT_FOOTER_MAX: usize = 500;
pub const RETURN_POLICY_MAX: usize = 2000;
pub const NUMBER_PREFIX_MAX: usize = 12;
pub const LOGO_MAX_BYTES: usize = 256 * 1024;

/// `PATCH /api/settings/documents` body. Omitted fields keep their value;
/// `null` (or a blank string for text/prefixes) clears a nullable field.
/// `expected_version` must equal the current `configuration_version`.
#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(deny_unknown_fields)]
pub struct DocumentSettingsPatch {
    pub expected_version: i32,
    #[serde(default, deserialize_with = "present")]
    pub quote_validity_days: Option<Option<i32>>,
    #[serde(default, deserialize_with = "present")]
    pub invoice_default_notes: Option<Option<String>>,
    #[serde(default, deserialize_with = "present")]
    pub quote_default_terms: Option<Option<String>>,
    #[serde(default, deserialize_with = "present")]
    pub payment_details_text: Option<Option<String>>,
    #[serde(default, deserialize_with = "present")]
    pub receipt_footer_text: Option<Option<String>>,
    #[serde(default, deserialize_with = "present")]
    pub return_policy_text: Option<Option<String>>,
    #[serde(default)]
    pub receipt_shows_reference_notes: Option<bool>,
    #[serde(default, deserialize_with = "present")]
    pub invoice_number_prefix: Option<Option<String>>,
    #[serde(default, deserialize_with = "present")]
    pub quote_number_prefix: Option<Option<String>>,
    #[serde(default)]
    pub document_template_default: Option<String>,
    #[serde(default)]
    pub document_paper_default: Option<String>,
    /// Look new invoices and quotes start with (0136); `null` clears it.
    #[serde(default, deserialize_with = "present")]
    pub appearance_default: Option<Option<crate::domain::document_appearance::DocumentAppearance>>,
}

/// Distinguishes an explicit JSON `null` (Some(None)) from an omitted field.
pub(crate) fn present<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

/// Multi-line customer-visible text: trimmed, blank clears, Unicode character
/// limit, no control characters other than line breaks and tabs.
pub fn normalize_document_text(
    field: &str,
    value: Option<&str>,
    max: usize,
) -> Result<Option<String>, AppError> {
    let Some(value) = value.map(str::trim) else {
        return Ok(None);
    };
    if value.is_empty() {
        return Ok(None);
    }
    if value.chars().count() > max
        || value
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return Err(AppError::validation(format!(
            "The {field} must be at most {max} characters.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(Some(value.to_owned()))
}

/// Uppercases ASCII, then requires 1..12 of A-Z/0-9 with single inner hyphens
/// (no leading, trailing or doubled hyphen). Blank clears. Mirrors the 0078
/// CHECK constraint, which stays the final guard.
pub fn normalize_number_prefix(
    field: &str,
    value: Option<&str>,
) -> Result<Option<String>, AppError> {
    let Some(value) = value.map(str::trim) else {
        return Ok(None);
    };
    if value.is_empty() {
        return Ok(None);
    }
    let value = value.to_ascii_uppercase();
    let valid = value.len() <= NUMBER_PREFIX_MAX
        && value
            .bytes()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'-')
        && !value.starts_with('-')
        && !value.ends_with('-')
        && !value.contains("--");
    if !valid {
        return Err(AppError::validation(format!(
            "The {field} must be 1 to 12 letters or digits, with single hyphens between them.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(Some(value))
}

/// Owner/accountant authority rechecked against the live user row under lock,
/// so a demoted or deactivated session cannot change document configuration.
async fn lock_actor(tx: &mut Transaction<'_, Postgres>, actor_id: &str) -> Result<(), AppError> {
    let authorized: Option<bool> = sqlx::query_scalar(
        "SELECT (role IN ('owner','accountant') AND is_active) FROM users WHERE id=$1 FOR UPDATE",
    )
    .bind(actor_id)
    .fetch_optional(&mut **tx)
    .await?;
    if authorized != Some(true) {
        return Err(AppError::forbidden());
    }
    Ok(())
}

async fn lock_version(
    tx: &mut Transaction<'_, Postgres>,
    expected_version: i32,
) -> Result<ShopSettings, AppError> {
    let current = get_settings_tx(tx, true).await?;
    if expected_version != current.configuration_version {
        return Err(AppError::version_conflict(current.configuration_version));
    }
    Ok(current)
}

async fn audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, 'shop_settings', '1', $4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Saves the "Invoices & quotes" fields atomically with one audit event and a
/// `configuration_version` bump. Only new documents use the new values.
pub async fn patch_document_settings(
    pool: &PgPool,
    actor_id: &str,
    patch: DocumentSettingsPatch,
) -> Result<ShopSettings, AppError> {
    let mut tx = pool.begin().await?;
    lock_actor(&mut tx, actor_id).await?;
    let current = lock_version(&mut tx, patch.expected_version).await?;
    let changed: Vec<&str> = [
        ("quote_validity_days", patch.quote_validity_days.is_some()),
        (
            "invoice_default_notes",
            patch.invoice_default_notes.is_some(),
        ),
        ("quote_default_terms", patch.quote_default_terms.is_some()),
        ("payment_details_text", patch.payment_details_text.is_some()),
        ("receipt_footer_text", patch.receipt_footer_text.is_some()),
        ("return_policy_text", patch.return_policy_text.is_some()),
        (
            "receipt_shows_reference_notes",
            patch.receipt_shows_reference_notes.is_some(),
        ),
        (
            "invoice_number_prefix",
            patch.invoice_number_prefix.is_some(),
        ),
        ("quote_number_prefix", patch.quote_number_prefix.is_some()),
        (
            "document_template_default",
            patch.document_template_default.is_some(),
        ),
        (
            "document_paper_default",
            patch.document_paper_default.is_some(),
        ),
        ("appearance_default", patch.appearance_default.is_some()),
    ]
    .into_iter()
    .filter_map(|(name, present)| present.then_some(name))
    .collect();

    let quote_validity_days = match patch.quote_validity_days {
        Some(value) => value,
        None => current.quote_validity_days,
    };
    if quote_validity_days.is_some_and(|days| !(1..=365).contains(&days)) {
        return Err(AppError::validation(
            "Quotes can stay valid for 1 to 365 days.",
        ));
    }
    let text = |field: &str,
                incoming: Option<Option<String>>,
                prior: Option<String>,
                max: usize|
     -> Result<Option<String>, AppError> {
        match incoming {
            Some(value) => normalize_document_text(field, value.as_deref(), max),
            None => Ok(prior),
        }
    };
    let invoice_default_notes = text(
        "invoice_default_notes",
        patch.invoice_default_notes,
        current.invoice_default_notes,
        INVOICE_DEFAULT_NOTES_MAX,
    )?;
    let quote_default_terms = text(
        "quote_default_terms",
        patch.quote_default_terms,
        current.quote_default_terms,
        QUOTE_DEFAULT_TERMS_MAX,
    )?;
    let payment_details_text = text(
        "payment_details_text",
        patch.payment_details_text,
        current.payment_details_text,
        PAYMENT_DETAILS_MAX,
    )?;
    let receipt_footer_text = text(
        "receipt_footer_text",
        patch.receipt_footer_text,
        current.receipt_footer_text,
        RECEIPT_FOOTER_MAX,
    )?;
    let return_policy_text = text(
        "return_policy_text",
        patch.return_policy_text,
        current.return_policy_text,
        RETURN_POLICY_MAX,
    )?;
    let receipt_shows_reference_notes = patch
        .receipt_shows_reference_notes
        .unwrap_or(current.receipt_shows_reference_notes);
    let invoice_number_prefix = match patch.invoice_number_prefix {
        Some(value) => normalize_number_prefix("invoice_number_prefix", value.as_deref())?,
        None => current.invoice_number_prefix,
    };
    let quote_number_prefix = match patch.quote_number_prefix {
        Some(value) => normalize_number_prefix("quote_number_prefix", value.as_deref())?,
        None => current.quote_number_prefix,
    };
    let template = patch
        .document_template_default
        .unwrap_or(current.document_template_default);
    let paper = patch
        .document_paper_default
        .unwrap_or(current.document_paper_default);
    if !matches!(template.as_str(), "simple" | "detailed")
        || !matches!(paper.as_str(), "a4" | "a5" | "thermal")
    {
        return Err(AppError::validation(
            "Choose a valid document layout and paper size.",
        ));
    }
    let appearance_default = match patch.appearance_default {
        Some(value) => crate::domain::document_appearance::normalized_appearance(value)?,
        None => current.appearance_default,
    };
    sqlx::query(
        "UPDATE shop_settings SET
            quote_validity_days = $1, invoice_default_notes = $2, quote_default_terms = $3,
            payment_details_text = $4, receipt_footer_text = $5, return_policy_text = $6,
            receipt_shows_reference_notes = $7, invoice_number_prefix = $8,
            quote_number_prefix = $9, document_template_default = $10,
            document_paper_default = $11, document_appearance_default = $13,
            configuration_version = configuration_version + 1,
            updated_at = clock_timestamp(), updated_by_user_id = $12
         WHERE id = 1",
    )
    .bind(quote_validity_days)
    .bind(&invoice_default_notes)
    .bind(&quote_default_terms)
    .bind(&payment_details_text)
    .bind(&receipt_footer_text)
    .bind(&return_policy_text)
    .bind(receipt_shows_reference_notes)
    .bind(&invoice_number_prefix)
    .bind(&quote_number_prefix)
    .bind(&template)
    .bind(&paper)
    .bind(actor_id)
    .bind(appearance_default.map(sqlx::types::Json))
    .execute(&mut *tx)
    .await?;
    // Field names and prefixes only; long customer-visible text stays in the row.
    audit(
        &mut tx,
        actor_id,
        "settings.documents.patch",
        serde_json::json!({
            "changed_fields": changed,
            "invoice_number_prefix": invoice_number_prefix,
            "quote_number_prefix": quote_number_prefix,
            "prior_version": current.configuration_version,
            "configuration_version": current.configuration_version + 1,
        }),
    )
    .await?;
    let result = get_settings_tx(&mut tx, false).await?;
    tx.commit().await?;
    Ok(result)
}

/// `POST /api/settings/logo` body. `logo_mime` must match the sniffed bytes.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LogoUpload {
    pub expected_version: i32,
    pub logo_base64: String,
    pub logo_mime: String,
}

/// `DELETE /api/settings/logo` body.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LogoRemove {
    pub expected_version: i32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodedLogo {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
    pub sha256: String,
    pub width: Option<i32>,
    pub height: Option<i32>,
}

/// Raster magic-byte sniffing. SVG, GIF and anything else is rejected, so
/// active image content never reaches a logo.
pub fn sniff_logo_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

fn be16(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from(u16::from_be_bytes(
        bytes.get(at..at + 2)?.try_into().ok()?,
    )))
}

fn le16(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from(u16::from_le_bytes(
        bytes.get(at..at + 2)?.try_into().ok()?,
    )))
}

fn le24(bytes: &[u8], at: usize) -> Option<u32> {
    let b = bytes.get(at..at + 3)?;
    Some(u32::from(b[0]) | (u32::from(b[1]) << 8) | (u32::from(b[2]) << 16))
}

/// Cheap header-only dimensions; None when the header is not understood.
pub fn logo_dimensions(mime: &str, bytes: &[u8]) -> Option<(i32, i32)> {
    let (width, height) = match mime {
        "image/png" => {
            if bytes.get(12..16)? != b"IHDR" {
                return None;
            }
            let w = u32::from_be_bytes(bytes.get(16..20)?.try_into().ok()?);
            let h = u32::from_be_bytes(bytes.get(20..24)?.try_into().ok()?);
            (w, h)
        }
        "image/jpeg" => {
            let mut at = 2;
            loop {
                while *bytes.get(at)? == 0xff && *bytes.get(at + 1)? == 0xff {
                    at += 1;
                }
                if *bytes.get(at)? != 0xff {
                    return None;
                }
                let marker = *bytes.get(at + 1)?;
                if matches!(marker, 0xd8 | 0x01 | 0xd0..=0xd7) {
                    at += 2;
                    continue;
                }
                let length = be16(bytes, at + 2)? as usize;
                if length < 2 {
                    return None;
                }
                // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC).
                if matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc) {
                    let h = be16(bytes, at + 5)?;
                    let w = be16(bytes, at + 7)?;
                    break (w, h);
                }
                if marker == 0xda || marker == 0xd9 {
                    return None;
                }
                at += 2 + length;
            }
        }
        "image/webp" => match bytes.get(12..16)? {
            b"VP8X" => (le24(bytes, 24)? + 1, le24(bytes, 27)? + 1),
            b"VP8L" => {
                if *bytes.get(20)? != 0x2f {
                    return None;
                }
                let b = bytes.get(21..25)?;
                let bits = u32::from_le_bytes(b.try_into().ok()?);
                ((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1)
            }
            b"VP8 " => {
                if bytes.get(23..26)? != [0x9d, 0x01, 0x2a] {
                    return None;
                }
                (le16(bytes, 26)? & 0x3fff, le16(bytes, 28)? & 0x3fff)
            }
            _ => return None,
        },
        _ => return None,
    };
    let range = 1..=65535;
    (range.contains(&width) && range.contains(&height)).then_some((width as i32, height as i32))
}

/// Decodes base64, enforces the 256 KiB limit, sniffs PNG/JPEG/WebP and
/// requires the declared MIME to match the sniffed type.
pub fn decode_logo(encoded: &str, declared_mime: &str) -> Result<DecodedLogo, AppError> {
    if !matches!(declared_mime, "image/png" | "image/jpeg" | "image/webp") {
        return Err(AppError::validation(
            "The logo must be a PNG, JPEG or WebP image. SVG is not accepted.",
        ));
    }
    if encoded.len() > LOGO_MAX_BYTES.div_ceil(3) * 4 {
        return Err(AppError::validation("The logo must be 256 KB or smaller."));
    }
    let bytes = STANDARD
        .decode(encoded.trim())
        .map_err(|_| AppError::validation("The logo could not be read. Choose the file again."))?;
    if bytes.is_empty() || bytes.len() > LOGO_MAX_BYTES {
        return Err(AppError::validation(
            "Choose a logo that is not empty and is 256 KB or smaller.",
        ));
    }
    let mime = sniff_logo_mime(&bytes)
        .ok_or_else(|| AppError::validation("The logo must be a PNG, JPEG or WebP image."))?;
    if mime != declared_mime {
        return Err(AppError::validation(
            "The logo file does not match its type. Choose a different file.",
        ));
    }
    let dimensions = logo_dimensions(mime, &bytes);
    Ok(DecodedLogo {
        sha256: hex::encode(Sha256::digest(&bytes)),
        mime,
        width: dimensions.map(|(w, _)| w),
        height: dimensions.map(|(_, h)| h),
        bytes,
    })
}

/// Stores (or reuses, by content hash) an immutable asset and points the
/// current logo at it. Earlier assets stay for documents that froze them.
pub async fn upload_logo(
    pool: &PgPool,
    actor_id: &str,
    upload: LogoUpload,
) -> Result<ShopSettings, AppError> {
    let logo = decode_logo(&upload.logo_base64, &upload.logo_mime)?;
    let mut tx = pool.begin().await?;
    lock_actor(&mut tx, actor_id).await?;
    let current = lock_version(&mut tx, upload.expected_version).await?;
    let inserted: Option<String> = sqlx::query_scalar(
        "INSERT INTO business_logo_assets (id, mime, bytes, sha256, width, height, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (sha256) DO NOTHING RETURNING id",
    )
    .bind(new_id())
    .bind(logo.mime)
    .bind(&logo.bytes)
    .bind(&logo.sha256)
    .bind(logo.width)
    .bind(logo.height)
    .bind(actor_id)
    .fetch_optional(&mut *tx)
    .await?;
    let reused = inserted.is_none();
    let asset_id = match inserted {
        Some(id) => id,
        None => {
            sqlx::query_scalar("SELECT id FROM business_logo_assets WHERE sha256=$1")
                .bind(&logo.sha256)
                .fetch_one(&mut *tx)
                .await?
        }
    };
    sqlx::query(
        "UPDATE shop_settings SET current_logo_asset_id=$1,
            configuration_version = configuration_version + 1,
            updated_at = clock_timestamp(), updated_by_user_id = $2 WHERE id = 1",
    )
    .bind(&asset_id)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        actor_id,
        "settings.logo.upload",
        serde_json::json!({
            "asset_id": asset_id,
            "sha256": logo.sha256,
            "mime": logo.mime,
            "byte_size": logo.bytes.len(),
            "reused_asset": reused,
            "prior_asset_id": current.logo.as_ref().map(|logo| logo.asset_id.clone()),
            "prior_version": current.configuration_version,
            "configuration_version": current.configuration_version + 1,
        }),
    )
    .await?;
    let result = get_settings_tx(&mut tx, false).await?;
    tx.commit().await?;
    Ok(result)
}

/// Clears the current pointer only; assets are never deleted.
pub async fn remove_logo(
    pool: &PgPool,
    actor_id: &str,
    request: LogoRemove,
) -> Result<ShopSettings, AppError> {
    let mut tx = pool.begin().await?;
    lock_actor(&mut tx, actor_id).await?;
    let current = lock_version(&mut tx, request.expected_version).await?;
    let Some(prior) = current.logo.as_ref() else {
        return Err(AppError::not_found("No shop logo has been added."));
    };
    sqlx::query(
        "UPDATE shop_settings SET current_logo_asset_id=NULL,
            configuration_version = configuration_version + 1,
            updated_at = clock_timestamp(), updated_by_user_id = $1 WHERE id = 1",
    )
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        actor_id,
        "settings.logo.remove",
        serde_json::json!({
            "prior_asset_id": prior.asset_id,
            "prior_version": current.configuration_version,
            "configuration_version": current.configuration_version + 1,
        }),
    )
    .await?;
    let result = get_settings_tx(&mut tx, false).await?;
    tx.commit().await?;
    Ok(result)
}

#[derive(Debug, Clone)]
pub struct LogoBytes {
    pub asset_id: String,
    pub bytes: Vec<u8>,
    pub mime: String,
    pub sha256: String,
}

fn map_logo(row: sqlx::postgres::PgRow) -> Result<LogoBytes, AppError> {
    let logo = LogoBytes {
        asset_id: row.try_get("id")?,
        bytes: row.try_get("bytes")?,
        mime: row.try_get("mime")?,
        sha256: row.try_get("sha256")?,
    };
    // Defence in depth: stored bytes must still match their recorded hash/type.
    if hex::encode(Sha256::digest(&logo.bytes)) != logo.sha256
        || sniff_logo_mime(&logo.bytes) != Some(logo.mime.as_str())
    {
        tracing::error!(asset_id = %logo.asset_id, "business logo integrity mismatch");
        return Err(AppError::internal());
    }
    Ok(logo)
}

pub async fn current_logo(pool: &PgPool) -> Result<LogoBytes, AppError> {
    find_current_logo(pool)
        .await?
        .ok_or_else(|| AppError::not_found("No shop logo has been added."))
}

/// The shop's current logo, or `None` when it has none.
pub async fn find_current_logo(pool: &PgPool) -> Result<Option<LogoBytes>, AppError> {
    let row = sqlx::query(
        "SELECT la.id, la.bytes, la.mime, la.sha256
         FROM shop_settings s JOIN business_logo_assets la ON la.id = s.current_logo_asset_id
         WHERE s.id = 1",
    )
    .fetch_optional(pool)
    .await?;
    row.map(map_logo).transpose()
}

/// Frozen asset by id (and, when given, the exact frozen hash).
pub async fn logo_asset(
    pool: &PgPool,
    asset_id: &str,
    expected_sha256: Option<&str>,
) -> Result<LogoBytes, AppError> {
    let row = sqlx::query(
        "SELECT id, bytes, mime, sha256 FROM business_logo_assets
         WHERE id = $1 AND ($2::text IS NULL OR sha256 = $2)",
    )
    .bind(asset_id)
    .bind(expected_sha256)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Logo not found."))?;
    map_logo(row)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        bytes.extend_from_slice(&width.to_be_bytes());
        bytes.extend_from_slice(&height.to_be_bytes());
        bytes.extend_from_slice(&[8, 6, 0, 0, 0]);
        bytes
    }

    #[test]
    fn prefixes_normalize_and_reject_unsafe_shapes() {
        assert_eq!(
            normalize_number_prefix("p", Some(" inv-2026 ")).unwrap(),
            Some("INV-2026".into())
        );
        assert_eq!(normalize_number_prefix("p", Some("  ")).unwrap(), None);
        assert_eq!(normalize_number_prefix("p", None).unwrap(), None);
        assert_eq!(
            normalize_number_prefix("p", Some("ABCDEFGHIJKL")).unwrap(),
            Some("ABCDEFGHIJKL".into())
        );
        for bad in [
            "-INV",
            "INV-",
            "IN--V",
            "ABCDEFGHIJKLM",
            "INV 1",
            "INV_1",
            "فاتورة",
            "INV/1",
        ] {
            assert!(normalize_number_prefix("p", Some(bad)).is_err(), "{bad}");
        }
    }

    #[test]
    fn document_text_trims_clears_and_bounds() {
        assert_eq!(
            normalize_document_text("t", Some("  Bank: QNB\nIBAN QA00  "), 50).unwrap(),
            Some("Bank: QNB\nIBAN QA00".into())
        );
        assert_eq!(
            normalize_document_text("t", Some(" \n "), 50).unwrap(),
            None
        );
        assert!(normalize_document_text("t", Some("a\u{0007}b"), 50).is_err());
        assert!(normalize_document_text("t", Some(&"ع".repeat(501)), 500).is_err());
        assert!(normalize_document_text("t", Some(&"ع".repeat(500)), 500).is_ok());
    }

    #[test]
    fn patch_distinguishes_null_from_omitted_and_rejects_unknown_fields() {
        let patch: DocumentSettingsPatch = serde_json::from_value(serde_json::json!({
            "expected_version": 3, "payment_details_text": null, "quote_validity_days": 30
        }))
        .unwrap();
        assert_eq!(patch.payment_details_text, Some(None));
        assert_eq!(patch.quote_validity_days, Some(Some(30)));
        assert_eq!(patch.receipt_footer_text, None);
        assert!(
            serde_json::from_value::<DocumentSettingsPatch>(serde_json::json!({
                "expected_version": 3, "shop_name": "x"
            }))
            .is_err()
        );
    }

    #[test]
    fn logo_decode_sniffs_raster_types_and_rejects_svg_and_mismatch() {
        let bytes = png(320, 96);
        let decoded = decode_logo(&STANDARD.encode(&bytes), "image/png").unwrap();
        assert_eq!(decoded.mime, "image/png");
        assert_eq!((decoded.width, decoded.height), (Some(320), Some(96)));
        assert_eq!(decoded.sha256, hex::encode(Sha256::digest(&bytes)));
        assert!(decode_logo(&STANDARD.encode(&bytes), "image/jpeg").is_err());
        let svg = br#"<svg xmlns="http://www.w3.org/2000/svg"/>"#;
        assert!(decode_logo(&STANDARD.encode(svg), "image/svg+xml").is_err());
        assert!(decode_logo(&STANDARD.encode(svg), "image/png").is_err());
        assert!(decode_logo("not base64!", "image/png").is_err());
        assert!(decode_logo("", "image/png").is_err());
        let mut large = png(1, 1);
        large.resize(LOGO_MAX_BYTES + 1, 0);
        assert!(decode_logo(&STANDARD.encode(&large), "image/png").is_err());
        let mut limit = png(1, 1);
        limit.resize(LOGO_MAX_BYTES, 0);
        assert!(decode_logo(&STANDARD.encode(&limit), "image/png").is_ok());
    }

    #[test]
    fn logo_dimensions_read_jpeg_and_webp_headers() {
        // SOI, APP0 (len 4), SOF0 with height 50, width 200.
        let jpeg = [
            0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00,
            0x32, 0x00, 0xc8, 0x03,
        ];
        assert_eq!(sniff_logo_mime(&jpeg), Some("image/jpeg"));
        assert_eq!(logo_dimensions("image/jpeg", &jpeg), Some((200, 50)));
        let mut webp = b"RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0".to_vec();
        webp.extend_from_slice(&[0x3f, 0x01, 0x00, 0x63, 0x00, 0x00]);
        assert_eq!(sniff_logo_mime(&webp), Some("image/webp"));
        assert_eq!(logo_dimensions("image/webp", &webp), Some((320, 100)));
        assert_eq!(logo_dimensions("image/png", b"\x89PNG\r\n\x1a\n"), None);
    }
}

use base64::{Engine, engine::general_purpose::STANDARD};
use quick_xml::{
    XmlVersion,
    events::{BytesStart, Event},
    reader::Reader,
    writer::Writer,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

const LOGO_MAX_BYTES: usize = 512 * 1024;
const IMAGE_MAX_BYTES: usize = 1024 * 1024;
const SMALL_IMAGE_MAX_BYTES: usize = 64 * 1024;

#[derive(Debug, Serialize)]
pub struct Brand {
    pub id: String,
    pub name: String,
    pub has_logo: bool,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct BrandCreate {
    pub name: String,
    pub logo_base64: Option<String>,
    pub logo_mime: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct BrandPatch {
    pub name: Option<String>,
    pub is_active: Option<bool>,
    // Omitted preserves logo; null clears both bytes and MIME.
    #[serde(default, deserialize_with = "nullable_field")]
    pub logo_base64: Option<Option<String>>,
    pub logo_mime: Option<String>,
}

fn nullable_field<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer).map(Some)
}

#[derive(Debug, Serialize)]
pub struct ProductImage {
    pub id: String,
    pub variant_id: String,
    pub mime: String,
    pub position: i32,
    pub is_primary: bool,
    pub is_active: bool,
}

/// The small copy of a photo that cards and lists show (0133), made by the
/// browser that adds the photo.
#[derive(Debug, Deserialize)]
pub struct SmallImage {
    pub bytes_base64: String,
    pub mime: String,
}

fn decode_small(small: Option<&SmallImage>) -> Result<Option<Vec<u8>>, AppError> {
    small
        .map(|small| decode_raster_image(&small.bytes_base64, &small.mime, SMALL_IMAGE_MAX_BYTES))
        .transpose()
}

#[derive(Debug, Deserialize)]
pub struct ImageCreate {
    pub bytes_base64: String,
    pub mime: String,
    #[serde(default)]
    pub small: Option<SmallImage>,
    #[serde(default)]
    pub position: i32,
    #[serde(default)]
    pub is_primary: bool,
}

#[derive(Debug, Deserialize)]
pub struct ImagePatch {
    pub position: Option<i32>,
    pub is_primary: Option<bool>,
    pub is_active: Option<bool>,
    pub bytes_base64: Option<String>,
    pub mime: Option<String>,
    /// New bytes without a small copy leave the photo without one.
    #[serde(default)]
    pub small: Option<SmallImage>,
}

pub struct BinaryImage {
    pub bytes: Vec<u8>,
    pub mime: String,
    pub etag: String,
}

/// A stored brand logo or item image for a conditional GET. The ETag is the
/// quoted lowercase hex SHA-256 of the bytes, computed in SQL
/// (`image_etag_sql!`); `bytes` is `None` when it equals the caller's
/// `If-None-Match`, so a `304` never carries the image out of the database.
pub struct ConditionalImage {
    pub bytes: Option<Vec<u8>>,
    pub mime: String,
    pub etag: String,
}

/// SQL for an image's ETag over a `bytea` column named `$col`:
/// `"` + `encode(sha256(..), 'hex')` + `"`, byte-identical to the
/// `format!("\"{}\"", hex::encode(Sha256::digest(bytes)))` the server used
/// before, so browser caches stay valid. NULL bytes give a NULL ETag.
macro_rules! image_etag_sql {
    ($col:literal) => {
        concat!("'\"' || encode(sha256(", $col, "), 'hex') || '\"'")
    };
}

fn validate_name(name: &str) -> Result<&str, AppError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 200 {
        return Err(AppError::validation(
            "The brand name must be 1 to 200 characters.",
        ));
    }
    Ok(name)
}

fn sanitized_svg(bytes: &[u8]) -> Result<Vec<u8>, AppError> {
    let source = std::str::from_utf8(bytes)
        .map_err(|_| AppError::validation("This SVG file could not be read."))?;
    let mut reader = Reader::from_str(source);
    let mut writer = Writer::new(Vec::new());
    let mut skipped_depth = 0usize;
    let mut depth = 0usize;
    let mut root_seen = false;
    let mut doctype_seen = false;
    loop {
        let event = reader
            .read_event()
            .map_err(|_| AppError::validation("This SVG file is not valid."))?;
        let is_empty = matches!(&event, Event::Empty(_));
        match event {
            Event::Start(start) | Event::Empty(start) => {
                let local = start.local_name().as_ref().to_ascii_lowercase();
                if skipped_depth > 0
                    || matches!(
                        local.as_str(),
                        "script"
                            | "style"
                            | "foreignobject"
                            | "animate"
                            | "set"
                            | "animatetransform"
                            | "animatemotion"
                            | "discard"
                            | "mpath"
                    )
                {
                    if !is_empty {
                        skipped_depth += 1;
                    }
                    continue;
                }
                if depth == 0 {
                    if root_seen || local != "svg" {
                        return Err(AppError::validation("This SVG file is not valid."));
                    }
                    root_seen = true;
                }
                let name = start.name();
                let mut clean = BytesStart::new(name.as_ref());
                for attribute in start.attributes() {
                    let attribute = attribute
                        .map_err(|_| AppError::validation("This SVG file is not valid."))?;
                    let key = attribute.key.as_ref();
                    let local_key = attribute.key.local_name().as_ref().to_ascii_lowercase();
                    if local_key.starts_with("on") || local_key == "style" {
                        continue;
                    }
                    let value = attribute
                        .normalized_value(XmlVersion::Implicit1_0)
                        .map_err(|_| AppError::validation("This SVG file is not valid."))?;
                    let normalized_url: String = value
                        .chars()
                        .filter(|char| !char.is_ascii_control() && !char.is_whitespace())
                        .collect();
                    if normalized_url
                        .to_ascii_lowercase()
                        .starts_with("javascript:")
                    {
                        continue;
                    }
                    clean.push_attribute((key, value.as_ref()));
                }
                writer
                    .write_event(if is_empty {
                        Event::Empty(clean)
                    } else {
                        Event::Start(clean)
                    })
                    .map_err(|_| AppError::validation("This SVG file is not valid."))?;
                if !is_empty {
                    depth += 1;
                }
            }
            Event::End(end) => {
                if skipped_depth > 0 {
                    skipped_depth -= 1;
                    continue;
                }
                if depth == 0 {
                    return Err(AppError::validation("This SVG file is not valid."));
                }
                depth -= 1;
                writer
                    .write_event(Event::End(end))
                    .map_err(|_| AppError::validation("This SVG file is not valid."))?;
            }
            // External DTDs are never emitted or resolved. Internal subsets (including
            // entity declarations) are rejected rather than interpreted.
            Event::DocType(doctype) => {
                if root_seen
                    || doctype_seen
                    || doctype.as_ref().contains('[')
                    || doctype.as_ref().contains(']')
                    || doctype
                        .as_ref()
                        .as_bytes()
                        .windows(8)
                        .any(|part| part.eq_ignore_ascii_case(b"<!ENTITY"))
                {
                    return Err(AppError::validation(
                        "This SVG file contains content that is not allowed.",
                    ));
                }
                doctype_seen = true;
            }
            Event::GeneralRef(_) if skipped_depth > 0 => {}
            Event::GeneralRef(reference)
                if depth > 0
                    && matches!(reference.as_ref(), "amp" | "lt" | "gt" | "quot" | "apos") =>
            {
                writer
                    .write_event(Event::GeneralRef(reference))
                    .map_err(|_| AppError::validation("This SVG file is not valid."))?;
            }
            Event::GeneralRef(_) => {
                return Err(AppError::validation(
                    "This SVG file contains content that is not allowed.",
                ));
            }
            Event::Eof => break,
            Event::Text(_) | Event::CData(_) if skipped_depth > 0 => {}
            Event::Text(text) if depth > 0 && skipped_depth == 0 => {
                writer
                    .write_event(Event::Text(text))
                    .map_err(|_| AppError::validation("This SVG file is not valid."))?;
            }
            Event::CData(text) if depth > 0 && skipped_depth == 0 => {
                writer
                    .write_event(Event::CData(text))
                    .map_err(|_| AppError::validation("This SVG file is not valid."))?;
            }
            Event::Text(text) if !text.as_ref().trim().is_empty() => {
                return Err(AppError::validation("This SVG file is not valid."));
            }
            _ => {}
        }
    }
    if !root_seen || depth != 0 || skipped_depth != 0 {
        return Err(AppError::validation("This SVG file is not valid."));
    }
    let clean = writer.into_inner();
    if clean.len() > LOGO_MAX_BYTES {
        return Err(AppError::validation("The image is too large."));
    }
    Ok(clean)
}

fn decode_image(encoded: &str, mime: &str, logo: bool) -> Result<Vec<u8>, AppError> {
    if logo && mime == "image/svg+xml" {
        let bytes = decode_base64_within(encoded, LOGO_MAX_BYTES)?;
        return sanitized_svg(&bytes);
    }
    decode_raster_image(
        encoded,
        mime,
        if logo {
            LOGO_MAX_BYTES
        } else {
            IMAGE_MAX_BYTES
        },
    )
}

fn decode_base64_within(encoded: &str, max: usize) -> Result<Vec<u8>, AppError> {
    if encoded.len() > (max.div_ceil(3) * 4) {
        return Err(AppError::validation("The image is too large."));
    }
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| AppError::validation("The image could not be read. Choose the file again."))?;
    if bytes.is_empty() || bytes.len() > max {
        return Err(AppError::validation(
            "Choose an image that is not empty and not too large.",
        ));
    }
    Ok(bytes)
}

/// A base64 PNG, WebP or JPEG of at most `max` bytes whose content matches
/// its stated type (shared with party profile pictures).
pub(crate) fn decode_raster_image(
    encoded: &str,
    mime: &str,
    max: usize,
) -> Result<Vec<u8>, AppError> {
    if !matches!(mime, "image/png" | "image/webp" | "image/jpeg") {
        return Err(AppError::validation("This image type is not supported."));
    }
    let bytes = decode_base64_within(encoded, max)?;
    let valid = match mime {
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/webp" => bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP",
        "image/jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
        _ => false,
    };
    if !valid {
        return Err(AppError::validation(
            "The image file does not match its type. Choose a different file.",
        ));
    }
    Ok(bytes)
}

pub(crate) async fn audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    kind: &str,
    id: &str,
) -> Result<(), AppError> {
    sqlx::query("INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload) VALUES ($1,$2,$3,$4,$5,$6)")
        .bind(new_id()).bind(actor_id).bind(action).bind(kind).bind(id).bind(json!({}))
        .execute(&mut **tx).await?;
    Ok(())
}

fn map_brand(row: sqlx::postgres::PgRow) -> Result<Brand, AppError> {
    Ok(Brand {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        has_logo: row.try_get("has_logo")?,
        is_active: row.try_get("is_active")?,
    })
}

pub async fn list_brands(pool: &PgPool) -> Result<Vec<Brand>, AppError> {
    sqlx::query(
        "SELECT id, name, logo IS NOT NULL AS has_logo, is_active FROM brands ORDER BY lower(name)",
    )
    .fetch_all(pool)
    .await?
    .into_iter()
    .map(map_brand)
    .collect()
}

pub async fn get_brand(pool: &PgPool, id: &str) -> Result<Brand, AppError> {
    let row = sqlx::query(
        "SELECT id, name, logo IS NOT NULL AS has_logo, is_active FROM brands WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Brand not found."))?;
    map_brand(row)
}

pub async fn create_brand(
    pool: &PgPool,
    actor_id: &str,
    write: BrandCreate,
) -> Result<Brand, AppError> {
    let name = validate_name(&write.name)?;
    let logo = match (write.logo_base64.as_deref(), write.logo_mime.as_deref()) {
        (None, None) => None,
        (Some(bytes), Some(mime)) => Some(decode_image(bytes, mime, true)?),
        _ => {
            return Err(AppError::validation(
                "The logo could not be read. Choose the file again.",
            ));
        }
    };
    let id = new_id();
    let mut tx = pool.begin().await?;
    sqlx::query("INSERT INTO brands (id, name, logo, logo_mime, created_by_user_id) VALUES ($1,$2,$3,$4,$5)")
        .bind(&id).bind(name).bind(logo).bind(write.logo_mime).bind(actor_id)
        .execute(&mut *tx).await?;
    audit(&mut tx, actor_id, "brand.create", "brand", &id).await?;
    tx.commit().await?;
    get_brand(pool, &id).await
}

pub async fn update_brand(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: BrandPatch,
) -> Result<Brand, AppError> {
    let name = write.name.as_deref().map(validate_name).transpose()?;
    if write.logo_base64.is_none() && write.logo_mime.is_some() {
        return Err(AppError::validation(
            "The logo could not be read. Choose the file again.",
        ));
    }
    let logo = match write.logo_base64.as_ref() {
        Some(Some(bytes)) => Some(Some(decode_image(
            bytes,
            write.logo_mime.as_deref().ok_or_else(|| {
                AppError::validation("The logo could not be read. Choose the file again.")
            })?,
            true,
        )?)),
        Some(None) if write.logo_mime.is_none() => Some(None),
        Some(None) => {
            return Err(AppError::validation(
                "The logo could not be removed. Reload and try again.",
            ));
        }
        None => None,
    };
    let mut tx = pool.begin().await?;
    let result = sqlx::query(
        "UPDATE brands SET name = COALESCE($2, name), is_active = COALESCE($3, is_active),
        logo = CASE WHEN $4 THEN $5 ELSE logo END,
        logo_mime = CASE WHEN $4 THEN $6 ELSE logo_mime END, updated_at = now() WHERE id = $1",
    )
    .bind(id)
    .bind(name)
    .bind(write.is_active)
    .bind(logo.is_some())
    .bind(logo.flatten())
    .bind(write.logo_mime)
    .execute(&mut *tx)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Brand not found."));
    }
    audit(&mut tx, actor_id, "brand.update", "brand", id).await?;
    tx.commit().await?;
    get_brand(pool, id).await
}

/// The brand's logo, with its bytes only when `if_none_match` differs from
/// the stored logo's ETag.
pub async fn brand_logo_if_changed(
    pool: &PgPool,
    id: &str,
    if_none_match: Option<&str>,
) -> Result<ConditionalImage, AppError> {
    let row = sqlx::query(concat!(
        "SELECT logo_mime, etag, CASE WHEN etag = $2 THEN NULL ELSE logo END AS logo
         FROM (SELECT logo, logo_mime, ",
        image_etag_sql!("logo"),
        " AS etag FROM brands WHERE id = $1) brand"
    ))
    .bind(id)
    .bind(if_none_match)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Brand not found."))?;
    let etag: Option<String> = row.try_get("etag")?;
    let mime: Option<String> = row.try_get("logo_mime")?;
    Ok(ConditionalImage {
        etag: etag.ok_or_else(|| AppError::not_found("Brand logo not found."))?,
        mime: mime.ok_or_else(AppError::internal)?,
        bytes: row.try_get("logo")?,
    })
}

/// The brand's logo with its bytes (tests read stored logos through this).
#[cfg(test)]
pub async fn brand_logo(pool: &PgPool, id: &str) -> Result<BinaryImage, AppError> {
    let image = brand_logo_if_changed(pool, id, None).await?;
    Ok(BinaryImage {
        bytes: image.bytes.ok_or_else(AppError::internal)?,
        mime: image.mime,
        etag: image.etag,
    })
}

fn map_image(row: sqlx::postgres::PgRow) -> Result<ProductImage, AppError> {
    Ok(ProductImage {
        id: row.try_get("id")?,
        variant_id: row.try_get("variant_id")?,
        mime: row.try_get("mime")?,
        position: row.try_get("position")?,
        is_primary: row.try_get("is_primary")?,
        is_active: row.try_get("is_active")?,
    })
}

pub async fn list_images(pool: &PgPool, variant_id: &str) -> Result<Vec<ProductImage>, AppError> {
    if !sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM variants WHERE id = $1)")
        .bind(variant_id)
        .fetch_one(pool)
        .await?
    {
        return Err(AppError::not_found("Item not found."));
    }
    sqlx::query("SELECT id, variant_id, mime, position, is_primary, is_active FROM product_images WHERE variant_id = $1 ORDER BY position, id")
        .bind(variant_id).fetch_all(pool).await?.into_iter().map(map_image).collect()
}

async fn lock_variant(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
) -> Result<(), AppError> {
    if sqlx::query("SELECT id FROM variants WHERE id = $1 FOR UPDATE")
        .bind(variant_id)
        .fetch_optional(&mut **tx)
        .await?
        .is_none()
    {
        return Err(AppError::not_found("Item not found."));
    }
    Ok(())
}

// Caller holds variant row lock. Keep exactly one active primary when any active image exists.
async fn ensure_primary(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
) -> Result<(), AppError> {
    sqlx::query("UPDATE product_images SET is_primary = TRUE, updated_at = now() WHERE id = (
        SELECT id FROM product_images WHERE variant_id = $1 AND is_active
        AND NOT EXISTS (SELECT 1 FROM product_images WHERE variant_id = $1 AND is_active AND is_primary)
        ORDER BY position, id LIMIT 1)")
        .bind(variant_id).execute(&mut **tx).await?;
    Ok(())
}

pub async fn create_image(
    pool: &PgPool,
    actor_id: &str,
    variant_id: &str,
    write: ImageCreate,
) -> Result<ProductImage, AppError> {
    if write.position < 0 {
        return Err(AppError::validation(
            "The image position cannot be below zero.",
        ));
    }
    let bytes = decode_image(&write.bytes_base64, &write.mime, false)?;
    let small = decode_small(write.small.as_ref())?;
    let id = new_id();
    let mut tx = pool.begin().await?;
    lock_variant(&mut tx, variant_id).await?;
    if write.is_primary {
        sqlx::query("UPDATE product_images SET is_primary = FALSE, updated_at = now() WHERE variant_id = $1 AND is_primary")
            .bind(variant_id).execute(&mut *tx).await?;
    }
    sqlx::query("INSERT INTO product_images (id, variant_id, bytes, mime, position, is_primary, created_by_user_id, small_bytes, small_mime) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)")
        .bind(&id).bind(variant_id).bind(bytes).bind(&write.mime).bind(write.position)
        .bind(write.is_primary).bind(actor_id).bind(small)
        .bind(write.small.as_ref().map(|small| &small.mime)).execute(&mut *tx).await?;
    ensure_primary(&mut tx, variant_id).await?;
    audit(
        &mut tx,
        actor_id,
        "product_image.create",
        "product_image",
        &id,
    )
    .await?;
    tx.commit().await?;
    get_image(pool, variant_id, &id).await
}

pub async fn get_image(
    pool: &PgPool,
    variant_id: &str,
    id: &str,
) -> Result<ProductImage, AppError> {
    let row = sqlx::query("SELECT id, variant_id, mime, position, is_primary, is_active FROM product_images WHERE variant_id = $1 AND id = $2")
        .bind(variant_id).bind(id).fetch_optional(pool).await?
        .ok_or_else(|| AppError::not_found("Product image not found."))?;
    map_image(row)
}

/// An active item image, with its bytes only when `if_none_match` differs
/// from the stored image's ETag. `small` asks for the small copy; a photo
/// without one answers whole.
pub async fn image_bytes_if_changed(
    pool: &PgPool,
    variant_id: &str,
    id: &str,
    small: bool,
    if_none_match: Option<&str>,
) -> Result<ConditionalImage, AppError> {
    let row = sqlx::query(concat!(
        "SELECT mime, etag, CASE WHEN etag = $3 THEN NULL ELSE bytes END AS bytes
         FROM (SELECT bytes, mime, ",
        image_etag_sql!("bytes"),
        " AS etag FROM (
             SELECT CASE WHEN $4 AND small_bytes IS NOT NULL THEN small_bytes ELSE bytes END AS bytes,
                    CASE WHEN $4 AND small_bytes IS NOT NULL THEN small_mime ELSE mime END AS mime
             FROM product_images WHERE variant_id = $1 AND id = $2 AND is_active) chosen) image"
    ))
    .bind(variant_id)
    .bind(id)
    .bind(if_none_match)
    .bind(small)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Product image not found."))?;
    Ok(ConditionalImage {
        bytes: row.try_get("bytes")?,
        mime: row.try_get("mime")?,
        etag: row.try_get("etag")?,
    })
}

/// An active item image with its bytes (tests read stored images through this).
#[cfg(test)]
pub async fn image_bytes(
    pool: &PgPool,
    variant_id: &str,
    id: &str,
) -> Result<BinaryImage, AppError> {
    let image = image_bytes_if_changed(pool, variant_id, id, false, None).await?;
    Ok(BinaryImage {
        bytes: image.bytes.ok_or_else(AppError::internal)?,
        mime: image.mime,
        etag: image.etag,
    })
}

pub async fn update_image(
    pool: &PgPool,
    actor_id: &str,
    variant_id: &str,
    id: &str,
    write: ImagePatch,
) -> Result<ProductImage, AppError> {
    if write.position.is_some_and(|value| value < 0) {
        return Err(AppError::validation(
            "The image position cannot be below zero.",
        ));
    }
    if write.bytes_base64.is_some() != write.mime.is_some() {
        return Err(AppError::validation(
            "The image could not be read. Choose the file again.",
        ));
    }
    let bytes = write
        .bytes_base64
        .as_deref()
        .map(|encoded| decode_image(encoded, write.mime.as_deref().unwrap_or_default(), false))
        .transpose()?;
    let small = decode_small(write.small.as_ref())?;
    if small.is_some() && bytes.is_none() {
        return Err(AppError::validation(
            "The image could not be read. Choose the file again.",
        ));
    }
    if write.is_primary == Some(true) && write.is_active == Some(false) {
        return Err(AppError::validation(
            "An image that is turned off cannot be the main image.",
        ));
    }
    let mut tx = pool.begin().await?;
    lock_variant(&mut tx, variant_id).await?;
    let current =
        sqlx::query("SELECT is_active FROM product_images WHERE id = $1 AND variant_id = $2")
            .bind(id)
            .bind(variant_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Product image not found."))?;
    let active: bool = current.try_get("is_active")?;
    if write.is_primary == Some(true) && !write.is_active.unwrap_or(active) {
        return Err(AppError::validation(
            "An image that is turned off cannot be the main image.",
        ));
    }
    if write.is_primary == Some(true) {
        sqlx::query("UPDATE product_images SET is_primary = FALSE, updated_at = now() WHERE variant_id = $1 AND is_primary")
            .bind(variant_id).execute(&mut *tx).await?;
    }
    sqlx::query("UPDATE product_images SET position = COALESCE($3, position),
        is_active = COALESCE($4, is_active), is_primary = CASE WHEN COALESCE($4, is_active) = FALSE THEN FALSE ELSE COALESCE($5, is_primary) END,
        bytes = COALESCE($6, bytes), mime = COALESCE($7, mime),
        small_bytes = CASE WHEN $6 IS NULL THEN small_bytes ELSE $8 END,
        small_mime = CASE WHEN $6 IS NULL THEN small_mime ELSE $9 END, updated_at = now()
        WHERE variant_id = $1 AND id = $2")
        .bind(variant_id).bind(id).bind(write.position).bind(write.is_active).bind(write.is_primary)
        .bind(bytes).bind(write.mime).bind(small)
        .bind(write.small.as_ref().map(|small| &small.mime)).execute(&mut *tx).await?;
    ensure_primary(&mut tx, variant_id).await?;
    audit(
        &mut tx,
        actor_id,
        "product_image.update",
        "product_image",
        id,
    )
    .await?;
    tx.commit().await?;
    get_image(pool, variant_id, id).await
}

pub async fn delete_image(
    pool: &PgPool,
    actor_id: &str,
    variant_id: &str,
    id: &str,
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    lock_variant(&mut tx, variant_id).await?;
    let result = sqlx::query("DELETE FROM product_images WHERE variant_id = $1 AND id = $2")
        .bind(variant_id)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Product image not found."));
    }
    ensure_primary(&mut tx, variant_id).await?;
    audit(
        &mut tx,
        actor_id,
        "product_image.delete",
        "product_image",
        id,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logo_validates_size_svg_and_mime() {
        assert!(
            decode_image(
                &STANDARD.encode(vec![b'a'; LOGO_MAX_BYTES + 1]),
                "image/png",
                true
            )
            .is_err()
        );
        assert_eq!(
            decode_image(
                &STANDARD.encode(b"<svg><ScRiPt>alert(1)</ScRiPt></svg>"),
                "image/svg+xml",
                true
            )
            .unwrap(),
            b"<svg></svg>"
        );
        assert!(decode_image(&STANDARD.encode(b"<svg/>"), "image/svg+xml", true).is_ok());
        assert!(decode_image(&STANDARD.encode(b"<svg/>"), "image/svg+xml", false).is_err());
        assert!(
            decode_image(
                &STANDARD.encode(vec![b'a'; IMAGE_MAX_BYTES + 1]),
                "image/png",
                false
            )
            .is_err()
        );
    }

    #[test]
    fn svg_strips_active_markup_and_encoded_urls() {
        let svg = br#"<svg xmlns:x="urn:x" onload="alert(1)"><x:script>bad</x:script><style>bad</style><a x:href="java&#x73;cript:alert(1)" href="javascript:alert(2)" onclick="bad" title="safe"><text>ok</text></a></svg>"#;
        let clean =
            String::from_utf8(decode_image(&STANDARD.encode(svg), "image/svg+xml", true).unwrap())
                .unwrap();
        assert!(
            !clean.contains("onload")
                && !clean.contains("script")
                && !clean.contains("style")
                && !clean.contains("href")
                && !clean.contains("onclick")
        );
        assert!(clean.contains("<text>ok</text>"));
        assert!(
            decode_image(
                &STANDARD.encode(b"<!DOCTYPE svg [<!ENTITY x SYSTEM 'file:///etc/passwd'>]><svg/>"),
                "image/svg+xml",
                true
            )
            .is_err()
        );
    }

    #[test]
    fn honor_svg_external_dtd_is_stripped() {
        let source = include_bytes!("../../fixtures/honor.svg");
        let clean = sanitized_svg(source).unwrap();
        assert!(!clean.windows(9).any(|part| part == b"<!DOCTYPE"));
        assert!(clean.starts_with(b"<svg"));
        assert!(clean.windows(5).any(|part| part == b"<path"));
        for source in [
            b"<!DOCTYPE svg [<!ENTITY x 'bad'>]><svg/>".as_slice(),
            b"<!DOCTYPE svg [<!ENTITY x SYSTEM 'file:///etc/passwd'>]><svg>&x;</svg>".as_slice(),
            b"<svg><text>&unknown;</text></svg>".as_slice(),
        ] {
            assert!(sanitized_svg(source).is_err());
        }
    }

    #[test]
    fn svg_preserves_only_predefined_text_entities() {
        let clean = sanitized_svg(b"<svg><text>&amp;&lt;&gt;&quot;&apos;</text></svg>").unwrap();
        assert_eq!(clean, b"<svg><text>&amp;&lt;&gt;&quot;&apos;</text></svg>");
    }

    #[test]
    fn svg_drops_smil_animation_and_nested_paths() {
        let clean = sanitized_svg(br#"<svg><a href="safe"><animate attributeName="href" values="safe;javascript:alert(1)"/><animateTransform attributeName="transform"/><animateMotion><mpath href="javascript:alert(1)"/></animateMotion><set attributeName="href" to="javascript:alert(1)"/><discard/><text>safe</text></a></svg>"#).unwrap();
        assert_eq!(clean, br#"<svg><a href="safe"><text>safe</text></a></svg>"#);
    }

    #[test]
    fn raster_bytes_must_match_mime() {
        let png = b"\x89PNG\r\n\x1a\n";
        let webp = b"RIFF\x04\0\0\0WEBP";
        let jpeg = b"\xff\xd8\xff\xd9";
        for (bytes, mime) in [
            (png.as_slice(), "image/png"),
            (webp.as_slice(), "image/webp"),
            (jpeg.as_slice(), "image/jpeg"),
        ] {
            assert!(decode_image(&STANDARD.encode(bytes), mime, false).is_ok());
            assert!(decode_image(&STANDARD.encode(bytes), "image/svg+xml", false).is_err());
            assert!(decode_image(&STANDARD.encode(b"png-bytes"), mime, false).is_err());
        }
    }

    #[test]
    fn brand_and_image_payloads_deserialize_for_crud() {
        let create: BrandCreate = serde_json::from_value(
            json!({"name":" OnePlus ","logo_base64":"YQ==","logo_mime":"image/png"}),
        )
        .unwrap();
        assert_eq!(validate_name(&create.name).unwrap(), "OnePlus");
        let clear: BrandPatch =
            serde_json::from_value(json!({"logo_base64":null,"is_active":false})).unwrap();
        assert!(matches!(clear.logo_base64, Some(None)));
        let unchanged: BrandPatch = serde_json::from_value(json!({"name":"New"})).unwrap();
        assert!(unchanged.logo_base64.is_none());
        let create: ImageCreate = serde_json::from_value(
            json!({"bytes_base64":"YQ==","mime":"image/png","is_primary":true}),
        )
        .unwrap();
        assert!(create.is_primary);
        let patch: ImagePatch =
            serde_json::from_value(json!({"position":2,"is_primary":false})).unwrap();
        assert_eq!(patch.position, Some(2));
    }
}

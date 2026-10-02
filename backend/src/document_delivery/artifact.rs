use super::contract::{
    ArtifactSelection, ArtifactView, DeliveryError, DeliveryResult, Paper, RenderSnapshot,
    Template, checksum,
};
use super::render::verify_pdf;
use chrono::{DateTime, Utc};
use sqlx::{PgPool, Postgres, Row, Transaction};

pub fn storage_key(
    snapshot: &RenderSnapshot,
    selection: &ArtifactSelection,
    pdf_checksum: &str,
) -> DeliveryResult<String> {
    snapshot.validate()?;
    selection.validate()?;
    if !super::contract::valid_checksum(pdf_checksum) {
        return Err(DeliveryError::Integrity);
    }
    Ok(format!(
        "businesses/{}/documents/{}/snapshots/{}/{}/{}-v{}/{}/{}.pdf",
        snapshot.business_id,
        snapshot.document_id,
        snapshot.snapshot_version,
        snapshot.snapshot_checksum,
        selection.template.as_str(),
        selection.template_version,
        selection.paper.as_str(),
        pdf_checksum
    ))
}
fn view(row: &sqlx::postgres::PgRow) -> DeliveryResult<ArtifactView> {
    Ok(ArtifactView {
        id: row.try_get("id")?,
        document_id: row.try_get("document_id")?,
        snapshot_version: row.try_get("snapshot_version")?,
        snapshot_checksum: row.try_get("snapshot_checksum")?,
        selection: ArtifactSelection {
            template: match row.try_get::<&str, _>("template")? {
                "simple" => Template::Simple,
                "detailed" => Template::Detailed,
                _ => return Err(DeliveryError::Integrity),
            },
            template_version: row.try_get("template_version")?,
            paper: match row.try_get::<&str, _>("paper")? {
                "a4" => Paper::A4,
                "a5" => Paper::A5,
                "thermal" => Paper::Thermal,
                _ => return Err(DeliveryError::Integrity),
            },
        },
        pdf_checksum: row.try_get("pdf_checksum")?,
        byte_length: row.try_get("byte_length")?,
        created_at: row.try_get::<DateTime<Utc>, _>("created_at")?,
    })
}

pub async fn find(
    pool: &PgPool,
    snapshot: &RenderSnapshot,
    selection: &ArtifactSelection,
) -> DeliveryResult<Option<ArtifactView>> {
    let row = sqlx::query("SELECT id,document_id,snapshot_version,snapshot_checksum,input_checksum,template,template_version,paper,pdf_checksum,byte_length,created_at FROM document_artifacts WHERE business_id=$1 AND document_id=$2 AND snapshot_version=$3 AND snapshot_checksum=$4 AND template=$5 AND template_version=$6 AND paper=$7")
        .bind(&snapshot.business_id).bind(&snapshot.document_id).bind(snapshot.snapshot_version).bind(&snapshot.snapshot_checksum).bind(selection.template.as_str()).bind(selection.template_version).bind(selection.paper.as_str()).fetch_optional(pool).await?;
    row.map(|r| {
        if r.try_get::<String, _>("input_checksum")? != super::contract::request_hash(snapshot)? {
            return Err(DeliveryError::Integrity);
        }
        view(&r)
    })
    .transpose()
}

/// First committed bytes win. Input hash mismatch is an integrity conflict,
/// never an overwrite; repeated rendering can safely return the first PDF.
pub async fn store(
    tx: &mut Transaction<'_, Postgres>,
    snapshot: &RenderSnapshot,
    selection: &ArtifactSelection,
    bytes: &[u8],
) -> DeliveryResult<ArtifactView> {
    verify_pdf(bytes)?;
    let hash = checksum(bytes);
    let key = storage_key(snapshot, selection, &hash)?;
    let input_checksum = super::contract::request_hash(snapshot)?;
    sqlx::query("INSERT INTO document_artifacts (id,business_id,document_id,snapshot_version,snapshot_checksum,input_checksum,template,template_version,paper,pdf_checksum,storage_key,pdf_bytes,byte_length) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (business_id,document_id,snapshot_version,snapshot_checksum,template,template_version,paper) DO NOTHING")
        .bind(uuid::Uuid::new_v4().simple().to_string()).bind(&snapshot.business_id).bind(&snapshot.document_id).bind(snapshot.snapshot_version).bind(&snapshot.snapshot_checksum).bind(&input_checksum).bind(selection.template.as_str()).bind(selection.template_version).bind(selection.paper.as_str()).bind(hash).bind(key).bind(bytes).bind(bytes.len() as i64).execute(&mut **tx).await?;
    let row = sqlx::query("SELECT id,document_id,snapshot_version,snapshot_checksum,input_checksum,template,template_version,paper,pdf_checksum,byte_length,created_at FROM document_artifacts WHERE business_id=$1 AND document_id=$2 AND snapshot_version=$3 AND snapshot_checksum=$4 AND template=$5 AND template_version=$6 AND paper=$7")
        .bind(&snapshot.business_id).bind(&snapshot.document_id).bind(snapshot.snapshot_version).bind(&snapshot.snapshot_checksum).bind(selection.template.as_str()).bind(selection.template_version).bind(selection.paper.as_str()).fetch_one(&mut **tx).await?;
    if row.try_get::<String, _>("input_checksum")? != input_checksum {
        return Err(DeliveryError::Integrity);
    }
    view(&row)
}
/// Cheap status projection. Full bytes are checked on download/attachment;
/// the immutable complete artifact was already verified before its commit.
pub async fn metadata(
    pool: &PgPool,
    business_id: &str,
    document_id: &str,
    artifact_id: &str,
) -> DeliveryResult<ArtifactView> {
    let row=sqlx::query("SELECT id,document_id,snapshot_version,snapshot_checksum,template,template_version,paper,pdf_checksum,byte_length,created_at FROM document_artifacts WHERE business_id=$1 AND document_id=$2 AND id=$3")
        .bind(business_id).bind(document_id).bind(artifact_id).fetch_optional(pool).await?.ok_or(DeliveryError::NotFound)?;
    view(&row)
}
pub async fn download(
    pool: &PgPool,
    business_id: &str,
    document_id: &str,
    artifact_id: &str,
) -> DeliveryResult<(ArtifactView, Vec<u8>)> {
    let row = sqlx::query(
        "SELECT * FROM document_artifacts WHERE business_id=$1 AND document_id=$2 AND id=$3",
    )
    .bind(business_id)
    .bind(document_id)
    .bind(artifact_id)
    .fetch_optional(pool)
    .await?
    .ok_or(DeliveryError::NotFound)?;
    let metadata = view(&row)?;
    let bytes: Vec<u8> = row.try_get("pdf_bytes")?;
    verify_pdf(&bytes)?;
    if bytes.len() as i64 != metadata.byte_length || checksum(&bytes) != metadata.pdf_checksum {
        return Err(DeliveryError::Integrity);
    }
    Ok((metadata, bytes))
}

pub async fn replay_request(
    pool: &PgPool,
    access: &super::repository::DeliveryAccess,
    key: &str,
    hash: &str,
) -> DeliveryResult<Option<ArtifactView>> {
    let row=sqlx::query("SELECT r.request_hash,a.id,a.document_id,a.snapshot_version,a.snapshot_checksum,a.template,a.template_version,a.paper,a.pdf_checksum,a.byte_length,a.created_at FROM document_artifact_requests r JOIN document_artifacts a ON a.id=r.artifact_id AND a.business_id=r.business_id AND a.document_id=r.document_id WHERE r.business_id=$1 AND r.actor_id=$2 AND r.idempotency_key=$3").bind(&access.business_id).bind(&access.actor_id).bind(key).fetch_optional(pool).await?;
    row.map(|row| {
        if row.try_get::<String, _>("request_hash")? != hash {
            return Err(DeliveryError::IdempotencyMismatch);
        }
        view(&row)
    })
    .transpose()
}
pub async fn record_request(
    tx: &mut Transaction<'_, Postgres>,
    access: &super::repository::DeliveryAccess,
    key: &str,
    hash: &str,
    artifact: &ArtifactView,
) -> DeliveryResult<()> {
    sqlx::query("INSERT INTO document_artifact_requests (business_id,actor_id,idempotency_key,request_hash,document_id,artifact_id) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (business_id,actor_id,idempotency_key) DO NOTHING").bind(&access.business_id).bind(&access.actor_id).bind(key).bind(hash).bind(&artifact.document_id).bind(&artifact.id).execute(&mut **tx).await?;
    let row=sqlx::query("SELECT request_hash,artifact_id FROM document_artifact_requests WHERE business_id=$1 AND actor_id=$2 AND idempotency_key=$3").bind(&access.business_id).bind(&access.actor_id).bind(key).fetch_one(&mut **tx).await?;
    if row.try_get::<String, _>("request_hash")? != hash
        || row.try_get::<String, _>("artifact_id")? != artifact.id
    {
        return Err(DeliveryError::IdempotencyMismatch);
    }
    Ok(())
}

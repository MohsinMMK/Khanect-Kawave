//! Public invoice share links (round 2, R2-BB). Mirrors the quote grant
//! design: an OS-random 256-bit bearer secret is returned once inside a
//! fragment URL and only its SHA-256 is stored. Every public failure is a
//! uniform `404 invoice_link_unavailable`. Links never post, reserve or change
//! any financial fact; views and PDF downloads are counted for activity.

use base64::Engine;
use chrono::{DateTime, NaiveDate, Utc};
use rand::TryRng;
use rand::rngs::SysRng;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::domain::ledger::document_snapshot::{
    RenderDocument, load_render_document, render_document_sha256,
};
use crate::domain::ledger::{derive_payment_state, hash_payload, require_idempotency_key};
use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

pub const DEFAULT_LINK_DAYS: i64 = 30;
pub const MAX_LINK_DAYS: i64 = 90;

pub fn link_unavailable() -> AppError {
    AppError::new(
        axum::http::StatusCode::NOT_FOUND,
        "invoice_link_unavailable",
        "This invoice link is not available.",
    )
}

fn not_eligible(message: &str) -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "share_link_not_eligible",
        message.to_owned(),
    )
}

/// Raw secret: deliberately not Debug/Serialize/Clone.
pub struct NewInvoiceLinkSecret {
    raw_token: String,
    token_hash: String,
}

impl NewInvoiceLinkSecret {
    pub fn generate() -> Result<Self, AppError> {
        let mut bytes = [0_u8; 32];
        SysRng
            .try_fill_bytes(&mut bytes)
            .map_err(|_| AppError::internal())?;
        let raw_token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes);
        let token_hash = invoice_token_hash(&raw_token)?;
        Ok(Self {
            raw_token,
            token_hash,
        })
    }
    pub fn delivery_secret(&self) -> &str {
        &self.raw_token
    }
}

/// Canonical 43-character base64url secret → hex SHA-256. Noncanonical input
/// is rejected before any lookup.
pub fn invoice_token_hash(token: &str) -> Result<String, AppError> {
    if token.len() != 43 {
        return Err(link_unavailable());
    }
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(token)
        .map_err(|_| link_unavailable())?;
    if bytes.len() != 32 || base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&bytes) != token
    {
        return Err(link_unavailable());
    }
    Ok(hex::encode(Sha256::digest(token.as_bytes())))
}

/// Trusted startup origin + server business/document IDs + fragment secret.
pub fn public_invoice_url(
    configured_app_url: &str,
    business_id: &str,
    document_id: &str,
    secret: &str,
) -> Result<String, AppError> {
    let origin =
        crate::email::canonical_origin(configured_app_url).map_err(|_| AppError::unavailable())?;
    Ok(format!(
        "{}/i/{business_id}/{document_id}#token={secret}",
        origin.trim_end_matches('/')
    ))
}

/// Server-pinned business context (staff session or registered public lease).
pub struct InvoiceLinkScope<'a> {
    pub business_id: &'a str,
    pub pool: &'a PgPool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ShareLinkCreate {
    pub idempotency_key: String,
    #[serde(default)]
    pub expires_in_days: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShareLinkView {
    pub id: String,
    pub document_id: String,
    /// `active | expired | revoked` at the time of the response.
    pub state: &'static str,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub created_by_name: Option<String>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub revoked_by_name: Option<String>,
    pub first_viewed_at: Option<DateTime<Utc>>,
    pub last_viewed_at: Option<DateTime<Utc>>,
    pub view_count: i32,
    pub last_downloaded_at: Option<DateTime<Utc>>,
    pub download_count: i32,
}

#[derive(Serialize)]
pub struct ShareLinkCreated {
    #[serde(flatten)]
    pub link: ShareLinkView,
    /// The bearer URL, present only on the first successful response. An
    /// exact idempotent replay returns `null` because the secret is not stored;
    /// revoke and create a new link if the original response was lost.
    pub url: Option<String>,
    pub replayed: bool,
}

macro_rules! link_select {
    () => {
        concat!(
            "SELECT l.id, l.document_id, l.created_at, l.expires_at, l.revoked_at,
            l.first_viewed_at, l.last_viewed_at, l.view_count, l.last_downloaded_at,
            l.download_count, ",
            crate::staff_name_sql!("creator."),
            " AS created_by_name,
            ",
            crate::staff_name_sql!("revoker."),
            " AS revoked_by_name, clock_timestamp() AS observed_at
         FROM invoice_share_links l
         LEFT JOIN users creator ON creator.id = l.created_by_user_id
         LEFT JOIN users revoker ON revoker.id = l.revoked_by_user_id"
        )
    };
}

fn link_view(row: &sqlx::postgres::PgRow) -> Result<ShareLinkView, AppError> {
    let expires_at: DateTime<Utc> = row.try_get("expires_at")?;
    let revoked_at: Option<DateTime<Utc>> = row.try_get("revoked_at")?;
    let observed_at: DateTime<Utc> = row.try_get("observed_at")?;
    Ok(ShareLinkView {
        id: row.try_get("id")?,
        document_id: row.try_get("document_id")?,
        state: if revoked_at.is_some() {
            "revoked"
        } else if expires_at <= observed_at {
            "expired"
        } else {
            "active"
        },
        created_at: row.try_get("created_at")?,
        expires_at,
        created_by_name: row.try_get("created_by_name")?,
        revoked_at,
        revoked_by_name: row.try_get("revoked_by_name")?,
        first_viewed_at: row.try_get("first_viewed_at")?,
        last_viewed_at: row.try_get("last_viewed_at")?,
        view_count: row.try_get("view_count")?,
        last_downloaded_at: row.try_get("last_downloaded_at")?,
        download_count: row.try_get("download_count")?,
    })
}

async fn load_link_tx(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    link_id: &str,
) -> Result<Option<ShareLinkView>, AppError> {
    let row = sqlx::query(concat!(
        link_select!(),
        " WHERE l.document_id = $1 AND l.id = $2"
    ))
    .bind(document_id)
    .bind(link_id)
    .fetch_optional(&mut **tx)
    .await?;
    row.as_ref().map(link_view).transpose()
}

/// Posted, unreversed sale invoice under a share lock; otherwise a typed
/// refusal. Missing documents are 404, other types are not eligible.
pub(crate) async fn lock_shareable_sale_tx(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<(), AppError> {
    let row: Option<(String, String, bool)> = sqlx::query_as(
        "SELECT d.doc_type, d.status, EXISTS (
             SELECT 1 FROM documents rev WHERE rev.originating_document_id = d.id
               AND rev.doc_type = 'reversal' AND rev.status = 'posted')
         FROM documents d WHERE d.id = $1 FOR SHARE OF d",
    )
    .bind(document_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((doc_type, status, reversed)) = row else {
        return Err(AppError::not_found("Document not found."));
    };
    if doc_type != "sale" {
        return Err(not_eligible("only sale invoices can be shared"));
    }
    if status != "posted" || reversed {
        return Err(not_eligible(
            "reversed or unposted invoices cannot be shared",
        ));
    }
    Ok(())
}

pub async fn create_share_link(
    scope: &InvoiceLinkScope<'_>,
    actor_id: &str,
    document_id: &str,
    request: ShareLinkCreate,
    configured_app_url: &str,
) -> Result<ShareLinkCreated, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let key = request.idempotency_key.trim().to_owned();
    let days = request.expires_in_days.unwrap_or(DEFAULT_LINK_DAYS);
    if !(1..=MAX_LINK_DAYS).contains(&days) {
        return Err(AppError::validation(
            "A link can stay valid for 1 to 90 days.",
        ));
    }
    // Fail before writing when the trusted public origin is not configured.
    crate::email::canonical_origin(configured_app_url).map_err(|_| AppError::unavailable())?;
    let request_hash = hash_payload(&serde_json::json!({
        "operation": "invoice_share_link.create",
        "business_id": scope.business_id,
        "document_id": document_id,
        "expires_in_days": days,
    }));
    let mut tx = scope.pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("invoice-share-link:{actor_id}:{key}"))
        .execute(&mut *tx)
        .await?;
    let existing: Option<(String, String, String)> = sqlx::query_as(
        "SELECT id, document_id, request_hash FROM invoice_share_links
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(&key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((id, existing_document, existing_hash)) = existing {
        if existing_hash != request_hash || existing_document != document_id {
            return Err(AppError::idempotency_mismatch());
        }
        let link = load_link_tx(&mut tx, document_id, &id)
            .await?
            .ok_or_else(AppError::internal)?;
        tx.commit().await?;
        return Ok(ShareLinkCreated {
            link,
            url: None,
            replayed: true,
        });
    }
    lock_shareable_sale_tx(&mut tx, document_id).await?;
    let document = load_render_document(&mut tx, document_id).await?;
    let digest = render_document_sha256(&document)?;
    let secret = NewInvoiceLinkSecret::generate()?;
    let id = new_id();
    sqlx::query(
        "INSERT INTO invoice_share_links (id, token_hash, business_id, document_id,
             snapshot_version, render_document_sha256, expires_at, created_by_user_id,
             idempotency_key, request_hash, created_at)
         VALUES ($1,$2,$3,$4,$5,$6, clock_timestamp() + $7::bigint * interval '1 day',
                 $8,$9,$10, clock_timestamp())",
    )
    .bind(&id)
    .bind(&secret.token_hash)
    .bind(scope.business_id)
    .bind(document_id)
    .bind(document.snapshot_version)
    .bind(&digest)
    .bind(days)
    .bind(actor_id)
    .bind(&key)
    .bind(&request_hash)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,'invoice_share_link.create','document',$3,$4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(document_id)
    .bind(serde_json::json!({"link_id": id, "expires_in_days": days}))
    .execute(&mut *tx)
    .await?;
    let link = load_link_tx(&mut tx, document_id, &id)
        .await?
        .ok_or_else(AppError::internal)?;
    let url = public_invoice_url(
        configured_app_url,
        scope.business_id,
        document_id,
        secret.delivery_secret(),
    )?;
    tx.commit().await?;
    Ok(ShareLinkCreated {
        link,
        url: Some(url),
        replayed: false,
    })
}

pub async fn list_share_links(
    pool: &PgPool,
    document_id: &str,
) -> Result<Vec<ShareLinkView>, AppError> {
    let rows = sqlx::query(concat!(
        link_select!(),
        " WHERE l.document_id = $1 ORDER BY l.created_at DESC, l.id DESC LIMIT 100"
    ))
    .bind(document_id)
    .fetch_all(pool)
    .await?;
    rows.iter().map(link_view).collect()
}

/// Revocation is final and naturally idempotent: revoking an already revoked
/// link returns its recorded revocation unchanged.
pub async fn revoke_share_link(
    pool: &PgPool,
    actor_id: &str,
    document_id: &str,
    link_id: &str,
) -> Result<ShareLinkView, AppError> {
    let mut tx = pool.begin().await?;
    let revoked = sqlx::query(
        "UPDATE invoice_share_links SET revoked_at = clock_timestamp(), revoked_by_user_id = $3
         WHERE document_id = $1 AND id = $2 AND revoked_at IS NULL",
    )
    .bind(document_id)
    .bind(link_id)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?
    .rows_affected()
        == 1;
    if revoked {
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1,$2,'invoice_share_link.revoke','document',$3,$4)",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(document_id)
        .bind(serde_json::json!({"link_id": link_id}))
        .execute(&mut *tx)
        .await?;
    }
    let link = load_link_tx(&mut tx, document_id, link_id)
        .await?
        .ok_or_else(|| AppError::not_found("Link not found."))?;
    tx.commit().await?;
    Ok(link)
}

/// Default customer artifact selection from saved business settings.
#[derive(Debug, Clone, Serialize)]
pub struct PublicPdfSelection {
    pub template: String,
    pub paper: String,
}

/// Customer-facing invoice: the frozen issued render snapshot (no staff memo,
/// costs, journal or settlement methods) plus live payment facts.
#[derive(Serialize)]
pub struct PublicInvoiceView {
    pub business_id: String,
    pub invoice_id: String,
    pub document_number: String,
    pub render_document: RenderDocument,
    pub render_document_sha256: String,
    /// `paid | partially_paid | unpaid | overdue` (B1 register rules).
    pub payment_state: String,
    pub outstanding_amount: String,
    pub due_on: Option<NaiveDate>,
    pub business_date: NaiveDate,
    pub currency: String,
    /// The shop's time zone and minor units, for dates and amounts on a page
    /// that has no session.
    pub location: crate::domain::settings::ShopLocation,
    pub link_expires_at: DateTime<Utc>,
    pub pdf: PublicPdfSelection,
}

pub enum PublicAccess {
    View,
    Download,
    /// Check the link without counting anything (a PDF is counted only once
    /// its bytes are ready to send).
    Verify,
}

/// Resolve a bearer secret to its live link, record the access, and return
/// the bound frozen document. Unknown, foreign, expired, revoked, reversed or
/// snapshot-mismatched links are indistinguishable 404s.
async fn resolve_public_tx(
    tx: &mut Transaction<'_, Postgres>,
    scope: &InvoiceLinkScope<'_>,
    document_id: &str,
    token: &str,
    access: PublicAccess,
) -> Result<(RenderDocument, String, DateTime<Utc>), AppError> {
    let token_hash = invoice_token_hash(token)?;
    let link: Option<(String, String, String, i32, String, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, business_id, document_id, snapshot_version, render_document_sha256, expires_at
         FROM invoice_share_links
         WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > clock_timestamp()
         FOR UPDATE",
    )
    .bind(&token_hash)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((link_id, business, bound_document, version, digest, expires_at)) = link else {
        return Err(link_unavailable());
    };
    if business != scope.business_id || bound_document != document_id {
        return Err(link_unavailable());
    }
    lock_shareable_sale_tx(tx, document_id)
        .await
        .map_err(|_| link_unavailable())?;
    let document = load_render_document(tx, document_id)
        .await
        .map_err(|_| link_unavailable())?;
    let current = render_document_sha256(&document)?;
    if document.snapshot_version != version || current != digest {
        return Err(link_unavailable());
    }
    // The link row lock blocks revocation, but the expiry can pass while this
    // transaction waits on the invoice lock: decide again on the database
    // clock before anything is returned or counted.
    let live: bool = sqlx::query_scalar(
        "SELECT revoked_at IS NULL AND expires_at > clock_timestamp()
         FROM invoice_share_links WHERE id = $1",
    )
    .bind(&link_id)
    .fetch_one(&mut **tx)
    .await?;
    if !live {
        return Err(link_unavailable());
    }
    let update = match access {
        PublicAccess::Verify => return Ok((document, current, expires_at)),
        PublicAccess::View => {
            "UPDATE invoice_share_links SET view_count = view_count + 1,
                first_viewed_at = COALESCE(first_viewed_at, clock_timestamp()),
                last_viewed_at = clock_timestamp() WHERE id = $1"
        }
        PublicAccess::Download => {
            // At most one counted download per link per window, so repeated
            // fetches cannot inflate the owner's counter.
            "UPDATE invoice_share_links SET download_count = download_count + 1,
                last_downloaded_at = clock_timestamp() WHERE id = $1
                AND (last_downloaded_at IS NULL
                     OR last_downloaded_at <= clock_timestamp() - interval '60 seconds')"
        }
    };
    sqlx::query(update)
        .bind(&link_id)
        .execute(&mut **tx)
        .await?;
    Ok((document, current, expires_at))
}

pub async fn load_pdf_selection(pool: &PgPool) -> Result<PublicPdfSelection, AppError> {
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT document_template_default, document_paper_default FROM shop_settings LIMIT 1",
    )
    .fetch_optional(pool)
    .await?;
    let (template, paper) = row.unwrap_or_else(|| ("simple".into(), "a4".into()));
    Ok(PublicPdfSelection { template, paper })
}

/// Live receivable facts for one sale (same rules as the register).
pub(crate) struct LivePayment {
    pub payment_state: &'static str,
    pub outstanding: Decimal,
    pub due_on: Option<NaiveDate>,
    pub business_date: NaiveDate,
    pub receivable_entries: i64,
}

pub(crate) async fn live_payment_tx(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<LivePayment, AppError> {
    let row = sqlx::query(
        "SELECT d.doc_type,
                (d.status = 'reversed' OR EXISTS (SELECT 1 FROM documents rev
                    WHERE rev.originating_document_id = d.id AND rev.doc_type = 'reversal'
                      AND rev.status = 'posted')) AS reversed,
                (SELECT COALESCE(SUM(CASE WHEN dl.line_kind = 'account'
                     THEN -dl.line_amount ELSE dl.line_amount END), 0)
                 FROM document_lines dl WHERE dl.document_id = d.id) AS total,
                (SELECT COALESCE(SUM(se.open_amount), 0) FROM subledger_entries se
                 WHERE se.document_id = d.id AND se.entry_kind = 'receivable') AS ar_open,
                (SELECT MIN(se.due_on) FROM subledger_entries se
                 WHERE se.document_id = d.id AND se.entry_kind = 'receivable') AS ar_due_on,
                (SELECT COUNT(*) FROM subledger_entries se
                 WHERE se.document_id = d.id AND se.entry_kind = 'receivable') AS ar_entries,
                (clock_timestamp() AT TIME ZONE business_time_zone())::date AS business_date
         FROM documents d WHERE d.id = $1",
    )
    .bind(document_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Document not found."))?;
    let doc_type: String = row.try_get("doc_type")?;
    let outstanding: Decimal = row.try_get("ar_open")?;
    let due_on: Option<NaiveDate> = row.try_get("ar_due_on")?;
    let entries: i64 = row.try_get("ar_entries")?;
    let business_date: NaiveDate = row.try_get("business_date")?;
    Ok(LivePayment {
        payment_state: derive_payment_state(
            &doc_type,
            row.try_get("reversed")?,
            row.try_get("total")?,
            entries,
            outstanding,
            due_on,
            business_date,
        ),
        outstanding,
        due_on,
        business_date,
        receivable_entries: entries,
    })
}

pub async fn view_public_invoice(
    scope: &InvoiceLinkScope<'_>,
    document_id: &str,
    token: &str,
) -> Result<PublicInvoiceView, AppError> {
    let mut tx = scope.pool.begin().await?;
    let (document, digest, link_expires_at) =
        resolve_public_tx(&mut tx, scope, document_id, token, PublicAccess::View).await?;
    let payment = live_payment_tx(&mut tx, document_id).await?;
    let location = crate::domain::settings::get_shop_location(&mut *tx).await?;
    tx.commit().await?;
    Ok(PublicInvoiceView {
        business_id: scope.business_id.to_owned(),
        invoice_id: document_id.to_owned(),
        document_number: document.document_number.clone(),
        render_document: document,
        render_document_sha256: digest,
        payment_state: payment.payment_state.to_owned(),
        outstanding_amount: money_string(payment.outstanding),
        due_on: payment.due_on,
        business_date: payment.business_date,
        currency: crate::money::book_currency(),
        location,
        link_expires_at,
        pdf: load_pdf_selection(scope.pool).await?,
    })
}

/// Verify the link for a PDF download and return the bound frozen document.
/// The caller renders/retrieves the immutable artifact outside this
/// transaction and then calls [`record_public_pdf_download`], so a failed
/// render (for example no renderer configured) is never counted.
pub async fn authorize_public_pdf(
    scope: &InvoiceLinkScope<'_>,
    document_id: &str,
    token: &str,
) -> Result<RenderDocument, AppError> {
    let mut tx = scope.pool.begin().await?;
    let (document, _, _) =
        resolve_public_tx(&mut tx, scope, document_id, token, PublicAccess::Verify).await?;
    tx.commit().await?;
    Ok(document)
}

/// The logo frozen in the issued snapshot a valid link is bound to. The full
/// link check runs first as a verify-only access (views and downloads are not
/// counted); the asset is then loaded by its frozen id and exact hash, never
/// the business's current logo. A snapshot without a logo is a plain 404.
pub async fn public_invoice_logo(
    scope: &InvoiceLinkScope<'_>,
    document_id: &str,
    token: &str,
) -> Result<crate::domain::document_settings::LogoBytes, AppError> {
    let mut tx = scope.pool.begin().await?;
    let (document, _, _) =
        resolve_public_tx(&mut tx, scope, document_id, token, PublicAccess::Verify).await?;
    tx.commit().await?;
    let logo = document
        .issuer_presentation
        .and_then(|presentation| presentation.logo)
        .ok_or_else(|| AppError::not_found("This invoice has no logo."))?;
    let bytes = crate::domain::document_settings::logo_asset(
        scope.pool,
        &logo.asset_id,
        Some(&logo.sha256),
    )
    .await?;
    if bytes.mime != logo.mime {
        return Err(AppError::internal());
    }
    Ok(bytes)
}

/// Count a public PDF download once its bytes are ready. The link is checked
/// again, so a link revoked while rendering is neither counted nor served.
pub async fn record_public_pdf_download(
    scope: &InvoiceLinkScope<'_>,
    document_id: &str,
    token: &str,
) -> Result<(), AppError> {
    let mut tx = scope.pool.begin().await?;
    resolve_public_tx(&mut tx, scope, document_id, token, PublicAccess::Download).await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invoice_link_secret_is_canonical_and_hash_only() {
        let secret = NewInvoiceLinkSecret::generate().unwrap();
        assert_eq!(secret.delivery_secret().len(), 43);
        assert_eq!(
            invoice_token_hash(secret.delivery_secret()).unwrap(),
            secret.token_hash
        );
        assert_ne!(secret.token_hash, secret.delivery_secret());
        for bad in [
            "",
            "short",
            &"A".repeat(44),
            &format!("{}=", "A".repeat(42)),
        ] {
            assert_eq!(
                invoice_token_hash(bad).unwrap_err().code,
                "invoice_link_unavailable"
            );
        }
    }

    #[test]
    fn public_invoice_url_uses_trusted_origin_and_fragment() {
        let url =
            public_invoice_url("https://shop.example.com/", "biz-1", "doc-1", "s3cret").unwrap();
        assert_eq!(url, "https://shop.example.com/i/biz-1/doc-1#token=s3cret");
        let local = public_invoice_url("http://localhost:5173", "legacy-public", "d", "t").unwrap();
        assert_eq!(local, "http://localhost:5173/i/legacy-public/d#token=t");
        for bad in [
            "",
            "http://shop.example.com",
            "https://shop.example.com/app?x=1",
        ] {
            assert!(public_invoice_url(bad, "b", "d", "t").is_err(), "{bad}");
        }
    }
}

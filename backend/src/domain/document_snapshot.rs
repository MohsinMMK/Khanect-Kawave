//! Public, cost-free document contract. Authorization stays at the HTTP/service
//! boundary and the caller must supply the trusted schema-pinned transaction.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{Postgres, Transaction};

use crate::error::AppError;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum IdentityProvenance {
    RecordedAtIssue,
    LegacyUnknown,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct DocumentIdentity {
    /// Known customer type captured at issue, omitted for legacy/unknown identity.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entity_type: Option<crate::domain::party::PartyEntityType>,
    pub name: Option<String>,
    pub address: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    /// New identity facts only. Old snapshot JSON/digest stays unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub legal_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contact_name: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RenderLineIdentity {
    pub recorded_at_posting: bool,
    pub brand: Option<String>,
    pub product_name: Option<String>,
    pub variant_name: Option<String>,
    pub sku: Option<String>,
    pub service_name: Option<String>,
    pub base_unit_name: Option<String>,
    pub base_unit_symbol: Option<String>,
    pub pack_name: Option<String>,
    pub pack_symbol: Option<String>,
    pub transaction_quantity: Option<String>,
    pub transaction_unit_price: Option<String>,
    pub imeis: Vec<String>,
    pub serial: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RenderDocumentLine {
    pub line_no: i32,
    pub line_kind: String,
    pub quantity: String,
    pub unit_price: String,
    pub gross_amount: String,
    /// NULL for legacy lines without a recorded per-line entitlement. Renderers
    /// must not invent a per-line allocation from the document discount.
    pub net_amount: Option<String>,
    pub identity: RenderLineIdentity,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RenderAmounts {
    pub subtotal: String,
    pub discount: String,
    pub tax: String,
    pub total: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RenderTerms {
    pub payment_terms_days: Option<i32>,
    pub due_on: Option<String>,
    pub provenance: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RenderReferences {
    pub originating_document_id: Option<String>,
    pub linked_document_id: Option<String>,
}

/// Frozen public offer evidence linked to an accepted operational quote. These
/// identifiers are output facts, never authority for selecting a business.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RenderAcceptedOffer {
    pub business_id: String,
    pub quote_id: String,
    pub revision_id: String,
    pub snapshot_hash: String,
    pub offered_terms: Option<String>,
    pub customer_reference: Option<String>,
    pub payment_terms_days: Option<i32>,
}

/// Customer-visible reference (PO) and notes captured once for a new direct
/// sale. Internal memo is never part of this object.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RenderPresentation {
    pub customer_reference: Option<String>,
    pub customer_notes: Option<String>,
}

/// Trusted internal posting input, created only after S3 verifies the accepted
/// revision and receipt under the work lock. No request Deserialize implementation.
pub struct IssueIdentityOverride {
    pub issuer: DocumentIdentity,
    pub customer: Option<DocumentIdentity>,
    pub party_id: Option<String>,
    pub tax_status: String,
    pub accepted_offer: RenderAcceptedOffer,
}

/// Immutable financial/identity facts. Current residual AR, permissions,
/// delivery state and template selection belong in a separate live envelope.
/// Business ID is supplied by the authorized S1 context, never an input header.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RenderDocument {
    pub contract_version: u16,
    pub document_id: String,
    pub document_type: String,
    pub document_number: String,
    /// Zero means legacy unknown identity; one is the first issued snapshot.
    pub snapshot_version: i32,
    pub identity_provenance: IdentityProvenance,
    pub issuer: DocumentIdentity,
    pub party_id: Option<String>,
    pub customer: Option<DocumentIdentity>,
    pub currency: String,
    pub issued_at: Option<String>,
    pub tax_status: String,
    pub tax_applied: bool,
    pub lines: Vec<RenderDocumentLine>,
    pub amounts: RenderAmounts,
    pub original_on_account: String,
    pub terms: RenderTerms,
    pub references: RenderReferences,
    /// Additive v1 extension. Omitted for direct/legacy sales and quotations so
    /// pre-extension typed fixture digests remain byte-for-byte unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accepted_offer: Option<RenderAcceptedOffer>,
    /// Effective Qatar business date, captured only for new economic issues.
    /// Omission means it was not recorded; never substitute issued_at here.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_render_transaction_date"
    )]
    pub transaction_date: Option<String>,
    /// explicit or server_today. Legacy read fallbacks belong in the live DTO.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transaction_date_source: Option<String>,
    /// Additive v1 extension (0077). Present only when the sale captured a
    /// customer reference or notes, so existing fixture digests are unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub presentation: Option<RenderPresentation>,
}

fn deserialize_render_transaction_date<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<String>, D::Error> {
    let value = Option::<String>::deserialize(deserializer)?;
    if let Some(date) = &value {
        let parsed = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
            .map_err(serde::de::Error::custom)?;
        if date.len() != 10 || parsed.format("%Y-%m-%d").to_string() != *date {
            return Err(serde::de::Error::custom(
                "transaction_date must be YYYY-MM-DD",
            ));
        }
    }
    Ok(value)
}

/// Stable serde struct field order; no floating-point numbers or live fields.
/// Artifact identity additionally binds the authorized business ID.
pub fn render_document_sha256(document: &RenderDocument) -> Result<String, AppError> {
    let bytes = serde_json::to_vec(document).map_err(|_| AppError::internal())?;
    Ok(hex::encode(Sha256::digest(bytes)))
}

pub async fn allocate_document_number(
    tx: &mut Transaction<'_, Postgres>,
    doc_type: &str,
    prefix: &str,
) -> Result<String, AppError> {
    // Existing deposit/advance allocations and adjustment sources use multiple
    // prefixes for one document type. One type gets one canonical series;
    // keep those flows compatible rather than treating an alias as a change.
    let prefix = match doc_type {
        "customer_receipt" => "CR",
        "supplier_payment" => "SP",
        "inventory_adjustment" => "IA",
        _ => prefix,
    };
    sqlx::query(
        "INSERT INTO document_number_series (doc_type, prefix, last_value)
         VALUES ($1,$2,0) ON CONFLICT (doc_type) DO NOTHING",
    )
    .bind(doc_type)
    .bind(prefix)
    .execute(&mut **tx)
    .await?;
    // UPDATE locks the per-type series through transaction commit. The schema
    // was chosen by the trusted pool; this function takes no business/schema input.
    loop {
        let sequence: Option<i64> = sqlx::query_scalar(
            "UPDATE document_number_series SET last_value = last_value + 1
             WHERE doc_type = $1 AND prefix = $2 RETURNING last_value",
        )
        .bind(doc_type)
        .bind(prefix)
        .fetch_optional(&mut **tx)
        .await?;
        let sequence =
            sequence.ok_or_else(|| AppError::conflict("document series prefix changed"))?;
        let number = format!("KW-{prefix}-{sequence:08}");
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM documents WHERE doc_type=$1 AND doc_number=$2)",
        )
        .bind(doc_type)
        .bind(&number)
        .fetch_one(&mut **tx)
        .await?;
        if !exists {
            return Ok(number);
        }
    }
}

/// Called immediately after the document header insert in the existing posting
/// transaction. The deferred trigger seals lines/amounts and enqueues an event
/// only after the rest of that transaction succeeds.
pub async fn capture_issue_identity(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<(), AppError> {
    capture_issue_identity_with_override(tx, document_id, None).await
}

pub async fn capture_issue_identity_with_override(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    identity: Option<&IssueIdentityOverride>,
) -> Result<(), AppError> {
    if let Some(identity) = identity {
        let result = sqlx::query(
            "INSERT INTO document_issue_snapshots
                (document_id,issuer,customer,tax_status,tax_applied,accepted_offer)
             SELECT id,$2,$3,$4,false,$5 FROM documents
             WHERE id=$1 AND doc_type='sale' AND party_id IS NOT DISTINCT FROM $6",
        )
        .bind(document_id)
        .bind(serde_json::to_value(&identity.issuer).map_err(|_| AppError::internal())?)
        .bind(
            identity
                .customer
                .as_ref()
                .map(serde_json::to_value)
                .transpose()
                .map_err(|_| AppError::internal())?,
        )
        .bind(&identity.tax_status)
        .bind(serde_json::to_value(&identity.accepted_offer).map_err(|_| AppError::internal())?)
        .bind(&identity.party_id)
        .execute(&mut **tx)
        .await?;
        if result.rows_affected() != 1 {
            return Err(AppError::conflict(
                "accepted quotation identity does not match sale",
            ));
        }
        return Ok(());
    }
    let result = sqlx::query(
        "INSERT INTO document_issue_snapshots (document_id, issuer, customer, tax_status, tax_applied)
         SELECT d.id,
                jsonb_build_object('name',s.shop_name,
                    'address',NULLIF(to_jsonb(s)->>'business_address',''),
                    'phone',NULLIF(to_jsonb(s)->>'business_phone',''),
                    'email',NULLIF(to_jsonb(s)->>'business_email','')),
                CASE WHEN d.party_id IS NULL THEN NULL ELSE
                  jsonb_build_object('name',p.display_name,
                                     'address',NULLIF(to_jsonb(p)->>'address',''),
                                     'phone',NULLIF(p.phone,''),'email',NULLIF(p.email,''),
                                     'legal_name',NULLIF(to_jsonb(p)->>'legal_name',''),
                                     'contact_name',NULLIF(to_jsonb(p)->>'contact_name',''))
                  || jsonb_strip_nulls(jsonb_build_object(
                       'entity_type',to_jsonb(p)->>'entity_type')) END,
                CASE WHEN s.tax_configured THEN s.tax_treatment ELSE 'not_configured' END,
                s.tax_applied
         FROM documents d CROSS JOIN shop_settings s LEFT JOIN parties p ON p.id=d.party_id
         WHERE d.id=$1 AND s.id=1",
    )
    .bind(document_id)
    .execute(&mut **tx)
    .await?;
    if result.rows_affected() != 1 {
        return Err(AppError::internal());
    }
    Ok(())
}

/// Pure read. A just-issued response sees the same transaction's completed
/// facts; commit seals them with the deferred trigger. Legacy is never backfilled.
pub async fn load_render_document(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<RenderDocument, AppError> {
    let value: serde_json::Value = sqlx::query_scalar(
        "SELECT COALESCE(r.render_document, build_document_render_snapshot(d.id))
         FROM documents d LEFT JOIN document_render_snapshots r ON r.document_id=d.id
         WHERE d.id=$1",
    )
    .bind(document_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("document not found"))?;
    serde_json::from_value(value).map_err(|error| {
        tracing::error!(%error, document_id, "invalid stored render document");
        AppError::internal()
    })
}

#[cfg(test)]
#[path = "document_snapshot_tests.rs"]
mod tests;

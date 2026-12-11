//! Public, cost-free document contract. Authorization stays at the HTTP/service
//! boundary and the caller must supply the trusted schema-pinned transaction.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{Postgres, Transaction};

use crate::error::AppError;

/// Most lines one sealed document can carry. Posting enforces it so a sealed
/// document can always be rendered; render validation uses the same number.
pub const MAX_DOCUMENT_LINES: usize = 1000;

/// Reject a document that could be posted but never rendered or delivered.
pub fn ensure_document_line_count(count: usize) -> Result<(), AppError> {
    if count > MAX_DOCUMENT_LINES {
        return Err(AppError::validation(format!(
            "A document can have at most {MAX_DOCUMENT_LINES} lines. Split it into smaller ones."
        )));
    }
    Ok(())
}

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
    /// Additive v1 extension (0081): staff line discount on a direct invoice
    /// line, already included in `net_amount` and `amounts.discount`. Omitted
    /// for every other line so existing digests are unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_discount_amount: Option<String>,
    /// Present only when staff entered the line discount as a percent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_discount_percent: Option<String>,
    /// Additive v1 extension (0119): the options chosen on a made-to-order
    /// line, frozen at posting with their names and prices in menu order.
    /// Their prices are already in `unit_price`. Omitted for every line
    /// without options so existing digests are unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<RenderLineOption>>,
}

/// One option frozen on a sale line (0119), e.g. Milk: Oat at 3.00.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RenderLineOption {
    pub group: String,
    pub name: String,
    pub price: String,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
pub struct RenderAmounts {
    pub subtotal: String,
    pub discount: String,
    pub tax: String,
    pub total: String,
    /// Additive v1 extension (0122, owner decision D4): the service charge,
    /// its frozen percent and the tip, each only when the sale has it, so
    /// existing digests are unchanged. The total includes them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service_charge: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service_charge_percent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tip: Option<String>,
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

/// Café sale facts (0120): dine in, takeaway or delivery, the table and
/// guests when given, and the order number of the sale's business date.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RenderService {
    pub order_number: i32,
    pub order_type: String,
    pub table_label: Option<String>,
    pub guests: Option<i32>,
}

/// Frozen reference to an immutable `business_logo_assets` row (0079). The
/// renderer loads exactly this asset and checks its hash; it never follows the
/// business's current logo.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct RenderLogo {
    pub asset_id: String,
    pub sha256: String,
    pub mime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<i32>,
}

/// Business presentation captured from "Invoices & quotes" settings when a sale
/// is issued or a quote revision is frozen (0079). Every member is omitted when
/// unset, and the whole object is omitted when nothing was configured, so
/// documents issued without these settings keep byte-identical digests.
#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct RenderIssuerPresentation {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo: Option<RenderLogo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payment_details: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub footer_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub return_policy: Option<String>,
    /// Sales only: the Simple receipt also shows customer reference and notes.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub receipt_shows_reference_notes: bool,
}

pub const LOGO_MIME_TYPES: [&str; 3] = ["image/png", "image/jpeg", "image/webp"];

impl RenderIssuerPresentation {
    pub fn is_empty(&self) -> bool {
        self == &Self::default()
    }

    /// Structural bounds for frozen facts. The MIME allow-list matters: it is
    /// interpolated into a data URL by the renderers.
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.is_empty() {
            return Err("empty issuer presentation");
        }
        let text_ok = |value: &Option<String>, max: usize| {
            value.as_ref().is_none_or(|value| {
                !value.trim().is_empty()
                    && value.chars().count() <= max
                    && !value
                        .chars()
                        .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
            })
        };
        if !text_ok(&self.payment_details, 2000)
            || !text_ok(&self.footer_text, 500)
            || !text_ok(&self.return_policy, 2000)
        {
            return Err("issuer presentation text");
        }
        if let Some(logo) = &self.logo {
            let dimension_ok = |value: Option<i32>| value.is_none_or(|v| (1..=65535).contains(&v));
            if logo.asset_id.is_empty()
                || logo.asset_id.len() > 128
                || !logo
                    .asset_id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
                || logo.sha256.len() != 64
                || !logo
                    .sha256
                    .bytes()
                    .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
                || !LOGO_MIME_TYPES.contains(&logo.mime.as_str())
                || !dimension_ok(logo.width)
                || !dimension_ok(logo.height)
            {
                return Err("issuer presentation logo");
            }
        }
        Ok(())
    }
}

/// SQL projection of the current settings into a frozen issuer presentation,
/// or NULL when nothing is configured. Used only inside an issue transaction.
pub(crate) const ISSUER_PRESENTATION_SQL: &str =
    "(SELECT NULLIF(jsonb_strip_nulls(jsonb_build_object(
        'payment_details', ps.payment_details_text,
        'footer_text', ps.receipt_footer_text,
        'return_policy', ps.return_policy_text,
        'logo', (SELECT jsonb_build_object('asset_id', la.id, 'sha256', la.sha256, 'mime', la.mime,
                                           'width', la.width, 'height', la.height)
                 FROM business_logo_assets la WHERE la.id = ps.current_logo_asset_id),
        'receipt_shows_reference_notes', CASE WHEN ps.receipt_shows_reference_notes THEN true END
    )), '{}'::jsonb) FROM shop_settings ps WHERE ps.id = 1)";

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
    /// Effective shop business date, captured only for new economic issues.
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
    /// Additive v1 extension (0079). Business payment details, footer, return
    /// policy and logo reference frozen at sale issue / quote revision freeze;
    /// omitted when none was configured so existing digests are unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issuer_presentation: Option<RenderIssuerPresentation>,
    /// Additive v1 extension (0120, owner decision D2): how a table-service
    /// sale was served and its server-given order number. Omitted when the
    /// sale captured none, so existing digests are unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service: Option<RenderService>,
    /// Additive v1 extension (0136): the document's own title, frozen at
    /// post or quote issue. Omitted when none, so existing digests are
    /// unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Additive v1 extension (0136): the look chosen for this document. A
    /// document carrying one renders with template version 2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub appearance: Option<crate::domain::document_appearance::DocumentAppearance>,
    /// Additive v1 extension (0136): who signs a quote for the shop, frozen
    /// with a quote that has a look. Never set on invoices.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prepared_by: Option<String>,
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

/// Existing deposit/advance allocations and adjustment sources use multiple
/// prefixes for one document type. One type gets one canonical series; keep
/// those flows compatible rather than treating an alias as a change.
///
/// The series row is created once per `doc_type` and the number UPDATE matches
/// `doc_type AND prefix`, so renaming a prefix here or at a call site would
/// make every later post of that type fail on an existing database. The
/// `numbering_pairs` test pins every pair.
fn series_prefix<'a>(doc_type: &str, prefix: &'a str) -> &'a str {
    match doc_type {
        "customer_receipt" => "CR",
        "supplier_payment" => "SP",
        "inventory_adjustment" => "IA",
        _ => prefix,
    }
}

pub async fn allocate_document_number(
    tx: &mut Transaction<'_, Postgres>,
    doc_type: &str,
    prefix: &str,
) -> Result<String, AppError> {
    let prefix = series_prefix(doc_type, prefix);
    sqlx::query(
        "INSERT INTO document_number_series (doc_type, prefix, last_value)
         VALUES ($1,$2,0) ON CONFLICT (doc_type) DO NOTHING",
    )
    .bind(doc_type)
    .bind(prefix)
    .execute(&mut **tx)
    .await?;
    // Sale invoices may use the configured "Invoices & quotes" prefix (0078).
    // The per-type sequence is shared by every format, so a new number can
    // never repeat an earlier one (the text after the last hyphen is always
    // the unique sequence); the existence check and the (doc_type, doc_number)
    // unique constraint stay the final guards. Null keeps `KW-SI-…` exactly.
    let custom_prefix = if doc_type == "sale" {
        sale_number_prefix(tx).await?
    } else {
        None
    };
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
        let sequence = sequence.ok_or_else(|| {
            AppError::conflict("The invoice number prefix changed. Reload and try again.")
        })?;
        let number = match &custom_prefix {
            Some(custom) => format!("{custom}-{sequence:08}"),
            None => format!("KW-{prefix}-{sequence:08}"),
        };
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

/// Configured invoice prefix, read (not locked) in the posting transaction.
/// A schema without settings (isolated series tests) keeps the default format.
async fn sale_number_prefix(
    tx: &mut Transaction<'_, Postgres>,
) -> Result<Option<String>, AppError> {
    let has_settings: bool = sqlx::query_scalar("SELECT to_regclass('shop_settings') IS NOT NULL")
        .fetch_one(&mut **tx)
        .await?;
    if !has_settings {
        return Ok(None);
    }
    let prefix: Option<Option<String>> = sqlx::query_scalar(
        "SELECT to_jsonb(s)->>'invoice_number_prefix' FROM shop_settings s WHERE s.id=1",
    )
    .fetch_optional(&mut **tx)
    .await?;
    Ok(prefix.flatten())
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
        // Accepted-quote fulfillment is still a new sale invoice: payment
        // details, footer, policy and logo are the business's at this issue.
        let sql = format!(
            "INSERT INTO document_issue_snapshots
                (document_id,issuer,customer,tax_status,tax_applied,accepted_offer,issuer_presentation)
             SELECT id,$2,$3,$4,false,$5,{ISSUER_PRESENTATION_SQL} FROM documents
             WHERE id=$1 AND doc_type='sale' AND party_id IS NOT DISTINCT FROM $6"
        );
        // Composed only from compile-time constants; no request data in the text.
        let result = sqlx::query(sqlx::AssertSqlSafe(sql))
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
                "The accepted quote does not match this sale.",
            ));
        }
        return Ok(());
    }
    let sql = format!(
        "INSERT INTO document_issue_snapshots (document_id, issuer, customer, tax_status, tax_applied, issuer_presentation)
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
                s.tax_applied,
                CASE WHEN d.doc_type='sale' THEN {ISSUER_PRESENTATION_SQL} END
         FROM documents d CROSS JOIN shop_settings s LEFT JOIN parties p ON p.id=d.party_id
         WHERE d.id=$1 AND s.id=1"
    );
    // Composed only from compile-time constants; no request data in the text.
    let result = sqlx::query(sqlx::AssertSqlSafe(sql))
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
/// An owner-corrected invoice (0084) reads as its latest sealed revision.
pub async fn load_render_document(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<RenderDocument, AppError> {
    let value: serde_json::Value = sqlx::query_scalar(
        "SELECT COALESCE(
                    (SELECT rv.render_document FROM document_render_revisions rv
                     WHERE rv.document_id = d.id ORDER BY rv.revision DESC LIMIT 1),
                    r.render_document, build_document_render_snapshot(d.id))
         FROM documents d LEFT JOIN document_render_snapshots r ON r.document_id=d.id
         WHERE d.id=$1",
    )
    .bind(document_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Document not found."))?;
    serde_json::from_value(value).map_err(|error| {
        tracing::error!(%error, document_id, "invalid stored render document");
        AppError::internal()
    })
}

#[cfg(test)]
#[path = "document_snapshot_tests.rs"]
mod tests;

#[cfg(test)]
mod numbering_pairs {
    use super::series_prefix;

    /// Every `(doc_type, call-site prefix)` pair that reaches
    /// `allocate_document_number`, with the series prefix it resolves to.
    const PAIRS: &[(&str, &str, &str)] = &[
        ("sale", "SI", "SI"),
        ("sale_return", "SR", "SR"),
        ("purchase_return", "PR", "PR"),
        ("supplier_purchase", "PO", "PO"),
        ("customer_purchase", "BP", "BP"),
        ("opening_balance", "OB", "OB"),
        ("trade_in_offset", "TO", "TO"),
        ("customer_receipt", "CR", "CR"),
        ("customer_receipt", "CDA", "CR"),
        ("supplier_payment", "SP", "SP"),
        ("supplier_payment", "SAA", "SP"),
        ("customer_deposit", "CD", "CD"),
        ("supplier_advance", "SA", "SA"),
        ("customer_deposit_refund", "CDR", "CDR"),
        ("supplier_advance_refund", "SAR", "SAR"),
        ("cash_expense", "EX", "EX"),
        ("cash_movement", "CM", "CM"),
        ("cash_variance", "CV", "CV"),
        ("card_settlement", "CS", "CS"),
        ("sale_credit_note", "CN", "CN"),
        ("reversal", "RV", "RV"),
        ("accountant_journal", "AJ", "AJ"),
        ("warranty_claim", "WC", "WC"),
        ("inventory_adjustment", "ADJ", "IA"),
        ("inventory_adjustment", "STK", "IA"),
        ("inventory_adjustment", "TRL", "IA"),
        ("inventory_adjustment", "WO", "IA"),
        ("inventory_adjustment", "ST", "IA"),
    ];

    #[test]
    fn every_doc_type_prefix_pair_resolves_to_its_pinned_series() {
        for (doc_type, prefix, series) in PAIRS {
            assert_eq!(
                series_prefix(doc_type, prefix),
                *series,
                "{doc_type}/{prefix}"
            );
        }
        // One series prefix per doc type: a second one would hard-fail the
        // `doc_type AND prefix` UPDATE on an existing database.
        let mut by_type = std::collections::BTreeMap::new();
        for (doc_type, _, series) in PAIRS {
            assert_eq!(
                *by_type.entry(*doc_type).or_insert(*series),
                *series,
                "{doc_type} has two series prefixes"
            );
        }
    }

    /// Source scan: every literal `doc_type: "x"` immediately followed by
    /// `number_prefix: "Y"` in the posting modules must be in `PAIRS`, so a
    /// renamed or newly added literal fails here instead of in production.
    #[test]
    fn literal_posting_pairs_are_all_pinned() {
        let sources = [
            include_str!("card.rs"),
            include_str!("cash.rs"),
            include_str!("devices.rs"),
            include_str!("opening.rs"),
            include_str!("payment_credits.rs"),
            include_str!("payments.rs"),
            include_str!("returns.rs"),
            include_str!("reversal.rs"),
            include_str!("sale.rs"),
            include_str!("trade_in.rs"),
            include_str!("transfers.rs"),
        ];
        let mut found = 0;
        for source in sources {
            let lines: Vec<&str> = source.lines().map(str::trim).collect();
            for window in lines.windows(2) {
                let (Some(doc_type), Some(prefix)) = (
                    window[0].strip_prefix("doc_type: \""),
                    window[1].strip_prefix("number_prefix: \""),
                ) else {
                    continue;
                };
                let doc_type = doc_type.split('"').next().expect("doc type");
                let prefix = prefix.split('"').next().expect("prefix");
                found += 1;
                assert!(
                    PAIRS.iter().any(|(t, p, _)| *t == doc_type && *p == prefix),
                    "unpinned numbering pair {doc_type}/{prefix}"
                );
            }
        }
        assert!(found >= 12, "source scan found only {found} literal pairs");
    }
}

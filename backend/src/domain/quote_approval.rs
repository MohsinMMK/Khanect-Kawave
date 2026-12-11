//! Resource-scoped quotation approvals. This module never posts or reserves stock.
//! Customer output is a typed whitelist, not a serialized staff SalesWorkView.

use base64::Engine;
use chrono::{DateTime, Utc};
use rand::TryRng;
use rand::rngs::SysRng;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::domain::ledger::document_snapshot::{
    DocumentIdentity, IdentityProvenance, RenderAmounts, RenderDocument, RenderDocumentLine,
    RenderIssuerPresentation, RenderLineIdentity, RenderReferences, RenderTerms,
    render_document_sha256,
};
use crate::error::AppError;

pub const APPROVAL_CONSENT_VERSION: &str = "quote-approval-v1";
pub const APPROVAL_CONSENT_TEXT: &str =
    "I approve this quotation and its displayed terms. Stock is not reserved by approval.";

/// A raw grant is deliberately not Debug/Serialize. Only its hash belongs in
/// quote persistence/audit; the delivery adapter must encrypt the raw value.
pub struct NewQuoteGrant {
    raw_token: String,
    pub token_hash: String,
}

impl NewQuoteGrant {
    pub fn generate() -> Result<Self, AppError> {
        let mut bytes = [0_u8; 32];
        SysRng
            .try_fill_bytes(&mut bytes)
            .map_err(|_| AppError::internal())?;
        let raw_token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes);
        let token_hash = quote_token_hash(&raw_token)?;
        Ok(Self {
            raw_token,
            token_hash,
        })
    }

    pub fn delivery_secret(&self) -> &str {
        &self.raw_token
    }
}

pub fn quote_token_hash(token: &str) -> Result<String, AppError> {
    // Reject noncanonical encodings before looking up resource identity.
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

pub fn link_unavailable() -> AppError {
    AppError::new(
        axum::http::StatusCode::NOT_FOUND,
        "quote_link_unavailable",
        "This quote link is not available.",
    )
}

fn revision_conflict() -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "quote_revision_conflict",
        "This quote changed. Reload and try again.",
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuoteGrantScope {
    View,
    Approve,
}

impl QuoteGrantScope {
    fn as_str(self) -> &'static str {
        match self {
            Self::View => "view",
            Self::Approve => "approve",
        }
    }
}

/// How a grant reached the customer (0113). Email carries an approve link;
/// WhatsApp and a copied link are view-only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuoteShareChannel {
    Email,
    Whatsapp,
    Link,
}

impl QuoteShareChannel {
    fn as_str(self) -> &'static str {
        match self {
            Self::Email => "email",
            Self::Whatsapp => "whatsapp",
            Self::Link => "link",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        match value {
            "email" => Some(Self::Email),
            "whatsapp" => Some(Self::Whatsapp),
            "link" => Some(Self::Link),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuoteRevisionState {
    Pending,
    Accepted,
    Superseded,
    Cancelled,
    /// Customer declined through an approve-scope link. Terminal for the
    /// revision; the work item stays issued until staff revise or cancel it.
    Declined,
}

fn parse_revision_state(value: &str) -> Option<QuoteRevisionState> {
    match value {
        "pending" => Some(QuoteRevisionState::Pending),
        "accepted" => Some(QuoteRevisionState::Accepted),
        "superseded" => Some(QuoteRevisionState::Superseded),
        "cancelled" => Some(QuoteRevisionState::Cancelled),
        "declined" => Some(QuoteRevisionState::Declined),
        _ => None,
    }
}

#[derive(Debug, Clone)]
pub struct QuoteResourceBinding {
    pub business_id: String,
    pub quote_id: String,
    pub revision_id: String,
    pub snapshot_hash: String,
    /// None for a view link shared on WhatsApp or copied (0113).
    pub recipient_email: Option<String>,
    pub scope: QuoteGrantScope,
    pub expires_at: DateTime<Utc>,
    pub revoked_at: Option<DateTime<Utc>>,
}

/// The caller supplies time observed after acquiring the work/grant lock.
/// The final DB CAS additionally checks clock_timestamp(), not transaction now().
pub struct QuoteResourceIdentity<'a> {
    pub business_id: &'a str,
    pub quote_id: &'a str,
    pub revision_id: &'a str,
    pub snapshot_hash: &'a str,
}

pub fn validate_resource_binding(
    binding: &QuoteResourceBinding,
    identity: QuoteResourceIdentity<'_>,
    approve: bool,
    observed_at: DateTime<Utc>,
) -> Result<(), AppError> {
    if binding.business_id != identity.business_id
        || binding.quote_id != identity.quote_id
        || binding.revoked_at.is_some()
        || binding.expires_at <= observed_at
        || (approve && binding.scope != QuoteGrantScope::Approve)
    {
        return Err(link_unavailable());
    }
    if binding.revision_id != identity.revision_id
        || binding.snapshot_hash != identity.snapshot_hash
    {
        return Err(revision_conflict());
    }
    Ok(())
}

pub fn normalize_recipient(email: &str) -> Result<String, AppError> {
    let email = email.trim();
    let (local, domain) = email
        .split_once('@')
        .ok_or_else(|| AppError::validation("Enter a valid email address for the recipient."))?;
    if email.len() > 254
        || local.is_empty()
        || local.len() > 64
        || domain.is_empty()
        || !domain.contains('.')
        || domain.starts_with('.')
        || domain.ends_with('.')
        || domain.contains("..")
        || email.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, '<' | '>' | '"' | ',' | ';' | '\\')
        })
        || domain.contains('@')
    {
        return Err(AppError::validation(
            "Enter a valid email address for the recipient.",
        ));
    }
    Ok(email.to_ascii_lowercase())
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CustomerQuoteApprove {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub revision_id: String,
    pub snapshot_hash: String,
    pub recipient_email: String,
    pub signer_name: String,
    pub consent: bool,
    pub consent_version: String,
}

impl CustomerQuoteApprove {
    pub fn validate(&self, binding: &QuoteResourceBinding) -> Result<(), AppError> {
        crate::domain::ledger::require_idempotency_key(&self.idempotency_key)?;
        if self.expected_version < 1
            || self.revision_id.is_empty()
            || self.revision_id.len() > 128
            || self.snapshot_hash.len() != 64
            || !self.snapshot_hash.bytes().all(|c| c.is_ascii_hexdigit())
        {
            return Err(AppError::validation(
                "This quote version is not valid. Reload the quote.",
            ));
        }
        if self.revision_id != binding.revision_id || self.snapshot_hash != binding.snapshot_hash {
            return Err(revision_conflict());
        }
        if Some(normalize_recipient(&self.recipient_email)?) != binding.recipient_email {
            return Err(link_unavailable());
        }
        validate_signer_name(&self.signer_name)?;
        if !self.consent || self.consent_version != APPROVAL_CONSENT_VERSION {
            return Err(AppError::validation("Confirm the quote terms shown."));
        }
        Ok(())
    }

    pub fn payload_hash(&self) -> Result<String, AppError> {
        // Key is transport metadata. The resource binding is also part of the
        // mutation namespace; raw bearer secrets are never canonical payload.
        Ok(crate::domain::ledger::hash_payload(&serde_json::json!({
            "expected_version": self.expected_version,
            "revision_id": self.revision_id,
            "snapshot_hash": self.snapshot_hash,
            "recipient_email": normalize_recipient(&self.recipient_email)?,
            "signer_name": self.signer_name.trim(),
            "consent": self.consent,
            "consent_version": self.consent_version,
        })))
    }
}

pub const MAX_DECLINE_REASON_CHARS: usize = 1000;

/// Customer decline of the bound current revision. Mirrors approval binding
/// (key, version, revision, offer hash, recipient) without signature/consent.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CustomerQuoteDecline {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub revision_id: String,
    pub snapshot_hash: String,
    pub recipient_email: String,
    #[serde(default)]
    pub reason: Option<String>,
}

impl CustomerQuoteDecline {
    /// Trimmed reason; blank means none. Newlines are allowed, other controls not.
    pub fn normalized_reason(&self) -> Result<Option<String>, AppError> {
        let Some(reason) = self.reason.as_deref().map(str::trim) else {
            return Ok(None);
        };
        if reason.is_empty() {
            return Ok(None);
        }
        if reason.chars().count() > MAX_DECLINE_REASON_CHARS
            || reason
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
        {
            return Err(AppError::validation(
                "The reason must be at most 1000 characters.",
            ));
        }
        Ok(Some(reason.to_string()))
    }

    pub fn validate(&self, binding: &QuoteResourceBinding) -> Result<(), AppError> {
        crate::domain::ledger::require_idempotency_key(&self.idempotency_key)?;
        if self.expected_version < 1
            || self.revision_id.is_empty()
            || self.revision_id.len() > 128
            || self.snapshot_hash.len() != 64
            || !self.snapshot_hash.bytes().all(|c| c.is_ascii_hexdigit())
        {
            return Err(AppError::validation(
                "This quote version is not valid. Reload the quote.",
            ));
        }
        if self.revision_id != binding.revision_id || self.snapshot_hash != binding.snapshot_hash {
            return Err(revision_conflict());
        }
        if Some(normalize_recipient(&self.recipient_email)?) != binding.recipient_email {
            return Err(link_unavailable());
        }
        self.normalized_reason()?;
        Ok(())
    }

    pub fn payload_hash(&self) -> Result<String, AppError> {
        Ok(crate::domain::ledger::hash_payload(&serde_json::json!({
            "expected_version": self.expected_version,
            "revision_id": self.revision_id,
            "snapshot_hash": self.snapshot_hash,
            "recipient_email": normalize_recipient(&self.recipient_email)?,
            "reason": self.normalized_reason()?,
        })))
    }
}

/// Persisted once; exact replays return it unchanged. Carries no reason.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct QuoteDeclineReceipt {
    pub decline_id: String,
    pub business_id: String,
    pub quote_id: String,
    pub revision_id: String,
    pub snapshot_hash: String,
    pub version: i32,
    pub declined_at: String,
}

/// Staff-only decline facts on a revision view.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct QuoteDeclineView {
    pub declined_at: String,
    pub reason: Option<String>,
    pub recipient_email: String,
}

pub fn validate_signer_name(name: &str) -> Result<(), AppError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 200 || name.chars().any(char::is_control) {
        return Err(AppError::validation(
            "Enter your name (up to 200 characters).",
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum QuoteApprovalActor {
    Staff {
        user_id: String,
    },
    #[serde(rename = "external_recipient")]
    CustomerRecipient {
        grant_id: String,
        recipient_email: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteApprovalEvidence {
    pub actor: QuoteApprovalActor,
    pub signer_name: String,
    pub consent_version: String,
    pub consent_text: String,
    pub user_agent: Option<String>,
}

impl QuoteApprovalEvidence {
    pub fn customer(
        grant_id: &str,
        binding: &QuoteResourceBinding,
        request: &CustomerQuoteApprove,
        user_agent: Option<&str>,
    ) -> Result<Self, AppError> {
        request.validate(binding)?;
        if user_agent.is_some_and(|value| value.len() > 500 || value.chars().any(char::is_control))
        {
            return Err(AppError::validation(
                "Your browser could not be identified. Try again.",
            ));
        }
        Ok(Self {
            actor: QuoteApprovalActor::CustomerRecipient {
                grant_id: grant_id.to_string(),
                recipient_email: binding
                    .recipient_email
                    .clone()
                    .ok_or_else(link_unavailable)?,
            },
            signer_name: request.signer_name.trim().to_string(),
            consent_version: APPROVAL_CONSENT_VERSION.to_string(),
            consent_text: APPROVAL_CONSENT_TEXT.to_string(),
            user_agent: user_agent.map(str::to_string),
        })
    }
}

/// Persist this once. Replay must not reload the now-mutable work/order view.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct QuoteApprovalReceipt {
    pub approval_id: String,
    pub business_id: String,
    pub quote_id: String,
    pub revision_id: String,
    pub snapshot_hash: String,
    pub accepted_version: i32,
    pub accepted_at: String,
    pub non_reserving: bool,
}

/// Public snapshot fields are intentionally explicit; stock/cost/pricing
/// provenance, internal memo, other recipients and party balances cannot fit.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuotePublicParty {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entity_type: Option<crate::domain::party::PartyEntityType>,
    pub display_name: String,
    pub legal_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contact_name: Option<String>,
    pub address: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuotePublicLine {
    pub line_no: i32,
    pub description: String,
    pub sku: Option<String>,
    pub quantity: String,
    pub unit_symbol: Option<String>,
    pub unit_price: String,
    pub gross: String,
    pub discount: String,
    pub net: String,
    pub render_line: RenderDocumentLine,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuotePublicSnapshot {
    #[serde(default)]
    pub party_id: Option<String>,
    pub business: QuotePublicParty,
    pub customer: Option<QuotePublicParty>,
    pub quote_number: String,
    pub currency: String,
    pub tax_label: String,
    pub terms: Option<String>,
    pub payment_terms_days: Option<i32>,
    pub customer_reference: Option<String>,
    pub lines: Vec<QuotePublicLine>,
    pub gross: String,
    pub discount: String,
    pub net: String,
    /// Business payment details, footer, return policy and logo reference
    /// frozen with this revision (0079). Omitted when none was configured, so
    /// earlier revisions keep their canonical hash.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issuer_presentation: Option<RenderIssuerPresentation>,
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
    /// Additive (0136): shop dates `YYYY-MM-DD` the quote was issued and
    /// stays valid until, frozen only with a look.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issued_on: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub valid_until: Option<String>,
}

impl QuotePublicSnapshot {
    pub fn validate(&self) -> Result<(), AppError> {
        if !crate::locale::is_currency_code(&self.currency)
            || self.tax_label != "Not a tax invoice"
            || self.lines.is_empty()
            || self.lines.len() > 200
            || self
                .payment_terms_days
                .is_some_and(|days| !(0..=3650).contains(&days))
            || self.quote_number.is_empty()
            || self.business.display_name.trim().is_empty()
            || self
                .terms
                .as_ref()
                .is_some_and(|value| value.chars().count() > 4000)
            || self
                .customer_reference
                .as_ref()
                .is_some_and(|value| value.chars().count() > 200)
            || self.title.as_ref().is_some_and(|value| {
                value.trim().is_empty()
                    || value.chars().count() > crate::domain::document_appearance::MAX_TITLE_CHARS
            })
            || self
                .appearance
                .as_ref()
                .is_some_and(|look| look.validate().is_err())
            || self
                .prepared_by
                .as_ref()
                .is_some_and(|name| name.trim().is_empty() || name.chars().count() > 200)
            || [&self.issued_on, &self.valid_until].into_iter().any(|day| {
                day.as_deref().is_some_and(|day| {
                    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
                        .map(|parsed| parsed.format("%Y-%m-%d").to_string() != day)
                        .unwrap_or(true)
                })
            })
        {
            return Err(AppError::validation(
                "This quote's saved details are not valid. Contact support.",
            ));
        }
        if let Some(presentation) = &self.issuer_presentation
            && (presentation.validate().is_err() || presentation.receipt_shows_reference_notes)
        {
            return Err(AppError::validation(
                "This quote's layout details are not valid. Contact support.",
            ));
        }
        let mut gross = Decimal::ZERO;
        let mut discount = Decimal::ZERO;
        let mut net = Decimal::ZERO;
        for (index, line) in self.lines.iter().enumerate() {
            let quantity = crate::money::parse_quantity(&line.quantity).map_err(|_| {
                AppError::validation(
                    "This quote has a quantity that is not valid. Contact support.",
                )
            })?;
            if line.line_no != (index + 1) as i32
                || line.description.trim().is_empty()
                || quantity <= Decimal::ZERO
                || crate::money::quantity_string(quantity) != line.quantity
                || canonical_money(&line.unit_price)? <= Decimal::ZERO
            {
                return Err(AppError::validation(
                    "This quote has a line that is not valid. Contact support.",
                ));
            }
            let canonical = &line.render_line;
            let canonical_quantity =
                crate::money::parse_quantity(&canonical.quantity).map_err(|_| {
                    AppError::validation(
                        "This quote has a quantity that is not valid. Contact support.",
                    )
                })?;
            if canonical.line_no != line.line_no
                || !matches!(
                    canonical.line_kind.as_str(),
                    "device" | "accessory" | "service"
                )
                || canonical.identity.recorded_at_posting
                || canonical_quantity <= Decimal::ZERO
                || crate::money::quantity_string(canonical_quantity) != canonical.quantity
                || canonical_money(&canonical.unit_price)? <= Decimal::ZERO
                || canonical.gross_amount != line.gross
                || canonical.net_amount.as_deref() != Some(line.net.as_str())
                || canonical.identity.sku != line.sku
                || canonical
                    .identity
                    .transaction_quantity
                    .as_deref()
                    .unwrap_or(&canonical.quantity)
                    != line.quantity
                || canonical
                    .identity
                    .transaction_unit_price
                    .as_deref()
                    .unwrap_or(&canonical.unit_price)
                    != line.unit_price
                || canonical
                    .identity
                    .pack_symbol
                    .as_ref()
                    .or(canonical.identity.base_unit_symbol.as_ref())
                    != line.unit_symbol.as_ref()
            {
                return Err(AppError::validation(
                    "This quote's details do not match. Contact support.",
                ));
            }
            let line_gross = canonical_money(&line.gross)?;
            let line_discount = canonical_money(&line.discount)?;
            let line_net = canonical_money(&line.net)?;
            if line_gross <= Decimal::ZERO
                || line_discount > line_gross
                || line_gross.checked_sub(line_discount) != Some(line_net)
            {
                return Err(AppError::validation(
                    "The line amounts on this quote do not add up. Contact support.",
                ));
            }
            gross = gross
                .checked_add(line_gross)
                .ok_or_else(AppError::internal)?;
            discount = discount
                .checked_add(line_discount)
                .ok_or_else(AppError::internal)?;
            net = net.checked_add(line_net).ok_or_else(AppError::internal)?;
        }
        if canonical_money(&self.gross)? != gross
            || canonical_money(&self.discount)? != discount
            || canonical_money(&self.net)? != net
            || gross.checked_sub(discount) != Some(net)
        {
            return Err(AppError::validation(
                "The quote totals do not add up. Contact support.",
            ));
        }
        Ok(())
    }

    pub fn canonical_hash(
        &self,
        business_id: &str,
        quote_id: &str,
        revision_id: &str,
    ) -> Result<String, AppError> {
        self.validate()?;
        Ok(crate::domain::ledger::hash_payload(&serde_json::json!({
            "business_id": business_id,
            "quote_id": quote_id,
            "revision_id": revision_id,
            "snapshot": self,
        })))
    }
}

/// Shared S2 DTO for a quotation: no postings/due date/AR are implied.
/// Extra consent terms and customer reference remain in the bound quote snapshot.
pub fn canonical_quote_document(
    quote_id: &str,
    revision_number: i32,
    issued_at: &str,
    snapshot: &QuotePublicSnapshot,
) -> Result<RenderDocument, AppError> {
    snapshot.validate()?;
    if revision_number < 1 || DateTime::parse_from_rfc3339(issued_at).is_err() {
        return Err(AppError::internal());
    }
    let identity = |party: &QuotePublicParty| DocumentIdentity {
        entity_type: party.entity_type,
        name: Some(party.display_name.clone()),
        legal_name: party.legal_name.clone(),
        contact_name: party.contact_name.clone(),
        address: party.address.clone(),
        phone: party.phone.clone(),
        email: party.email.clone(),
    };
    Ok(RenderDocument {
        contract_version: 1,
        document_id: quote_id.into(),
        document_type: "quotation".into(),
        document_number: snapshot.quote_number.clone(),
        snapshot_version: revision_number,
        identity_provenance: IdentityProvenance::RecordedAtIssue,
        issuer: identity(&snapshot.business),
        party_id: snapshot.party_id.clone(),
        customer: snapshot.customer.as_ref().map(identity),
        currency: snapshot.currency.clone(),
        issued_at: Some(issued_at.into()),
        tax_status: "not_configured".into(),
        tax_applied: false,
        lines: snapshot
            .lines
            .iter()
            .map(|line| line.render_line.clone())
            .collect(),
        amounts: RenderAmounts {
            subtotal: snapshot.gross.clone(),
            discount: snapshot.discount.clone(),
            tax: crate::money::money_string(Decimal::ZERO),
            total: snapshot.net.clone(),
            ..RenderAmounts::default()
        },
        original_on_account: crate::money::money_string(Decimal::ZERO),
        terms: RenderTerms {
            payment_terms_days: snapshot.payment_terms_days,
            due_on: None,
            provenance: "recorded_at_quote_issue".into(),
        },
        references: RenderReferences {
            originating_document_id: None,
            linked_document_id: None,
        },
        accepted_offer: None,
        transaction_date: None,
        transaction_date_source: None,
        presentation: None,
        issuer_presentation: snapshot.issuer_presentation.clone(),
        service: None,
        title: snapshot.title.clone(),
        appearance: snapshot.appearance.clone(),
        prepared_by: snapshot.prepared_by.clone(),
    })
}

/// Explicitly project whitelisted public identity from an internal work snapshot.
/// Quote issue is not financial posting, so recorded_at_posting remains false.
pub(super) fn quote_render_line_identity(
    value: &serde_json::Value,
) -> Result<RenderLineIdentity, AppError> {
    let text = |key: &str| {
        value
            .get(key)
            .and_then(serde_json::Value::as_str)
            .map(str::to_string)
    };
    let imeis = match value.get("imeis") {
        None | Some(serde_json::Value::Null) => Vec::new(),
        Some(serde_json::Value::Array(values)) => values
            .iter()
            .map(|value| {
                value
                    .as_str()
                    .map(str::to_string)
                    .ok_or_else(AppError::internal)
            })
            .collect::<Result<Vec<_>, _>>()?,
        _ => return Err(AppError::internal()),
    };
    Ok(RenderLineIdentity {
        recorded_at_posting: false,
        brand: text("brand"),
        product_name: text("product_name"),
        variant_name: text("variant_name"),
        sku: text("sku"),
        service_name: text("service_name"),
        base_unit_name: text("base_unit_name"),
        base_unit_symbol: text("base_unit_symbol"),
        pack_name: text("pack_name"),
        pack_symbol: text("pack_symbol"),
        transaction_quantity: text("transaction_quantity"),
        transaction_unit_price: text("transaction_unit_price"),
        imeis,
        serial: text("serial"),
    })
}

fn canonical_money(value: &str) -> Result<Decimal, AppError> {
    let amount = crate::money::parse_money(value).map_err(|_| {
        AppError::validation("This quote has an amount that is not valid. Contact support.")
    })?;
    if amount < Decimal::ZERO || crate::money::money_string(amount) != value {
        return Err(AppError::validation(
            "This quote has an amount that is not valid. Contact support.",
        ));
    }
    Ok(amount)
}

#[derive(Debug, Serialize)]
pub struct CustomerQuoteView {
    pub render_document: RenderDocument,
    pub render_document_sha256: String,
    pub quote_id: String,
    pub revision_id: String,
    pub revision_number: i32,
    pub version: i32,
    pub snapshot_hash: String,
    pub state: QuoteRevisionState,
    pub expires_at: String,
    /// None for a view link that was shared without an email.
    pub recipient_email: Option<String>,
    /// True only for an emailed approve link: a view link can read the
    /// quote but not accept or decline it.
    pub can_respond: bool,
    pub snapshot: QuotePublicSnapshot,
    pub consent_version: &'static str,
    pub consent_text: &'static str,
    pub non_reserving: bool,
    /// The shop's time zone and minor units, for dates and amounts on a page
    /// that has no session.
    pub location: crate::domain::settings::ShopLocation,
    /// Present only for a declined revision. The reason is never echoed here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub declined_at: Option<String>,
}

use crate::domain::ledger::{hash_payload, require_idempotency_key};
use crate::ids::new_id;
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};

/// Construct from the S1 authenticated/pinned business context, never from a
/// customer body. The HTTP adapter retains the tenant lease across this call.
pub struct QuoteBusinessScope<'a> {
    pub business_id: &'a str,
    pub pool: &'a PgPool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct QuoteIssueRequest {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub revalidation_token: String,
    pub price_action: String,
    /// Omitted fields fall back to the offer saved on the draft (0090):
    /// the end of its Valid until business day, its terms and its reference.
    #[serde(default)]
    pub expires_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub terms: Option<String>,
    #[serde(default)]
    pub customer_reference: Option<String>,
}

/// Server-owned presentation captured by the S2 snapshot adapter. Do not
/// deserialize this from the issue HTTP body or load it later from live profiles.
#[derive(Debug, Clone, Serialize)]
pub struct QuotePresentation {
    pub business: QuotePublicParty,
    pub customer: Option<QuotePublicParty>,
    pub terms: Option<String>,
    pub payment_terms_days: Option<i32>,
    pub customer_reference: Option<String>,
    pub issuer_presentation: Option<RenderIssuerPresentation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteRevisionView {
    pub render_document: RenderDocument,
    pub render_document_sha256: String,
    pub quote_id: String,
    pub revision_id: String,
    pub revision_number: i32,
    pub version: i32,
    pub snapshot_hash: String,
    pub expires_at: String,
    pub issued_at: String,
    pub state: QuoteRevisionState,
    pub snapshot: QuotePublicSnapshot,
    pub non_reserving: bool,
    /// Staff-visible customer decline, present only for a declined revision.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decline: Option<QuoteDeclineView>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct QuoteRevisionMutation {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub revision_id: String,
    pub snapshot_hash: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteRevisionMutationResult {
    pub quote_id: String,
    pub revision_id: String,
    pub version: i32,
    pub status: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct QuoteGrantRequest {
    pub expected_version: i32,
    pub revision_id: String,
    pub snapshot_hash: String,
    pub recipient_email: String,
    pub scope: QuoteGrantScope,
    pub expires_at: DateTime<Utc>,
}

/// Never serialize this type: its secret is consumed only by the encrypted S5
/// delivery request in the *same* transaction, or by a controlled test fixture.
pub struct PreparedQuoteGrant {
    pub grant_id: String,
    pub secret: NewQuoteGrant,
    pub recipient_email: String,
    pub expires_at: DateTime<Utc>,
}

async fn lock_request_tx(
    tx: &mut Transaction<'_, Postgres>,
    scope: &QuoteBusinessScope<'_>,
    actor_kind: &str,
    actor_key: &str,
    key: &str,
    operation: &str,
) -> Result<(), AppError> {
    require_idempotency_key(key)?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!(
            "quote-request:{}:{actor_kind}:{actor_key}:{operation}:{}",
            scope.business_id,
            key.trim()
        ))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn replay_tx<T: serde::de::DeserializeOwned>(
    tx: &mut Transaction<'_, Postgres>,
    actor_kind: &str,
    actor_key: &str,
    key: &str,
    request_hash: &str,
    operation: &str,
) -> Result<Option<T>, AppError> {
    let row = sqlx::query("SELECT request_hash,result FROM quote_mutation_requests WHERE actor_kind=$1 AND actor_key=$2 AND request_key=$3 AND operation=$4")
        .bind(actor_kind).bind(actor_key).bind(key.trim()).bind(operation).fetch_optional(&mut **tx).await?;
    let Some(row) = row else {
        return Ok(None);
    };
    if row.try_get::<String, _>("request_hash")? != request_hash {
        return Err(AppError::idempotency_mismatch());
    }
    Ok(Some(
        serde_json::from_value(row.try_get("result")?).map_err(|_| AppError::internal())?,
    ))
}

struct QuoteMutationRecord<'a> {
    actor_kind: &'a str,
    actor_key: &'a str,
    key: &'a str,
    request_hash: &'a str,
    operation: &'a str,
    quote_id: &'a str,
}

async fn record_request_tx<T: Serialize>(
    tx: &mut Transaction<'_, Postgres>,
    record: QuoteMutationRecord<'_>,
    result: &T,
) -> Result<(), AppError> {
    let QuoteMutationRecord {
        actor_kind,
        actor_key,
        key,
        request_hash,
        operation,
        quote_id,
    } = record;
    sqlx::query("INSERT INTO quote_mutation_requests(actor_kind,actor_key,request_key,request_hash,operation,work_item_id,result) VALUES($1,$2,$3,$4,$5,$6,$7)")
        .bind(actor_kind).bind(actor_key).bind(key.trim()).bind(request_hash).bind(operation).bind(quote_id)
        .bind(serde_json::to_value(result).map_err(|_|AppError::internal())?).execute(&mut **tx).await?;
    Ok(())
}

async fn quote_audit_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: Option<&str>,
    action: &str,
    quote_id: &str,
    payload: Value,
) -> Result<(), AppError> {
    sqlx::query("INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,payload) VALUES($1,$2,$3,'sales_work_item',$4,$5)")
        .bind(new_id()).bind(actor_id).bind(action).bind(quote_id).bind(payload).execute(&mut **tx).await?;
    Ok(())
}

async fn capture_quote_presentation_tx(
    tx: &mut Transaction<'_, Postgres>,
    quote_id: &str,
    request: &QuoteIssueRequest,
) -> Result<QuotePresentation, AppError> {
    // Optional saved fields match S1/S2 definitions. Old schemas project null;
    // capture is only at new issue, never a current-profile historical fallback.
    let issuer = sqlx::query(
        "SELECT s.shop_name,
                NULLIF(to_jsonb(s)->>'business_address','') AS business_address,
                NULLIF(to_jsonb(s)->>'business_phone','') AS business_phone,
                NULLIF(to_jsonb(s)->>'business_email','') AS business_email
         FROM shop_settings s WHERE s.id=1",
    )
    .fetch_one(&mut **tx)
    .await?;
    let party=sqlx::query("SELECT p.display_name,p.phone,p.email,to_jsonb(p)->>'entity_type' AS entity_type,NULLIF(to_jsonb(p)->>'legal_name','') AS legal_name,NULLIF(to_jsonb(p)->>'address','') AS address,NULLIF(to_jsonb(p)->>'contact_name','') AS contact_name,COALESCE(p.customer_payment_terms_days,cg.payment_terms_days,0) AS payment_terms_days FROM sales_work_items swi JOIN parties p ON p.id=swi.party_id LEFT JOIN customer_groups cg ON cg.id=p.customer_group_id WHERE swi.id=$1")
        .bind(quote_id).fetch_optional(&mut **tx).await?;
    let (customer, payment_terms_days) = if let Some(row) = party {
        let days: i32 = row.try_get("payment_terms_days")?;
        let phone: String = row.try_get("phone")?;
        let email: String = row.try_get("email")?;
        (
            Some(QuotePublicParty {
                entity_type: row
                    .try_get::<Option<String>, _>("entity_type")?
                    .as_deref()
                    .map(|value| {
                        crate::domain::party::PartyEntityType::from_recorded_value(Some(value))
                    })
                    .transpose()?,
                display_name: row.try_get("display_name")?,
                legal_name: row.try_get("legal_name")?,
                contact_name: row.try_get("contact_name")?,
                address: row.try_get("address")?,
                phone: (!phone.is_empty()).then_some(phone),
                email: (!email.is_empty()).then_some(email),
            }),
            Some(days),
        )
    } else {
        (None, None)
    };
    let terms = request
        .terms
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .or_else(|| {
            payment_terms_days.map(|days| {
                if days == 0 {
                    "Payment due on invoice posting.".into()
                } else {
                    format!("Payment due within {days} days after invoice posting.")
                }
            })
        });
    if terms
        .as_ref()
        .is_some_and(|value| value.chars().count() > 4000)
    {
        return Err(AppError::validation("The quote terms are too long."));
    }
    if terms.as_ref().is_some_and(|value| {
        value
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    }) {
        return Err(AppError::validation(
            crate::domain::sales_work::DRAFT_TERMS_HIDDEN_CHARACTERS,
        ));
    }
    let customer_reference = request
        .customer_reference
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    if customer_reference
        .as_ref()
        .is_some_and(|value| value.chars().count() > 200)
    {
        return Err(AppError::validation("The customer reference is too long."));
    }
    if customer_reference
        .as_ref()
        .is_some_and(|value| value.chars().any(char::is_control))
    {
        return Err(AppError::validation(
            crate::domain::sales_work::DRAFT_REFERENCE_HIDDEN_CHARACTERS,
        ));
    }
    // Payment details, footer, return policy and logo reference as configured
    // at this freeze; the receipt flag is a sales-only option.
    let issuer_presentation: Option<serde_json::Value> =
        sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT {}",
            crate::domain::ledger::document_snapshot::ISSUER_PRESENTATION_SQL
        )))
        .fetch_one(&mut **tx)
        .await?;
    let issuer_presentation = issuer_presentation
        .map(serde_json::from_value::<RenderIssuerPresentation>)
        .transpose()
        .map_err(|_| AppError::internal())?
        .map(|mut presentation| {
            presentation.receipt_shows_reference_notes = false;
            presentation
        })
        .filter(|presentation| !presentation.is_empty());
    Ok(QuotePresentation {
        issuer_presentation,
        business: QuotePublicParty {
            entity_type: None,
            display_name: issuer.try_get("shop_name")?,
            legal_name: None,
            contact_name: None,
            address: issuer.try_get("business_address")?,
            phone: issuer.try_get("business_phone")?,
            email: issuer.try_get("business_email")?,
        },
        customer,
        terms,
        payment_terms_days,
        customer_reference,
    })
}

pub async fn issue_quote_revision(
    scope: &QuoteBusinessScope<'_>,
    actor_id: &str,
    quote_id: &str,
    mut request: QuoteIssueRequest,
) -> Result<QuoteRevisionView, AppError> {
    // Hash the normalized caller command, not mutable profiles reloaded by the
    // server. An exact retry retains the original captured presentation.
    let request_hash = hash_payload(
        &json!({"business_id":scope.business_id,"quote_id":quote_id,"operation":"issue","actor_id":actor_id,"expected_version":request.expected_version,"price_action":request.price_action,"revalidation_token":request.revalidation_token,"expires_at":request.expires_at,"terms":request.terms.as_deref().map(str::trim),"customer_reference":request.customer_reference.as_deref().map(str::trim)}),
    );
    let mut tx = scope.pool.begin().await?;
    recheck_quote_staff_actor_tx(&mut tx, actor_id).await?;
    lock_request_tx(
        &mut tx,
        scope,
        "staff",
        actor_id,
        &request.idempotency_key,
        "issue",
    )
    .await?;
    if let Some(result) = replay_tx(
        &mut tx,
        "staff",
        actor_id,
        &request.idempotency_key,
        &request_hash,
        "issue",
    )
    .await?
    {
        tx.commit().await?;
        return Ok(result);
    }
    let work=sqlx::query("SELECT kind,status,version,work_number,party_id,quote_revision_id,terms,customer_reference,(valid_until + time '23:59') AT TIME ZONE business_time_zone() AS draft_expires_at FROM sales_work_items WHERE id=$1 FOR UPDATE")
        .bind(quote_id).fetch_optional(&mut *tx).await?.ok_or_else(||AppError::not_found("Quote not found."))?;
    let version: i32 = work.try_get("version")?;
    if version != request.expected_version
        || work.try_get::<String, _>("kind")? != "quotation"
        || !matches!(
            work.try_get::<String, _>("status")?.as_str(),
            "draft" | "issued"
        )
        || work
            .try_get::<Option<String>, _>("quote_revision_id")?
            .is_some()
    {
        return Err(AppError::conflict(
            "Only a quote that is not accepted and has no change waiting can be sent.",
        ));
    }
    // The caller's offer wins; anything it leaves out comes from the draft.
    if request.expires_at.is_none() {
        request.expires_at = work.try_get("draft_expires_at")?;
    }
    if request.terms.is_none() {
        request.terms = work.try_get("terms")?;
    }
    if request.customer_reference.is_none() {
        request.customer_reference = work.try_get("customer_reference")?;
    }
    let Some(requested_expiry) = request.expires_at else {
        return Err(AppError::validation(
            "Choose the Valid until day before sending the quote.",
        ));
    };
    let (lines, totals) = crate::domain::sales_work::freeze_quote_lines_tx(
        &mut tx,
        actor_id,
        quote_id,
        version,
        &request.price_action,
        &request.revalidation_token,
    )
    .await?;
    let presentation = capture_quote_presentation_tx(&mut tx, quote_id, &request).await?;
    // Title and look (0136): the draft's own look, else the shop default;
    // a quote with a look also freezes who signs it for the shop: only a
    // real display name, never a login name or email address.
    let look = sqlx::query(
        "SELECT swi.title, COALESCE(swi.appearance, s.document_appearance_default) AS appearance,
                (SELECT NULLIF(btrim(sn_i.display_name), '')
                   FROM users owner JOIN kawave_control.identities sn_i
                     ON sn_i.identity_id = owner.id AND owner.username = 'managed-' || owner.id
                  WHERE owner.id = swi.created_by_user_id) AS owner_name,
                to_char((clock_timestamp() AT TIME ZONE business_time_zone())::date,
                        'YYYY-MM-DD') AS issued_on,
                to_char(($2::timestamptz AT TIME ZONE business_time_zone())::date,
                        'YYYY-MM-DD') AS valid_until
         FROM sales_work_items swi CROSS JOIN shop_settings s
         WHERE swi.id = $1 AND s.id = 1",
    )
    .bind(quote_id)
    .bind(requested_expiry)
    .fetch_one(&mut *tx)
    .await?;
    let appearance: Option<crate::domain::document_appearance::DocumentAppearance> = look
        .try_get::<Option<serde_json::Value>, _>("appearance")?
        .map(serde_json::from_value)
        .transpose()
        .map_err(|_| AppError::internal())?;
    // Shop-dated facts the look prints; frozen only with a look so quotes
    // without one keep their earlier snapshot shape.
    let (prepared_by, issued_on, valid_until) = if appearance.is_some() {
        (
            look.try_get::<Option<String>, _>("owner_name")?
                .map(|name| name.trim().to_owned())
                .filter(|name| !name.is_empty()),
            look.try_get::<Option<String>, _>("issued_on")?,
            look.try_get::<Option<String>, _>("valid_until")?,
        )
    } else {
        (None, None, None)
    };
    let snapshot = QuotePublicSnapshot {
        party_id: work.try_get("party_id")?,
        business: presentation.business,
        customer: presentation.customer,
        quote_number: work.try_get("work_number")?,
        currency: crate::money::book_currency(),
        tax_label: "Not a tax invoice".into(),
        terms: presentation.terms,
        payment_terms_days: presentation.payment_terms_days,
        customer_reference: presentation.customer_reference,
        lines,
        gross: totals.gross,
        discount: totals.discount,
        net: totals.net,
        issuer_presentation: presentation.issuer_presentation,
        title: look.try_get("title")?,
        appearance,
        prepared_by,
        issued_on,
        valid_until,
    };
    let revision_id = new_id();
    let snapshot_hash = snapshot.canonical_hash(scope.business_id, quote_id, &revision_id)?;
    let revision_number: i32 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(revision_number),0)+1 FROM quote_revisions WHERE work_item_id=$1",
    )
    .bind(quote_id)
    .fetch_one(&mut *tx)
    .await?;
    let issued_at: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
        .fetch_one(&mut *tx)
        .await?;
    if requested_expiry <= issued_at {
        return Err(AppError::validation("The quote must expire in the future."));
    }
    // Present the stored timestamp: PostgreSQL retains microseconds, while
    // caller timestamps may contain nanoseconds. Reloaded artifacts must match
    // the initial issue response exactly.
    let expires_at: DateTime<Utc> = sqlx::query_scalar("INSERT INTO quote_revisions(id,work_item_id,business_id,revision_number,issued_work_version,snapshot_hash,public_snapshot,state,expires_at,issued_by_user_id,issued_at) VALUES($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10) RETURNING expires_at")
        .bind(&revision_id).bind(quote_id).bind(scope.business_id).bind(revision_number).bind(version+1).bind(&snapshot_hash)
        .bind(serde_json::to_value(&snapshot).map_err(|_|AppError::internal())?).bind(requested_expiry).bind(actor_id).bind(issued_at).fetch_one(&mut *tx).await?;
    if expires_at <= issued_at {
        return Err(AppError::validation("The quote must expire in the future."));
    }
    sqlx::query("UPDATE sales_work_items SET quote_revision_id=$2 WHERE id=$1")
        .bind(quote_id)
        .bind(&revision_id)
        .execute(&mut *tx)
        .await?;
    let render_document = canonical_quote_document(
        quote_id,
        revision_number,
        &issued_at.to_rfc3339(),
        &snapshot,
    )?;
    let render_document_sha256 = render_document_sha256(&render_document)?;
    let result = QuoteRevisionView {
        render_document,
        render_document_sha256,
        quote_id: quote_id.into(),
        revision_id,
        revision_number,
        version: version + 1,
        snapshot_hash,
        expires_at: expires_at.to_rfc3339(),
        issued_at: issued_at.to_rfc3339(),
        state: QuoteRevisionState::Pending,
        snapshot,
        non_reserving: true,
        decline: None,
    };
    quote_audit_tx(&mut tx,Some(actor_id),"quote.revision.issue",quote_id,json!({"business_id":scope.business_id,"revision_id":result.revision_id,"snapshot_hash":result.snapshot_hash,"version":result.version,"non_reserving":true})).await?;
    record_request_tx(
        &mut tx,
        QuoteMutationRecord {
            actor_kind: "staff",
            actor_key: actor_id,
            key: &request.idempotency_key,
            request_hash: &request_hash,
            operation: "issue",
            quote_id,
        },
        &result,
    )
    .await?;
    tx.commit().await?;
    Ok(result)
}

/// Caller must hold the work row first; delivery is not committed until S5's
/// encrypted request and required artifact intent are in this transaction.
pub async fn prepare_quote_grant_tx(
    tx: &mut Transaction<'_, Postgres>,
    scope: &QuoteBusinessScope<'_>,
    actor_id: &str,
    quote_id: &str,
    request: &QuoteGrantRequest,
) -> Result<PreparedQuoteGrant, AppError> {
    let recipient_email = normalize_recipient(&request.recipient_email)?;
    let (grant_id, secret) = insert_quote_grant_tx(
        tx,
        scope,
        actor_id,
        quote_id,
        GrantTarget {
            expected_version: request.expected_version,
            revision_id: &request.revision_id,
            snapshot_hash: &request.snapshot_hash,
            recipient_email: Some(&recipient_email),
            scope: request.scope,
            channel: QuoteShareChannel::Email,
            expires_at: request.expires_at,
        },
    )
    .await?;
    Ok(PreparedQuoteGrant {
        grant_id,
        secret,
        recipient_email,
        expires_at: request.expires_at,
    })
}

struct GrantTarget<'a> {
    expected_version: i32,
    revision_id: &'a str,
    snapshot_hash: &'a str,
    recipient_email: Option<&'a str>,
    scope: QuoteGrantScope,
    channel: QuoteShareChannel,
    expires_at: DateTime<Utc>,
}

/// Locks the work and its current revision, checks the link fits the quote
/// and records the grant with its channel. The secret leaves only through the
/// caller's response or sealed email, never through storage.
async fn insert_quote_grant_tx(
    tx: &mut Transaction<'_, Postgres>,
    scope: &QuoteBusinessScope<'_>,
    actor_id: &str,
    quote_id: &str,
    target: GrantTarget<'_>,
) -> Result<(String, NewQuoteGrant), AppError> {
    sqlx::query("SELECT id FROM sales_work_items WHERE id=$1 FOR UPDATE")
        .bind(quote_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::not_found("Quote not found."))?;
    let row=sqlx::query("SELECT swi.kind,swi.status,swi.version,swi.quote_revision_id,qr.snapshot_hash,LEAST(qr.expires_at,(SELECT x.marked_at FROM quote_revision_expiries x WHERE x.revision_id=qr.id)) AS expires_at,qr.state,clock_timestamp() AS observed_at FROM sales_work_items swi JOIN quote_revisions qr ON qr.id=swi.quote_revision_id WHERE swi.id=$1 AND qr.business_id=$2 FOR UPDATE OF swi,qr")
        .bind(quote_id).bind(scope.business_id).fetch_optional(&mut **tx).await?.ok_or_else(||AppError::not_found("This quote version was not found. Reload the quote."))?;
    let expires_at: DateTime<Utc> = row.try_get("expires_at")?;
    let observed_at: DateTime<Utc> = row.try_get("observed_at")?;
    if row.try_get::<i32, _>("version")? != target.expected_version
        || row.try_get::<String, _>("kind")? != "quotation"
        || row.try_get::<String, _>("status")? != "issued"
        || row.try_get::<String, _>("state")? != "pending"
        || row.try_get::<String, _>("quote_revision_id")? != target.revision_id
        || row.try_get::<String, _>("snapshot_hash")? != target.snapshot_hash
        || expires_at <= observed_at
    {
        return Err(revision_conflict());
    }
    if target.expires_at <= observed_at || target.expires_at > expires_at {
        return Err(AppError::validation(
            "The link must expire in the future and no later than the quote.",
        ));
    }
    let secret = NewQuoteGrant::generate()?;
    let grant_id = new_id();
    sqlx::query("INSERT INTO quote_resource_grants(id,token_hash,business_id,work_item_id,revision_id,snapshot_hash,recipient_email,scope,channel,expires_at,created_by_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)")
        .bind(&grant_id).bind(&secret.token_hash).bind(scope.business_id).bind(quote_id).bind(target.revision_id).bind(target.snapshot_hash)
        .bind(target.recipient_email).bind(target.scope.as_str()).bind(target.channel.as_str())
        .bind(target.expires_at).bind(actor_id).execute(&mut **tx).await?;
    quote_audit_tx(tx,Some(actor_id),"quote.grant.create",quote_id,json!({"business_id":scope.business_id,"revision_id":target.revision_id,"grant_id":grant_id,"scope":target.scope,"channel":target.channel,"expires_at":target.expires_at})).await?;
    Ok((grant_id, secret))
}

/// Trusted startup origin + server business/quote IDs + fragment secret.
pub fn public_quote_url(
    configured_app_url: &str,
    business_id: &str,
    quote_id: &str,
    secret: &str,
) -> Result<String, AppError> {
    let origin =
        crate::email::canonical_origin(configured_app_url).map_err(|_| AppError::unavailable())?;
    Ok(format!(
        "{}/quotes/{business_id}/{quote_id}#token={secret}",
        origin.trim_end_matches('/')
    ))
}

/// A view link for WhatsApp or copying. It never carries an email and never
/// accepts or declines: only an emailed approve link can do that.
#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct QuoteShareRequest {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub snapshot_hash: String,
    pub channel: QuoteShareChannel,
    pub expires_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct QuoteShareLinkView {
    pub id: String,
    pub quote_id: String,
    pub revision_id: String,
    pub revision_number: i32,
    pub channel: QuoteShareChannel,
    pub scope: QuoteGrantScope,
    /// `active | expired | revoked` at the time of the response.
    pub state: &'static str,
    pub recipient_email: Option<String>,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub created_by_name: Option<String>,
    pub revoked_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct QuoteShareCreated {
    #[serde(flatten)]
    pub link: QuoteShareLinkView,
    /// The bearer URL, present only on the first successful response. An
    /// exact replay returns `null` because the secret is not stored.
    pub url: Option<String>,
    pub replayed: bool,
}

#[derive(Serialize, Deserialize)]
struct QuoteShareRecord {
    grant_id: String,
}

macro_rules! quote_link_select {
    () => {
        concat!(
            "SELECT g.id, g.work_item_id, g.revision_id, qr.revision_number, g.channel, g.scope,
                g.recipient_email, g.created_at, g.expires_at, g.revoked_at,
                LEAST(g.expires_at, qr.expires_at) <= clock_timestamp()
                    OR qr.state IN ('superseded', 'cancelled') AS lapsed, ",
            crate::staff_name_sql!("creator."),
            " AS created_by_name
             FROM quote_resource_grants g
             JOIN quote_revisions qr ON qr.id = g.revision_id
             LEFT JOIN users creator ON creator.id = g.created_by_user_id"
        )
    };
}

fn quote_link_view(row: &sqlx::postgres::PgRow) -> Result<QuoteShareLinkView, AppError> {
    let revoked_at: Option<DateTime<Utc>> = row.try_get("revoked_at")?;
    Ok(QuoteShareLinkView {
        id: row.try_get("id")?,
        quote_id: row.try_get("work_item_id")?,
        revision_id: row.try_get("revision_id")?,
        revision_number: row.try_get("revision_number")?,
        channel: QuoteShareChannel::parse(&row.try_get::<String, _>("channel")?)
            .ok_or_else(AppError::internal)?,
        scope: match row.try_get::<String, _>("scope")?.as_str() {
            "view" => QuoteGrantScope::View,
            "approve" => QuoteGrantScope::Approve,
            _ => return Err(AppError::internal()),
        },
        state: if revoked_at.is_some() {
            "revoked"
        } else if row.try_get::<bool, _>("lapsed")? {
            "expired"
        } else {
            "active"
        },
        recipient_email: row.try_get("recipient_email")?,
        created_at: row.try_get("created_at")?,
        expires_at: row.try_get("expires_at")?,
        created_by_name: row.try_get("created_by_name")?,
        revoked_at,
    })
}

async fn load_quote_link_tx(
    tx: &mut Transaction<'_, Postgres>,
    scope: &QuoteBusinessScope<'_>,
    quote_id: &str,
    grant_id: &str,
) -> Result<QuoteShareLinkView, AppError> {
    let row = sqlx::query(concat!(
        quote_link_select!(),
        " WHERE g.id = $1 AND g.business_id = $2 AND g.work_item_id = $3"
    ))
    .bind(grant_id)
    .bind(scope.business_id)
    .bind(quote_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(AppError::internal)?;
    quote_link_view(&row)
}

/// Creates a view link for the current revision and records the channel it
/// is shared on. Needs no mail setup: staff hand the link over themselves.
pub async fn share_quote_link(
    scope: &QuoteBusinessScope<'_>,
    actor_id: &str,
    quote_id: &str,
    revision_id: &str,
    request: QuoteShareRequest,
    configured_app_url: &str,
) -> Result<QuoteShareCreated, AppError> {
    if request.channel == QuoteShareChannel::Email {
        return Err(AppError::validation(
            "Send the quote by email to share an approval link.",
        ));
    }
    // Fail before writing when the trusted public origin is not configured.
    crate::email::canonical_origin(configured_app_url).map_err(|_| AppError::unavailable())?;
    let request_hash = hash_payload(&json!({
        "operation": "share_quote",
        "business_id": scope.business_id,
        "actor_id": actor_id,
        "quote_id": quote_id,
        "revision_id": revision_id,
        "expected_version": request.expected_version,
        "snapshot_hash": request.snapshot_hash,
        "channel": request.channel,
        "expires_at": request.expires_at,
    }));
    let mut tx = scope.pool.begin().await?;
    recheck_quote_staff_actor_tx(&mut tx, actor_id).await?;
    lock_request_tx(
        &mut tx,
        scope,
        "staff",
        actor_id,
        &request.idempotency_key,
        "share_quote",
    )
    .await?;
    if let Some(record) = replay_tx::<QuoteShareRecord>(
        &mut tx,
        "staff",
        actor_id,
        &request.idempotency_key,
        &request_hash,
        "share_quote",
    )
    .await?
    {
        let link = load_quote_link_tx(&mut tx, scope, quote_id, &record.grant_id).await?;
        tx.commit().await?;
        return Ok(QuoteShareCreated {
            link,
            url: None,
            replayed: true,
        });
    }
    let (grant_id, secret) = insert_quote_grant_tx(
        &mut tx,
        scope,
        actor_id,
        quote_id,
        GrantTarget {
            expected_version: request.expected_version,
            revision_id,
            snapshot_hash: &request.snapshot_hash,
            recipient_email: None,
            scope: QuoteGrantScope::View,
            channel: request.channel,
            expires_at: request.expires_at,
        },
    )
    .await?;
    record_request_tx(
        &mut tx,
        QuoteMutationRecord {
            actor_kind: "staff",
            actor_key: actor_id,
            key: &request.idempotency_key,
            request_hash: &request_hash,
            operation: "share_quote",
            quote_id,
        },
        &QuoteShareRecord {
            grant_id: grant_id.clone(),
        },
    )
    .await?;
    let link = load_quote_link_tx(&mut tx, scope, quote_id, &grant_id).await?;
    let url = public_quote_url(
        configured_app_url,
        scope.business_id,
        quote_id,
        secret.delivery_secret(),
    )?;
    tx.commit().await?;
    Ok(QuoteShareCreated {
        link,
        url: Some(url),
        replayed: false,
    })
}

/// Every link made for the quote, newest first, emailed ones included.
pub async fn list_quote_links(
    scope: &QuoteBusinessScope<'_>,
    quote_id: &str,
) -> Result<Vec<QuoteShareLinkView>, AppError> {
    let rows = sqlx::query(concat!(
        quote_link_select!(),
        " WHERE g.business_id = $1 AND g.work_item_id = $2
          ORDER BY g.created_at DESC, g.id DESC LIMIT 100"
    ))
    .bind(scope.business_id)
    .bind(quote_id)
    .fetch_all(scope.pool)
    .await?;
    rows.iter().map(quote_link_view).collect()
}

fn grant_binding(row: &sqlx::postgres::PgRow) -> Result<QuoteResourceBinding, AppError> {
    Ok(QuoteResourceBinding {
        business_id: row.try_get("business_id")?,
        quote_id: row.try_get("work_item_id")?,
        revision_id: row.try_get("revision_id")?,
        snapshot_hash: row.try_get("snapshot_hash")?,
        recipient_email: row.try_get("recipient_email")?,
        scope: match row.try_get::<String, _>("scope")?.as_str() {
            "view" => QuoteGrantScope::View,
            "approve" => QuoteGrantScope::Approve,
            _ => return Err(link_unavailable()),
        },
        expires_at: row.try_get("expires_at")?,
        revoked_at: row.try_get("revoked_at")?,
    })
}

pub async fn view_customer_quote(
    scope: &QuoteBusinessScope<'_>,
    quote_id: &str,
    raw_token: &str,
) -> Result<CustomerQuoteView, AppError> {
    let token_hash = quote_token_hash(raw_token)?;
    let row=sqlx::query("SELECT g.*,qr.revision_number,qr.issued_at,qr.public_snapshot,qr.state,qr.expires_at AS quote_expires_at,swi.version,swi.quote_revision_id,swi.status AS work_status,dr.declined_at,clock_timestamp() AS observed_at FROM quote_resource_grants g JOIN quote_revisions qr ON qr.id=g.revision_id JOIN sales_work_items swi ON swi.id=g.work_item_id LEFT JOIN quote_decline_receipts dr ON dr.revision_id=qr.id WHERE g.token_hash=$1 AND g.business_id=$2 AND g.work_item_id=$3")
        .bind(token_hash).bind(scope.business_id).bind(quote_id).fetch_optional(scope.pool).await?.ok_or_else(link_unavailable)?;
    let binding = grant_binding(&row)?;
    let observed_at: DateTime<Utc> = row.try_get("observed_at")?;
    validate_resource_binding(
        &binding,
        QuoteResourceIdentity {
            business_id: scope.business_id,
            quote_id,
            revision_id: &binding.revision_id,
            snapshot_hash: &binding.snapshot_hash,
        },
        false,
        observed_at,
    )?;
    let current_revision: String = row
        .try_get::<Option<String>, _>("quote_revision_id")?
        .ok_or_else(revision_conflict)?;
    validate_resource_binding(
        &binding,
        QuoteResourceIdentity {
            business_id: scope.business_id,
            quote_id,
            revision_id: &current_revision,
            snapshot_hash: &binding.snapshot_hash,
        },
        false,
        observed_at,
    )?;
    let quote_expires_at: DateTime<Utc> = row.try_get("quote_expires_at")?;
    if quote_expires_at <= observed_at || row.try_get::<String, _>("work_status")? == "cancelled" {
        return Err(link_unavailable());
    }
    let state = match row.try_get::<String, _>("state")?.as_str() {
        "pending" => QuoteRevisionState::Pending,
        "accepted" => QuoteRevisionState::Accepted,
        "declined" => QuoteRevisionState::Declined,
        _ => return Err(revision_conflict()),
    };
    let declined_at = row
        .try_get::<Option<DateTime<Utc>>, _>("declined_at")?
        .map(|value| value.to_rfc3339());
    let snapshot: QuotePublicSnapshot = serde_json::from_value(row.try_get("public_snapshot")?)
        .map_err(|_| AppError::internal())?;
    if snapshot.canonical_hash(scope.business_id, quote_id, &binding.revision_id)?
        != binding.snapshot_hash
    {
        return Err(AppError::internal());
    }
    let render_document = canonical_quote_document(
        quote_id,
        row.try_get("revision_number")?,
        &row.try_get::<DateTime<Utc>, _>("issued_at")?.to_rfc3339(),
        &snapshot,
    )?;
    let render_document_sha256 = render_document_sha256(&render_document)?;
    let location = crate::domain::settings::get_shop_location(scope.pool).await?;
    Ok(CustomerQuoteView {
        render_document,
        render_document_sha256,
        quote_id: quote_id.into(),
        revision_id: binding.revision_id,
        revision_number: row.try_get("revision_number")?,
        version: row.try_get("version")?,
        snapshot_hash: binding.snapshot_hash,
        state,
        expires_at: quote_expires_at.to_rfc3339(),
        can_respond: binding.scope == QuoteGrantScope::Approve,
        recipient_email: binding.recipient_email,
        snapshot,
        consent_version: APPROVAL_CONSENT_VERSION,
        consent_text: APPROVAL_CONSENT_TEXT,
        non_reserving: true,
        location,
        declined_at,
    })
}

/// The logo frozen in the revision a valid customer link is bound to. The
/// whole `view_customer_quote` grant/revision/expiry/hash check runs first;
/// the asset is then loaded by its frozen id and exact hash, never the
/// business's current logo.
/// Counts one opening of a customer quote link. Called only after
/// [`view_customer_quote`] succeeded, so logo, PDF, approve and decline
/// requests never count. Counters only advance (0136).
pub async fn count_customer_quote_view(pool: &PgPool, raw_token: &str) -> Result<(), AppError> {
    let token_hash = quote_token_hash(raw_token)?;
    sqlx::query(
        "INSERT INTO quote_grant_views (grant_id, view_count)
         SELECT id, 1 FROM quote_resource_grants WHERE token_hash = $1
         ON CONFLICT (grant_id) DO UPDATE
         SET view_count = quote_grant_views.view_count + 1,
             last_viewed_at = GREATEST(clock_timestamp(), quote_grant_views.last_viewed_at)",
    )
    .bind(token_hash)
    .execute(pool)
    .await?;
    Ok(())
}

/// One sent version of a quote for the versions list.
#[derive(Debug, Serialize)]
pub struct QuoteRevisionSummary {
    pub revision_number: i32,
    pub total: String,
    pub issued_at: String,
    pub line_count: i64,
    /// The first line's description, with how many more follow.
    pub line_summary: String,
    /// `pending`, `accepted`, `superseded`, `cancelled`, `declined`, or
    /// `expired` for a pending version whose validity ended or that staff
    /// marked expired.
    pub state: String,
    /// Customer link openings of this version.
    pub view_count: i64,
}

/// Every sent version of a quote, newest first, read from the frozen
/// revisions.
pub async fn list_quote_revisions(
    pool: &PgPool,
    quote_id: &str,
) -> Result<Vec<QuoteRevisionSummary>, AppError> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sales_work_items WHERE id=$1 AND kind IN ('quotation','sales_order'))",
    )
    .bind(quote_id)
    .fetch_one(pool)
    .await?;
    if !exists {
        return Err(AppError::not_found("Quote not found."));
    }
    let rows = sqlx::query(
        "SELECT qr.revision_number, qr.issued_at, qr.public_snapshot,
                CASE WHEN qr.state = 'pending'
                          AND LEAST(qr.expires_at, x.marked_at) <= clock_timestamp()
                     THEN 'expired' ELSE qr.state END AS shown_state,
                COALESCE((SELECT SUM(v.view_count) FROM quote_grant_views v
                          JOIN quote_resource_grants g ON g.id = v.grant_id
                          WHERE g.revision_id = qr.id), 0)::bigint AS view_count
         FROM quote_revisions qr
         LEFT JOIN quote_revision_expiries x ON x.revision_id = qr.id
         WHERE qr.work_item_id = $1
         ORDER BY qr.revision_number DESC",
    )
    .bind(quote_id)
    .fetch_all(pool)
    .await?;
    rows.iter()
        .map(|row| {
            let snapshot: QuotePublicSnapshot =
                serde_json::from_value(row.try_get("public_snapshot")?)
                    .map_err(|_| AppError::internal())?;
            let first = snapshot
                .lines
                .first()
                .map(|line| line.description.clone())
                .unwrap_or_default();
            let more = snapshot.lines.len().saturating_sub(1);
            Ok(QuoteRevisionSummary {
                revision_number: row.try_get("revision_number")?,
                total: snapshot.net.clone(),
                issued_at: row.try_get::<DateTime<Utc>, _>("issued_at")?.to_rfc3339(),
                line_count: snapshot.lines.len() as i64,
                line_summary: if more == 0 {
                    first
                } else {
                    format!("{first} and {more} more")
                },
                state: row.try_get("shown_state")?,
                view_count: row.try_get("view_count")?,
            })
        })
        .collect()
}

/// The body of `POST /api/sales-work/{id}/mark-expired`: the quote version
/// and the revision the person saw, so a newer version is never ended.
#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct QuoteMarkExpired {
    pub expected_version: i32,
    pub revision_id: String,
}

/// `POST /api/sales-work/{id}/mark-expired`: staff end a sent quote that is
/// still waiting for an answer. Records the fact, ends every customer link
/// and leaves the version's own validity date unchanged. Repeating it for
/// the same revision is a no-op; another version or revision than the one
/// sent is a `409 version_conflict`. A new version afterwards is not expired.
pub async fn mark_quote_expired(
    scope: &QuoteBusinessScope<'_>,
    actor_id: &str,
    quote_id: &str,
    request: QuoteMarkExpired,
) -> Result<(), AppError> {
    let mut tx = scope.pool.begin().await?;
    let work = sqlx::query(
        "SELECT swi.kind, swi.status, swi.version, swi.quote_revision_id, qr.state,
                x.revision_id IS NOT NULL AS already_marked
         FROM sales_work_items swi
         LEFT JOIN quote_revisions qr ON qr.id = swi.quote_revision_id AND qr.business_id = $2
         LEFT JOIN quote_revision_expiries x ON x.revision_id = qr.id
         WHERE swi.id = $1 FOR UPDATE OF swi",
    )
    .bind(quote_id)
    .bind(scope.business_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Quote not found."))?;
    let version: i32 = work.try_get("version")?;
    let revision_id: Option<String> = work.try_get("quote_revision_id")?;
    let same_revision = revision_id.as_deref() == Some(request.revision_id.as_str());
    if same_revision && work.try_get::<bool, _>("already_marked")? {
        // A retry of the same request: already done.
        tx.commit().await?;
        return Ok(());
    }
    if !same_revision || version != request.expected_version {
        return Err(AppError::version_conflict(version));
    }
    let (Some(revision_id), true, true, true) = (
        revision_id,
        work.try_get::<String, _>("kind")? == "quotation",
        work.try_get::<String, _>("status")? == "issued",
        work.try_get::<Option<String>, _>("state")?.as_deref() == Some("pending"),
    ) else {
        return Err(AppError::conflict(
            "Only a sent quote that is waiting for an answer can be marked expired.",
        ));
    };
    sqlx::query(
        "INSERT INTO quote_revision_expiries (revision_id, work_item_id, marked_by_user_id)
         VALUES ($1, $2, $3)",
    )
    .bind(&revision_id)
    .bind(quote_id)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE quote_resource_grants SET revoked_at=clock_timestamp(),revocation_reason='quotation expired' WHERE work_item_id=$1 AND revoked_at IS NULL")
        .bind(quote_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE sales_work_items SET version=version+1,updated_at=clock_timestamp() WHERE id=$1",
    )
    .bind(quote_id)
    .execute(&mut *tx)
    .await?;
    quote_audit_tx(
        &mut tx,
        Some(actor_id),
        "quote.expire",
        quote_id,
        json!({"business_id": scope.business_id, "revision_id": revision_id}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn customer_quote_logo(
    scope: &QuoteBusinessScope<'_>,
    quote_id: &str,
    raw_token: &str,
) -> Result<crate::domain::document_settings::LogoBytes, AppError> {
    let view = view_customer_quote(scope, quote_id, raw_token).await?;
    let logo = view
        .snapshot
        .issuer_presentation
        .and_then(|presentation| presentation.logo)
        .ok_or_else(|| AppError::not_found("This quote has no logo."))?;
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

pub async fn approve_customer_quote(
    scope: &QuoteBusinessScope<'_>,
    quote_id: &str,
    raw_token: &str,
    request: CustomerQuoteApprove,
    user_agent: Option<&str>,
) -> Result<QuoteApprovalReceipt, AppError> {
    let token_hash = quote_token_hash(raw_token)?;
    // This lookup exposes nothing and acquires no row lock; all binding, status,
    // revocation and expiry truth is rechecked below after the work lock.
    let grant_id:String=sqlx::query_scalar("SELECT id FROM quote_resource_grants WHERE token_hash=$1 AND business_id=$2 AND work_item_id=$3")
        .bind(&token_hash).bind(scope.business_id).bind(quote_id).fetch_optional(scope.pool).await?.ok_or_else(link_unavailable)?;
    let request_hash = hash_payload(
        &json!({"business_id":scope.business_id,"quote_id":quote_id,"operation":"customer_approve","grant_id":grant_id,"payload":request.payload_hash()?}),
    );
    let mut tx = scope.pool.begin().await?;
    lock_request_tx(
        &mut tx,
        scope,
        "customer_recipient",
        &grant_id,
        &request.idempotency_key,
        "customer_approve",
    )
    .await?;
    let work = sqlx::query(
        "SELECT kind,status,version,quote_revision_id FROM sales_work_items WHERE id=$1 FOR UPDATE",
    )
    .bind(quote_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(link_unavailable)?;
    let grant=sqlx::query("SELECT g.*,qr.state,qr.expires_at AS quote_expires_at,qr.public_snapshot,clock_timestamp() AS observed_at FROM quote_resource_grants g JOIN quote_revisions qr ON qr.id=g.revision_id WHERE g.id=$1 AND g.token_hash=$2 AND g.business_id=$3 AND g.work_item_id=$4 FOR UPDATE OF g,qr")
        .bind(&grant_id).bind(&token_hash).bind(scope.business_id).bind(quote_id).fetch_optional(&mut *tx).await?.ok_or_else(link_unavailable)?;
    let binding = grant_binding(&grant)?;
    // Proof remains mandatory before replay. Revoked/expired/scope-mismatched
    // grants cannot retrieve a receipt; a valid exact replay stays stable after
    // fulfillment while this same frozen revision remains authorized.
    request.validate(&binding)?;
    let replay_observed_at: DateTime<Utc> = grant.try_get("observed_at")?;
    // Check grant authority before resolving the current pointer: revision
    // revocation clears that pointer, but must still return uniform unavailability.
    validate_resource_binding(
        &binding,
        QuoteResourceIdentity {
            business_id: scope.business_id,
            quote_id,
            revision_id: &binding.revision_id,
            snapshot_hash: &binding.snapshot_hash,
        },
        true,
        replay_observed_at,
    )?;
    if grant.try_get::<DateTime<Utc>, _>("quote_expires_at")? <= replay_observed_at
        || work.try_get::<String, _>("status")? == "cancelled"
    {
        return Err(link_unavailable());
    }
    let replay_revision: String = work
        .try_get::<Option<String>, _>("quote_revision_id")?
        .ok_or_else(revision_conflict)?;
    validate_resource_binding(
        &binding,
        QuoteResourceIdentity {
            business_id: scope.business_id,
            quote_id,
            revision_id: &replay_revision,
            snapshot_hash: &request.snapshot_hash,
        },
        true,
        replay_observed_at,
    )?;
    if let Some(result) = replay_tx(
        &mut tx,
        "customer_recipient",
        &grant_id,
        &request.idempotency_key,
        &request_hash,
        "customer_approve",
    )
    .await?
    {
        tx.commit().await?;
        return Ok(result);
    }
    let current_revision: String = work
        .try_get::<Option<String>, _>("quote_revision_id")?
        .ok_or_else(revision_conflict)?;
    let observed_at: DateTime<Utc> = grant.try_get("observed_at")?;
    validate_resource_binding(
        &binding,
        QuoteResourceIdentity {
            business_id: scope.business_id,
            quote_id,
            revision_id: &current_revision,
            snapshot_hash: &request.snapshot_hash,
        },
        true,
        observed_at,
    )?;
    if work.try_get::<String, _>("kind")? != "quotation"
        || work.try_get::<String, _>("status")? != "issued"
        || grant.try_get::<String, _>("state")? != "pending"
        || work.try_get::<i32, _>("version")? != request.expected_version
        || grant.try_get::<DateTime<Utc>, _>("quote_expires_at")? <= observed_at
    {
        return Err(revision_conflict());
    }
    let snapshot: QuotePublicSnapshot = serde_json::from_value(grant.try_get("public_snapshot")?)
        .map_err(|_| AppError::internal())?;
    if snapshot.canonical_hash(scope.business_id, quote_id, &binding.revision_id)?
        != binding.snapshot_hash
    {
        return Err(AppError::internal());
    }
    let evidence = QuoteApprovalEvidence::customer(&grant_id, &binding, &request, user_agent)?;
    let accepted_version = crate::domain::sales_work::accept_frozen_quote_tx(
        &mut tx,
        None,
        quote_id,
        &binding.revision_id,
        request.expected_version,
    )
    .await?;
    // Recheck grant deadline after item locks/availability work too. Returning
    // an error rolls back the work CAS if the grant expired in the meantime.
    let valid:bool=sqlx::query_scalar("SELECT expires_at>clock_timestamp() AND revoked_at IS NULL FROM quote_resource_grants WHERE id=$1")
        .bind(&grant_id).fetch_one(&mut *tx).await?;
    if !valid {
        return Err(link_unavailable());
    }
    let receipt = record_approval_tx(
        &mut tx,
        scope,
        QuoteAcceptedRevision {
            quote_id,
            revision_id: &binding.revision_id,
            snapshot_hash: &binding.snapshot_hash,
            accepted_version,
        },
        &evidence,
    )
    .await?;
    record_request_tx(
        &mut tx,
        QuoteMutationRecord {
            actor_kind: "customer_recipient",
            actor_key: &grant_id,
            key: &request.idempotency_key,
            request_hash: &request_hash,
            operation: "customer_approve",
            quote_id,
        },
        &receipt,
    )
    .await?;
    tx.commit().await?;
    Ok(receipt)
}

/// Customer decline. Mirrors `approve_customer_quote` step for step: an
/// approve-scope grant, proof before replay, the work lock before revision and
/// grant locks, live clock checks after waiting and a version CAS. The work
/// item stays `issued`; only the revision becomes `declined`.
pub async fn decline_customer_quote(
    scope: &QuoteBusinessScope<'_>,
    quote_id: &str,
    raw_token: &str,
    request: CustomerQuoteDecline,
    user_agent: Option<&str>,
) -> Result<QuoteDeclineReceipt, AppError> {
    let token_hash = quote_token_hash(raw_token)?;
    let grant_id:String=sqlx::query_scalar("SELECT id FROM quote_resource_grants WHERE token_hash=$1 AND business_id=$2 AND work_item_id=$3")
        .bind(&token_hash).bind(scope.business_id).bind(quote_id).fetch_optional(scope.pool).await?.ok_or_else(link_unavailable)?;
    let request_hash = hash_payload(
        &json!({"business_id":scope.business_id,"quote_id":quote_id,"operation":"customer_decline","grant_id":grant_id,"payload":request.payload_hash()?}),
    );
    if user_agent.is_some_and(|value| value.len() > 500 || value.chars().any(char::is_control)) {
        return Err(AppError::validation(
            "Your browser could not be identified. Try again.",
        ));
    }
    let mut tx = scope.pool.begin().await?;
    lock_request_tx(
        &mut tx,
        scope,
        "customer_recipient",
        &grant_id,
        &request.idempotency_key,
        "customer_decline",
    )
    .await?;
    let work = sqlx::query(
        "SELECT kind,status,version,quote_revision_id FROM sales_work_items WHERE id=$1 FOR UPDATE",
    )
    .bind(quote_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(link_unavailable)?;
    let grant=sqlx::query("SELECT g.*,qr.state,qr.expires_at AS quote_expires_at,qr.public_snapshot,clock_timestamp() AS observed_at FROM quote_resource_grants g JOIN quote_revisions qr ON qr.id=g.revision_id WHERE g.id=$1 AND g.token_hash=$2 AND g.business_id=$3 AND g.work_item_id=$4 FOR UPDATE OF g,qr")
        .bind(&grant_id).bind(&token_hash).bind(scope.business_id).bind(quote_id).fetch_optional(&mut *tx).await?.ok_or_else(link_unavailable)?;
    let binding = grant_binding(&grant)?;
    // Proof precedes replay: revoked, expired or view-scope links cannot
    // retrieve a receipt, exactly as for approval.
    request.validate(&binding)?;
    let observed_at: DateTime<Utc> = grant.try_get("observed_at")?;
    validate_resource_binding(
        &binding,
        QuoteResourceIdentity {
            business_id: scope.business_id,
            quote_id,
            revision_id: &binding.revision_id,
            snapshot_hash: &binding.snapshot_hash,
        },
        true,
        observed_at,
    )?;
    if grant.try_get::<DateTime<Utc>, _>("quote_expires_at")? <= observed_at
        || work.try_get::<String, _>("status")? == "cancelled"
    {
        return Err(link_unavailable());
    }
    let current_revision: String = work
        .try_get::<Option<String>, _>("quote_revision_id")?
        .ok_or_else(revision_conflict)?;
    validate_resource_binding(
        &binding,
        QuoteResourceIdentity {
            business_id: scope.business_id,
            quote_id,
            revision_id: &current_revision,
            snapshot_hash: &request.snapshot_hash,
        },
        true,
        observed_at,
    )?;
    if let Some(result) = replay_tx(
        &mut tx,
        "customer_recipient",
        &grant_id,
        &request.idempotency_key,
        &request_hash,
        "customer_decline",
    )
    .await?
    {
        tx.commit().await?;
        return Ok(result);
    }
    if work.try_get::<String, _>("kind")? != "quotation"
        || work.try_get::<String, _>("status")? != "issued"
        || grant.try_get::<String, _>("state")? != "pending"
        || work.try_get::<i32, _>("version")? != request.expected_version
    {
        return Err(revision_conflict());
    }
    let snapshot: QuotePublicSnapshot = serde_json::from_value(grant.try_get("public_snapshot")?)
        .map_err(|_| AppError::internal())?;
    if snapshot.canonical_hash(scope.business_id, quote_id, &binding.revision_id)?
        != binding.snapshot_hash
    {
        return Err(AppError::internal());
    }
    let reason = request.normalized_reason()?;
    let version: i32 = sqlx::query_scalar("UPDATE sales_work_items SET version=version+1,updated_at=clock_timestamp() WHERE id=$1 AND version=$2 AND kind='quotation' AND status='issued' AND quote_revision_id=$3 RETURNING version")
        .bind(quote_id).bind(request.expected_version).bind(&binding.revision_id)
        .fetch_optional(&mut *tx).await?.ok_or_else(revision_conflict)?;
    // Live deadline recheck after the work CAS, as for approval.
    let valid:bool=sqlx::query_scalar("SELECT g.expires_at>clock_timestamp() AND g.revoked_at IS NULL AND qr.expires_at>clock_timestamp() FROM quote_resource_grants g JOIN quote_revisions qr ON qr.id=g.revision_id WHERE g.id=$1")
        .bind(&grant_id).fetch_one(&mut *tx).await?;
    if !valid {
        return Err(link_unavailable());
    }
    let declined_at: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
        .fetch_one(&mut *tx)
        .await?;
    let receipt = QuoteDeclineReceipt {
        decline_id: new_id(),
        business_id: scope.business_id.into(),
        quote_id: quote_id.into(),
        revision_id: binding.revision_id.clone(),
        snapshot_hash: binding.snapshot_hash.clone(),
        version,
        declined_at: declined_at.to_rfc3339(),
    };
    let recipient_email = binding
        .recipient_email
        .clone()
        .ok_or_else(link_unavailable)?;
    let evidence = json!({
        "actor": QuoteApprovalActor::CustomerRecipient {
            grant_id: grant_id.clone(),
            recipient_email: recipient_email.clone(),
        },
        "user_agent": user_agent,
    });
    sqlx::query("INSERT INTO quote_decline_receipts(id,business_id,work_item_id,revision_id,snapshot_hash,actor_kind,grant_id,recipient_email,reason,evidence,receipt,declined_at) VALUES($1,$2,$3,$4,$5,'customer_recipient',$6,$7,$8,$9,$10,$11)")
        .bind(&receipt.decline_id).bind(scope.business_id).bind(quote_id).bind(&binding.revision_id).bind(&binding.snapshot_hash)
        .bind(&grant_id).bind(&recipient_email).bind(&reason).bind(&evidence)
        .bind(serde_json::to_value(&receipt).map_err(|_|AppError::internal())?).bind(declined_at)
        .execute(&mut *tx).await?;
    sqlx::query("UPDATE quote_revisions SET state='declined' WHERE id=$1 AND state='pending'")
        .bind(&binding.revision_id)
        .execute(&mut *tx)
        .await?;
    quote_audit_tx(&mut tx,None,"quote.decline",quote_id,json!({"business_id":scope.business_id,"revision_id":binding.revision_id,"snapshot_hash":binding.snapshot_hash,"decline_id":receipt.decline_id,"actor":evidence["actor"],"version":version,"reason_recorded":reason.is_some()})).await?;
    record_request_tx(
        &mut tx,
        QuoteMutationRecord {
            actor_kind: "customer_recipient",
            actor_key: &grant_id,
            key: &request.idempotency_key,
            request_hash: &request_hash,
            operation: "customer_decline",
            quote_id,
        },
        &receipt,
    )
    .await?;
    tx.commit().await?;
    Ok(receipt)
}

struct QuoteAcceptedRevision<'a> {
    quote_id: &'a str,
    revision_id: &'a str,
    snapshot_hash: &'a str,
    accepted_version: i32,
}

async fn record_approval_tx(
    tx: &mut Transaction<'_, Postgres>,
    scope: &QuoteBusinessScope<'_>,
    identity: QuoteAcceptedRevision<'_>,
    evidence: &QuoteApprovalEvidence,
) -> Result<QuoteApprovalReceipt, AppError> {
    let QuoteAcceptedRevision {
        quote_id,
        revision_id,
        snapshot_hash,
        accepted_version,
    } = identity;
    let (actor_id, grant_id) = match &evidence.actor {
        QuoteApprovalActor::Staff { user_id } => (Some(user_id.as_str()), None),
        QuoteApprovalActor::CustomerRecipient { grant_id, .. } => (None, Some(grant_id.as_str())),
    };
    let accepted_at: DateTime<Utc> =
        sqlx::query_scalar("SELECT accepted_at FROM sales_work_items WHERE id=$1")
            .bind(quote_id)
            .fetch_one(&mut **tx)
            .await?;
    let receipt = QuoteApprovalReceipt {
        approval_id: new_id(),
        business_id: scope.business_id.into(),
        quote_id: quote_id.into(),
        revision_id: revision_id.into(),
        snapshot_hash: snapshot_hash.into(),
        accepted_version,
        accepted_at: accepted_at.to_rfc3339(),
        non_reserving: true,
    };
    let actor_kind = if actor_id.is_some() {
        "staff"
    } else {
        "customer_recipient"
    };
    sqlx::query("INSERT INTO quote_approval_receipts(id,business_id,work_item_id,revision_id,snapshot_hash,actor_kind,actor_user_id,grant_id,evidence,receipt,accepted_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)")
        .bind(&receipt.approval_id).bind(scope.business_id).bind(quote_id).bind(revision_id).bind(snapshot_hash).bind(actor_kind).bind(actor_id).bind(grant_id)
        .bind(serde_json::to_value(evidence).map_err(|_|AppError::internal())?).bind(serde_json::to_value(&receipt).map_err(|_|AppError::internal())?).bind(accepted_at).execute(&mut **tx).await?;
    sqlx::query("UPDATE quote_revisions SET state='accepted' WHERE id=$1")
        .bind(revision_id)
        .execute(&mut **tx)
        .await?;
    quote_audit_tx(tx,actor_id,"quote.approve",quote_id,json!({"business_id":scope.business_id,"revision_id":revision_id,"snapshot_hash":snapshot_hash,"approval_id":receipt.approval_id,"actor":evidence.actor,"version":accepted_version,"non_reserving":true})).await?;
    Ok(receipt)
}

pub async fn revise_quote(
    scope: &QuoteBusinessScope<'_>,
    actor_id: &str,
    quote_id: &str,
    request: QuoteRevisionMutation,
) -> Result<QuoteRevisionMutationResult, AppError> {
    let reason = request.reason.trim();
    if reason.is_empty() || reason.chars().count() > 1000 || reason.chars().any(char::is_control) {
        return Err(AppError::validation(
            "Enter a reason of up to 1000 characters.",
        ));
    }
    let request_hash = hash_payload(
        &json!({"business_id":scope.business_id,"quote_id":quote_id,"operation":"revise","actor_id":actor_id,"expected_version":request.expected_version,"revision_id":request.revision_id,"snapshot_hash":request.snapshot_hash,"reason":reason}),
    );
    let mut tx = scope.pool.begin().await?;
    recheck_quote_staff_actor_tx(&mut tx, actor_id).await?;
    lock_request_tx(
        &mut tx,
        scope,
        "staff",
        actor_id,
        &request.idempotency_key,
        "revise",
    )
    .await?;
    if let Some(result) = replay_tx(
        &mut tx,
        "staff",
        actor_id,
        &request.idempotency_key,
        &request_hash,
        "revise",
    )
    .await?
    {
        tx.commit().await?;
        return Ok(result);
    }
    sqlx::query("SELECT id FROM sales_work_items WHERE id=$1 FOR UPDATE")
        .bind(quote_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Quote not found."))?;
    let row=sqlx::query("SELECT swi.kind,swi.status,swi.version,swi.quote_revision_id,qr.snapshot_hash,qr.state FROM sales_work_items swi JOIN quote_revisions qr ON qr.id=swi.quote_revision_id WHERE swi.id=$1 AND qr.business_id=$2 FOR UPDATE OF swi,qr")
        .bind(quote_id).bind(scope.business_id).fetch_optional(&mut *tx).await?.ok_or_else(||AppError::not_found("This quote version was not found. Reload the quote."))?;
    let from_state: String = row.try_get("state")?;
    if row.try_get::<i32, _>("version")? != request.expected_version
        || row.try_get::<String, _>("kind")? != "quotation"
        || row.try_get::<String, _>("status")? != "issued"
        || !matches!(from_state.as_str(), "pending" | "declined")
        || row.try_get::<String, _>("quote_revision_id")? != request.revision_id
        || row.try_get::<String, _>("snapshot_hash")? != request.snapshot_hash
    {
        return Err(revision_conflict());
    }
    sqlx::query("UPDATE quote_resource_grants SET revoked_at=clock_timestamp(),revocation_reason='quotation revised' WHERE revision_id=$1 AND revoked_at IS NULL")
        .bind(&request.revision_id).execute(&mut *tx).await?;
    // A declined revision keeps its terminal state and decline evidence.
    if from_state == "pending" {
        sqlx::query("UPDATE quote_revisions SET state='superseded' WHERE id=$1")
            .bind(&request.revision_id)
            .execute(&mut *tx)
            .await?;
    }
    // A Valid until day that has already ended (23:59 shop time, the same
    // expiry issue uses) is cleared, so the reopened draft follows the
    // business's default validity instead of a past day.
    sqlx::query("UPDATE sales_work_items SET status='draft',quote_revision_id=NULL,version=version+1,updated_at=clock_timestamp(),valid_until=CASE WHEN (valid_until + time '23:59') AT TIME ZONE business_time_zone() <= clock_timestamp() THEN NULL ELSE valid_until END WHERE id=$1").bind(quote_id).execute(&mut *tx).await?;
    let result = QuoteRevisionMutationResult {
        quote_id: quote_id.into(),
        revision_id: request.revision_id.clone(),
        version: request.expected_version + 1,
        status: "draft".into(),
    };
    quote_audit_tx(&mut tx,Some(actor_id),"quote.revise",quote_id,json!({"business_id":scope.business_id,"revision_id":request.revision_id,"snapshot_hash":request.snapshot_hash,"reason":reason,"version":result.version,"from_state":from_state,"acceptance_required_again":true})).await?;
    record_request_tx(
        &mut tx,
        QuoteMutationRecord {
            actor_kind: "staff",
            actor_key: actor_id,
            key: &request.idempotency_key,
            request_hash: &request_hash,
            operation: "revise",
            quote_id,
        },
        &result,
    )
    .await?;
    tx.commit().await?;
    Ok(result)
}

/// Existing cancellation owns the work lock. Keep external revision/grants in
/// that same transaction, while preserving existing reservation release logic.
pub async fn cancel_pending_revision_tx(
    tx: &mut Transaction<'_, Postgres>,
    quote_id: &str,
) -> Result<(), AppError> {
    sqlx::query("UPDATE quote_resource_grants SET revoked_at=clock_timestamp(),revocation_reason='quotation cancelled' WHERE work_item_id=$1 AND revoked_at IS NULL")
        .bind(quote_id).execute(&mut **tx).await?;
    sqlx::query(
        "UPDATE quote_revisions SET state='cancelled' WHERE work_item_id=$1 AND state='pending'",
    )
    .bind(quote_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct StaffQuoteApprove {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub revision_id: String,
    pub snapshot_hash: String,
    pub reason: String,
}

pub async fn approve_staff_quote(
    scope: &QuoteBusinessScope<'_>,
    actor_id: &str,
    quote_id: &str,
    request: StaffQuoteApprove,
) -> Result<QuoteApprovalReceipt, AppError> {
    let reason = request.reason.trim();
    if reason.is_empty() || reason.chars().count() > 1000 || reason.chars().any(char::is_control) {
        return Err(AppError::validation(
            "Enter a reason of up to 1000 characters.",
        ));
    }
    let request_hash = hash_payload(
        &json!({"business_id":scope.business_id,"actor_id":actor_id,"quote_id":quote_id,"operation":"staff_approve","expected_version":request.expected_version,"revision_id":request.revision_id,"snapshot_hash":request.snapshot_hash,"reason":reason}),
    );
    let mut tx = scope.pool.begin().await?;
    recheck_quote_staff_actor_tx(&mut tx, actor_id).await?;
    lock_request_tx(
        &mut tx,
        scope,
        "staff",
        actor_id,
        &request.idempotency_key,
        "staff_approve",
    )
    .await?;
    if let Some(result) = replay_tx(
        &mut tx,
        "staff",
        actor_id,
        &request.idempotency_key,
        &request_hash,
        "staff_approve",
    )
    .await?
    {
        tx.commit().await?;
        return Ok(result);
    }
    let work = sqlx::query(
        "SELECT kind,status,version,quote_revision_id FROM sales_work_items WHERE id=$1 FOR UPDATE",
    )
    .bind(quote_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Quote not found."))?;
    let revision=sqlx::query("SELECT snapshot_hash,state,LEAST(expires_at,(SELECT x.marked_at FROM quote_revision_expiries x WHERE x.revision_id=quote_revisions.id)) AS expires_at,clock_timestamp() AS observed_at FROM quote_revisions WHERE id=$1 AND work_item_id=$2 AND business_id=$3 FOR UPDATE")
        .bind(&request.revision_id).bind(quote_id).bind(scope.business_id).fetch_optional(&mut *tx).await?.ok_or_else(||AppError::not_found("This quote version was not found. Reload the quote."))?;
    if work
        .try_get::<Option<String>, _>("quote_revision_id")?
        .as_deref()
        != Some(request.revision_id.as_str())
        || work.try_get::<i32, _>("version")? != request.expected_version
        || work.try_get::<String, _>("kind")? != "quotation"
        || work.try_get::<String, _>("status")? != "issued"
        || revision.try_get::<String, _>("state")? != "pending"
        || revision.try_get::<String, _>("snapshot_hash")? != request.snapshot_hash
        || revision.try_get::<DateTime<Utc>, _>("expires_at")?
            <= revision.try_get::<DateTime<Utc>, _>("observed_at")?
    {
        return Err(revision_conflict());
    }
    let evidence = QuoteApprovalEvidence {
        actor: QuoteApprovalActor::Staff {
            user_id: actor_id.into(),
        },
        signer_name: String::new(),
        consent_version: "staff-frozen-quote-approval-v1".into(),
        consent_text: reason.into(),
        user_agent: None,
    };
    let accepted_version = crate::domain::sales_work::accept_frozen_quote_tx(
        &mut tx,
        Some(actor_id),
        quote_id,
        &request.revision_id,
        request.expected_version,
    )
    .await?;
    let receipt = record_approval_tx(
        &mut tx,
        scope,
        QuoteAcceptedRevision {
            quote_id,
            revision_id: &request.revision_id,
            snapshot_hash: &request.snapshot_hash,
            accepted_version,
        },
        &evidence,
    )
    .await?;
    record_request_tx(
        &mut tx,
        QuoteMutationRecord {
            actor_kind: "staff",
            actor_key: actor_id,
            key: &request.idempotency_key,
            request_hash: &request_hash,
            operation: "staff_approve",
            quote_id,
        },
        &receipt,
    )
    .await?;
    tx.commit().await?;
    Ok(receipt)
}

pub async fn revoke_quote_grant(
    scope: &QuoteBusinessScope<'_>,
    actor_id: &str,
    quote_id: &str,
    grant_id: &str,
    request: QuoteRevisionMutation,
) -> Result<QuoteRevisionMutationResult, AppError> {
    let reason = request.reason.trim();
    if reason.is_empty() || reason.chars().count() > 1000 || reason.chars().any(char::is_control) {
        return Err(AppError::validation(
            "Enter a reason of up to 1000 characters.",
        ));
    }
    let request_hash = hash_payload(
        &json!({"business_id":scope.business_id,"actor_id":actor_id,"quote_id":quote_id,"grant_id":grant_id,"operation":"revoke_grant","expected_version":request.expected_version,"revision_id":request.revision_id,"snapshot_hash":request.snapshot_hash,"reason":reason}),
    );
    let mut tx = scope.pool.begin().await?;
    recheck_quote_staff_actor_tx(&mut tx, actor_id).await?;
    lock_request_tx(
        &mut tx,
        scope,
        "staff",
        actor_id,
        &request.idempotency_key,
        "revoke_grant",
    )
    .await?;
    if let Some(result) = replay_tx(
        &mut tx,
        "staff",
        actor_id,
        &request.idempotency_key,
        &request_hash,
        "revoke_grant",
    )
    .await?
    {
        tx.commit().await?;
        return Ok(result);
    }
    let work = sqlx::query(
        "SELECT status,version,quote_revision_id FROM sales_work_items WHERE id=$1 FOR UPDATE",
    )
    .bind(quote_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Quote not found."))?;
    let grant=sqlx::query("SELECT revision_id,snapshot_hash,revoked_at FROM quote_resource_grants WHERE id=$1 AND business_id=$2 AND work_item_id=$3 FOR UPDATE")
        .bind(grant_id).bind(scope.business_id).bind(quote_id).fetch_optional(&mut *tx).await?.ok_or_else(||AppError::not_found("Quote link not found."))?;
    if work.try_get::<i32, _>("version")? != request.expected_version
        || work
            .try_get::<Option<String>, _>("quote_revision_id")?
            .as_deref()
            != Some(request.revision_id.as_str())
        || grant.try_get::<String, _>("revision_id")? != request.revision_id
        || grant.try_get::<String, _>("snapshot_hash")? != request.snapshot_hash
    {
        return Err(revision_conflict());
    }
    if grant
        .try_get::<Option<DateTime<Utc>>, _>("revoked_at")?
        .is_none()
    {
        sqlx::query("UPDATE quote_resource_grants SET revoked_at=clock_timestamp(),revocation_reason=$2 WHERE id=$1").bind(grant_id).bind(reason).execute(&mut *tx).await?;
        sqlx::query("UPDATE sales_work_items SET version=version+1,updated_at=clock_timestamp() WHERE id=$1").bind(quote_id).execute(&mut *tx).await?;
        quote_audit_tx(&mut tx,Some(actor_id),"quote.grant.revoke",quote_id,json!({"business_id":scope.business_id,"grant_id":grant_id,"revision_id":request.revision_id,"reason":reason,"version":request.expected_version+1})).await?;
    }
    let version: i32 = sqlx::query_scalar("SELECT version FROM sales_work_items WHERE id=$1")
        .bind(quote_id)
        .fetch_one(&mut *tx)
        .await?;
    let result = QuoteRevisionMutationResult {
        quote_id: quote_id.into(),
        revision_id: request.revision_id.clone(),
        version,
        status: work.try_get("status")?,
    };
    record_request_tx(
        &mut tx,
        QuoteMutationRecord {
            actor_kind: "staff",
            actor_key: actor_id,
            key: &request.idempotency_key,
            request_hash: &request_hash,
            operation: "revoke_grant",
            quote_id,
        },
        &result,
    )
    .await?;
    tx.commit().await?;
    Ok(result)
}

/// S5 DispatchGuard calls this with a pinned business and recipient snapshot,
/// then commits its dispatch marker in the same transaction. No network I/O.
pub async fn quote_delivery_eligible_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    quote_id: &str,
    revision_id: &str,
    snapshot_hash: &str,
    grant_id: &str,
    recipient_email: &str,
) -> Result<bool, AppError> {
    let work = sqlx::query(
        "SELECT kind,status,quote_revision_id FROM sales_work_items WHERE id=$1 FOR UPDATE",
    )
    .bind(quote_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(work) = work else {
        return Ok(false);
    };
    if work.try_get::<String, _>("kind")? != "quotation"
        || work.try_get::<String, _>("status")? != "issued"
        || work
            .try_get::<Option<String>, _>("quote_revision_id")?
            .as_deref()
            != Some(revision_id)
    {
        return Ok(false);
    }
    let eligible:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM quote_resource_grants g JOIN quote_revisions qr ON qr.id=g.revision_id WHERE g.id=$1 AND g.business_id=$2 AND g.work_item_id=$3 AND g.revision_id=$4 AND g.snapshot_hash=$5 AND g.recipient_email=$6 AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND qr.state='pending' AND qr.expires_at>clock_timestamp())")
        .bind(grant_id).bind(business_id).bind(quote_id).bind(revision_id).bind(snapshot_hash).bind(normalize_recipient(recipient_email)?).fetch_one(&mut **tx).await?;
    Ok(eligible)
}

pub async fn recheck_quote_staff_actor_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
) -> Result<(), AppError> {
    let row = sqlx::query("SELECT role,is_active FROM users WHERE id=$1 FOR SHARE")
        .bind(actor_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(AppError::forbidden)?;
    if !row.try_get::<bool, _>("is_active")?
        || !matches!(
            row.try_get::<String, _>("role")?.as_str(),
            "owner" | "accountant" | "cashier"
        )
    {
        return Err(AppError::forbidden());
    }
    Ok(())
}

pub async fn get_current_quote_revision(
    scope: &QuoteBusinessScope<'_>,
    quote_id: &str,
) -> Result<QuoteRevisionView, AppError> {
    let mut tx = scope.pool.begin().await?;
    let result = get_current_quote_revision_tx(&mut tx, scope, quote_id).await?;
    tx.commit().await?;
    Ok(result)
}

pub async fn get_current_quote_revision_tx(
    tx: &mut Transaction<'_, Postgres>,
    scope: &QuoteBusinessScope<'_>,
    quote_id: &str,
) -> Result<QuoteRevisionView, AppError> {
    sqlx::query("SELECT id FROM sales_work_items WHERE id=$1 FOR UPDATE")
        .bind(quote_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::not_found("Quote not found."))?;
    let row=sqlx::query("SELECT qr.*,swi.version,dr.declined_at AS decline_declined_at,dr.reason AS decline_reason,dr.recipient_email AS decline_recipient_email FROM quote_revisions qr JOIN sales_work_items swi ON swi.quote_revision_id=qr.id LEFT JOIN quote_decline_receipts dr ON dr.revision_id=qr.id WHERE swi.id=$1 AND qr.business_id=$2")
        .bind(quote_id).bind(scope.business_id).fetch_optional(&mut **tx).await?.ok_or_else(||AppError::not_found("This quote version was not found. Reload the quote."))?;
    quote_revision_view(scope.business_id, quote_id, &row)
}

/// Staff history/export reads one immutable revision even after reopening,
/// cancellation or fulfillment. A work ID is never treated as a ledger ID.
pub async fn get_quote_revision_tx(
    tx: &mut Transaction<'_, Postgres>,
    scope: &QuoteBusinessScope<'_>,
    quote_id: &str,
    revision_id: &str,
) -> Result<QuoteRevisionView, AppError> {
    let row = sqlx::query("SELECT qr.*,swi.version,dr.declined_at AS decline_declined_at,dr.reason AS decline_reason,dr.recipient_email AS decline_recipient_email FROM quote_revisions qr JOIN sales_work_items swi ON swi.id=qr.work_item_id LEFT JOIN quote_decline_receipts dr ON dr.revision_id=qr.id WHERE qr.business_id=$1 AND qr.work_item_id=$2 AND qr.id=$3")
        .bind(scope.business_id).bind(quote_id).bind(revision_id)
        .fetch_optional(&mut **tx).await?
        .ok_or_else(|| AppError::not_found("This quote version was not found. Reload the quote."))?;
    quote_revision_view(scope.business_id, quote_id, &row)
}

fn quote_revision_view(
    business_id: &str,
    quote_id: &str,
    row: &sqlx::postgres::PgRow,
) -> Result<QuoteRevisionView, AppError> {
    let snapshot: QuotePublicSnapshot = serde_json::from_value(row.try_get("public_snapshot")?)
        .map_err(|_| AppError::internal())?;
    let revision_id: String = row.try_get("id")?;
    let snapshot_hash: String = row.try_get("snapshot_hash")?;
    if snapshot.canonical_hash(business_id, quote_id, &revision_id)? != snapshot_hash {
        return Err(AppError::internal());
    }
    let state =
        parse_revision_state(&row.try_get::<String, _>("state")?).ok_or_else(AppError::internal)?;
    let decline = match row.try_get::<Option<DateTime<Utc>>, _>("decline_declined_at")? {
        Some(declined_at) => Some(QuoteDeclineView {
            declined_at: declined_at.to_rfc3339(),
            reason: row.try_get("decline_reason")?,
            recipient_email: row
                .try_get::<Option<String>, _>("decline_recipient_email")?
                .ok_or_else(AppError::internal)?,
        }),
        None => None,
    };
    let render_document = canonical_quote_document(
        quote_id,
        row.try_get("revision_number")?,
        &row.try_get::<DateTime<Utc>, _>("issued_at")?.to_rfc3339(),
        &snapshot,
    )?;
    let render_document_sha256 = render_document_sha256(&render_document)?;
    Ok(QuoteRevisionView {
        render_document,
        render_document_sha256,
        quote_id: quote_id.into(),
        revision_id,
        revision_number: row.try_get("revision_number")?,
        version: row.try_get("version")?,
        snapshot_hash,
        expires_at: row.try_get::<DateTime<Utc>, _>("expires_at")?.to_rfc3339(),
        issued_at: row.try_get::<DateTime<Utc>, _>("issued_at")?.to_rfc3339(),
        state,
        snapshot,
        non_reserving: true,
        decline,
    })
}

/// Narrow internal S2 boundary. Caller holds the existing work row before
/// entering posting's location/credit/pricing locks. Direct and legacy orders
/// return None; a sent quote must have its exact immutable acceptance receipt.
/// These facts are server-loaded, never a SaleRequest/customer override.
pub struct AcceptedQuoteCommercialFacts {
    pub business_id: String,
    pub quote_id: String,
    pub revision_id: String,
    pub snapshot_hash: String,
    pub render_document: RenderDocument,
    pub offered_terms: Option<String>,
    pub customer_reference: Option<String>,
}

pub async fn load_accepted_quote_commercial_facts_tx(
    tx: &mut Transaction<'_, Postgres>,
    quote_id: &str,
) -> Result<Option<AcceptedQuoteCommercialFacts>, AppError> {
    let work = sqlx::query(
        "SELECT kind,status,quote_revision_id FROM sales_work_items WHERE id=$1 FOR UPDATE",
    )
    .bind(quote_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Sales order not found."))?;
    let Some(revision_id): Option<String> = work.try_get("quote_revision_id")? else {
        return Ok(None);
    };
    if work.try_get::<String, _>("kind")? != "sales_order"
        || !matches!(
            work.try_get::<String, _>("status")?.as_str(),
            "accepted" | "partially_fulfilled" | "fulfilled"
        )
    {
        return Err(revision_conflict());
    }
    let row = sqlx::query("SELECT qr.* FROM quote_revisions qr JOIN quote_approval_receipts ar ON ar.revision_id=qr.id AND ar.business_id=qr.business_id AND ar.work_item_id=qr.work_item_id AND ar.snapshot_hash=qr.snapshot_hash WHERE qr.id=$1 AND qr.work_item_id=$2 AND qr.state='accepted' FOR SHARE OF qr")
        .bind(&revision_id).bind(quote_id).fetch_optional(&mut **tx).await?.ok_or_else(AppError::internal)?;
    let business_id: String = row.try_get("business_id")?;
    let snapshot_hash: String = row.try_get("snapshot_hash")?;
    let snapshot: QuotePublicSnapshot = serde_json::from_value(row.try_get("public_snapshot")?)
        .map_err(|_| AppError::internal())?;
    if snapshot.canonical_hash(&business_id, quote_id, &revision_id)? != snapshot_hash {
        return Err(AppError::internal());
    }
    let render_document = canonical_quote_document(
        quote_id,
        row.try_get("revision_number")?,
        &row.try_get::<DateTime<Utc>, _>("issued_at")?.to_rfc3339(),
        &snapshot,
    )?;
    Ok(Some(AcceptedQuoteCommercialFacts {
        business_id,
        quote_id: quote_id.into(),
        revision_id,
        snapshot_hash,
        render_document,
        offered_terms: snapshot.terms,
        customer_reference: snapshot.customer_reference,
    }))
}

pub async fn lock_staff_send_tx(
    tx: &mut Transaction<'_, Postgres>,
    scope: &QuoteBusinessScope<'_>,
    actor_id: &str,
    key: &str,
) -> Result<(), AppError> {
    recheck_quote_staff_actor_tx(tx, actor_id).await?;
    lock_request_tx(tx, scope, "staff", actor_id, key, "send_quote").await
}

pub async fn replay_staff_send_tx<T: serde::de::DeserializeOwned>(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    key: &str,
    hash: &str,
) -> Result<Option<T>, AppError> {
    replay_tx(tx, "staff", actor_id, key, hash, "send_quote").await
}

pub async fn record_staff_send_tx<T: Serialize>(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    key: &str,
    hash: &str,
    quote_id: &str,
    result: &T,
) -> Result<(), AppError> {
    record_request_tx(
        tx,
        QuoteMutationRecord {
            actor_kind: "staff",
            actor_key: actor_id,
            key,
            request_hash: hash,
            operation: "send_quote",
            quote_id,
        },
        result,
    )
    .await
}
#[cfg(test)]
#[path = "../live_tests_quote_approval.rs"]
pub(crate) mod tests;

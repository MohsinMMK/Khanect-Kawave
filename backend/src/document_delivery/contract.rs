use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Debug, thiserror::Error)]
pub enum DeliveryError {
    #[error("invalid delivery input: {0}")]
    Validation(&'static str),
    #[error("delivery not found")]
    NotFound,
    #[error("delivery permission denied")]
    Forbidden,
    #[error("idempotency key reused with changed input")]
    IdempotencyMismatch,
    #[error("document or delivery version changed")]
    VersionConflict,
    #[error("worker lease is stale")]
    StaleLease,
    #[error("attachment integrity check failed")]
    Integrity,
    #[error("renderer unavailable or failed")]
    Render,
    #[error("artifact storage unavailable")]
    Storage,
    #[error("transport unavailable")]
    Transport,
    #[error("database operation failed")]
    Database(#[from] sqlx::Error),
    /// The shop's plan leaves emailing off or its daily emails are used.
    #[error("plan limit: {}", .0.code)]
    Plan(crate::error::AppError),
}

pub type DeliveryResult<T> = Result<T, DeliveryError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Template {
    Simple,
    Detailed,
}
impl Template {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Simple => "simple",
            Self::Detailed => "detailed",
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Paper {
    A4,
    A5,
    Thermal,
}
impl Paper {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::A4 => "a4",
            Self::A5 => "a5",
            Self::Thermal => "thermal",
        }
    }
}

/// Display-only adapter from S2's frozen canonical DTO. All amounts are
/// supplied strings: this module never multiplies, allocates or rounds money.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RenderSnapshot {
    pub business_id: String,
    pub document_id: String,
    pub snapshot_version: i32,
    pub snapshot_checksum: String,
    pub identity_provenance: String,
    pub document_number: String,
    pub document_label: String,
    pub counterparty_label: String,
    pub document_state: String,
    pub issued_on: String,
    pub currency: String,
    pub business_name: String,
    pub business_identity: Vec<String>,
    pub customer_name: Option<String>,
    pub customer_identity: Vec<String>,
    pub references: Vec<DisplayFact>,
    pub terms: Vec<DisplayFact>,
    pub lines: Vec<RenderLine>,
    pub totals: Vec<DisplayFact>,
    pub payment_at_posting: Vec<DisplayFact>,
    pub customer_note: Option<String>,
    /// Frozen effective date; None keeps historical JSON/input hashes unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transaction_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transaction_date_source: Option<String>,
    /// Frozen business presentation (0079): logo reference, payment details,
    /// footer, return policy and the Simple-receipt reference/notes flag.
    /// None keeps historical JSON/input hashes unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issuer_presentation:
        Option<crate::domain::ledger::document_snapshot::RenderIssuerPresentation>,
    /// Frozen café sale facts (0120): order number, how it was served, table
    /// and guests. Empty keeps historical JSON/input hashes unchanged.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub service: Vec<DisplayFact>,
    /// Frozen title and look (0136). A snapshot with a look renders with
    /// template version 2; without one, exactly as version 1. None keeps
    /// historical JSON/input hashes unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub appearance: Option<crate::domain::document_appearance::DocumentAppearance>,
    /// Who signs a quote for the shop (version 2 quotes only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prepared_by: Option<String>,
    /// Version 2 lead line: `value` is the frozen total, `label` the shop
    /// date text after it (`due 9 Jan 2027`, `valid until 17 Dec 2026`),
    /// empty when there is none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub headline: Option<DisplayFact>,
    /// Version 2 meta rows (number, issued, due or valid until).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub meta: Vec<DisplayFact>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DisplayFact {
    pub label: String,
    pub value: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RenderLine {
    pub description: String,
    pub identity: Vec<String>,
    pub quantity: String,
    pub unit_price: String,
    pub amount: String,
    /// Display text of a frozen staff line discount (0081), e.g. `10.00 (10.00%)`.
    /// None keeps historical JSON/input hashes unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discount: Option<String>,
}

/// `2027-01-09` as `9 Jan 2027`; any other text is returned unchanged.
pub fn display_day(day: &str) -> String {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .map(|date| date.format("%-d %b %Y").to_string())
        .unwrap_or_else(|_| day.to_owned())
}

pub fn safe_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}
pub fn checksum(value: &[u8]) -> String {
    hex::encode(Sha256::digest(value))
}
pub fn valid_checksum(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
impl RenderSnapshot {
    pub fn validate(&self) -> DeliveryResult<()> {
        if !safe_id(&self.business_id)
            || !safe_id(&self.document_id)
            || self.snapshot_version < 0
            || !valid_checksum(&self.snapshot_checksum)
        {
            return Err(DeliveryError::Validation("snapshot identity"));
        }
        if !crate::locale::is_currency_code(&self.currency)
            || self.document_number.is_empty()
            || self.business_name.is_empty()
            || self.lines.len() > crate::domain::ledger::document_snapshot::MAX_DOCUMENT_LINES
        {
            return Err(DeliveryError::Validation("snapshot scope"));
        }
        match (
            self.transaction_date.as_deref(),
            self.transaction_date_source.as_deref(),
        ) {
            (None, None) => {}
            (Some(date), Some("explicit" | "server_today")) => {
                let parsed = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
                    .map_err(|_| DeliveryError::Validation("transaction date"))?;
                if date.len() != 10 || parsed.format("%Y-%m-%d").to_string() != date {
                    return Err(DeliveryError::Validation("transaction date"));
                }
                if self.snapshot_version == 0 || self.document_label == "Quotation" {
                    return Err(DeliveryError::Validation("transaction date scope"));
                }
            }
            _ => return Err(DeliveryError::Validation("transaction date provenance")),
        }
        if let Some(presentation) = &self.issuer_presentation {
            presentation.validate().map_err(DeliveryError::Validation)?;
        }
        if self
            .appearance
            .as_ref()
            .is_some_and(|look| look.validate().is_err())
            || (self.appearance.is_none()
                && (self.prepared_by.is_some() || self.headline.is_some() || !self.meta.is_empty()))
        {
            return Err(DeliveryError::Validation("snapshot look"));
        }
        let bytes =
            serde_json::to_vec(self).map_err(|_| DeliveryError::Validation("snapshot encoding"))?;
        if bytes.len() > 2_000_000 {
            return Err(DeliveryError::Validation("snapshot too large"));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ArtifactSelection {
    pub template: Template,
    pub template_version: i32,
    pub paper: Paper,
}
impl ArtifactSelection {
    pub fn validate(&self) -> DeliveryResult<()> {
        if !matches!(self.template_version, 1 | 2) {
            return Err(DeliveryError::Validation("unsupported template version"));
        }
        Ok(())
    }

    /// The template version is the snapshot's, never the caller's: 2 for a
    /// snapshot with a frozen look (0136), otherwise 1.
    pub fn for_snapshot(&self, snapshot: &RenderSnapshot) -> Self {
        Self {
            template_version: if snapshot.appearance.is_some() { 2 } else { 1 },
            ..self.clone()
        }
    }
}
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RecipientSnapshot {
    pub email: String,
    pub display_name: Option<String>,
}
impl std::fmt::Debug for RecipientSnapshot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RecipientSnapshot([redacted])")
    }
}
impl RecipientSnapshot {
    pub fn validate(&self) -> DeliveryResult<()> {
        let email = &self.email;
        let mut parts = email.split('@');
        let local = parts.next().unwrap_or_default();
        let domain = parts.next().unwrap_or_default();
        if email.len() > 254
            || local.is_empty()
            || local.len() > 64
            || domain.is_empty()
            || !domain.contains('.')
            || parts.next().is_some()
            || !email.is_ascii()
            || email.bytes().any(|c| {
                c.is_ascii_whitespace() || c.is_ascii_control() || b"<>,;\"\\".contains(&c)
            })
            || domain.starts_with('.')
            || domain.ends_with('.')
        {
            return Err(DeliveryError::Validation("recipient email"));
        }
        if self
            .display_name
            .as_ref()
            .is_some_and(|s| s.len() > 256 || s.chars().any(char::is_control))
        {
            return Err(DeliveryError::Validation("recipient name"));
        }
        Ok(())
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtifactRequest {
    pub expected_snapshot_version: i32,
    pub selection: ArtifactSelection,
    pub idempotency_key: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeliveryRequest {
    pub expected_snapshot_version: i32,
    pub selection: ArtifactSelection,
    pub recipient: RecipientSnapshot,
    pub idempotency_key: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RetryRequest {
    pub expected_delivery_version: i32,
    pub idempotency_key: String,
    pub reason: String,
}

/// Encrypted payload is sealed by S1 with job/business/document/revision
/// binding. Raw approval tokens must never enter this DTO or a DB/log field.
#[derive(Clone)]
pub struct SealedNotification {
    pub delivery_id: String,
    pub envelope: String,
    pub grant_id: String,
    pub revision: i32,
}
impl std::fmt::Debug for SealedNotification {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SealedNotification([redacted])")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeliveryStatus {
    Queued,
    Rendering,
    Ready,
    Dispatching,
    ProviderAccepted,
    DeliveredConfirmed,
    Bounced,
    Retry,
    Failed,
    Uncertain,
    Suppressed,
}
impl DeliveryStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Rendering => "rendering",
            Self::Ready => "ready",
            Self::Dispatching => "dispatching",
            Self::ProviderAccepted => "provider_accepted",
            Self::DeliveredConfirmed => "delivered_confirmed",
            Self::Bounced => "bounced",
            Self::Retry => "retry",
            Self::Failed => "failed",
            Self::Uncertain => "uncertain",
            Self::Suppressed => "suppressed",
        }
    }
    pub fn parse(value: &str) -> DeliveryResult<Self> {
        match value {
            "queued" => Ok(Self::Queued),
            "rendering" => Ok(Self::Rendering),
            "ready" => Ok(Self::Ready),
            "dispatching" => Ok(Self::Dispatching),
            "provider_accepted" => Ok(Self::ProviderAccepted),
            "delivered_confirmed" => Ok(Self::DeliveredConfirmed),
            "bounced" => Ok(Self::Bounced),
            "retry" => Ok(Self::Retry),
            "failed" => Ok(Self::Failed),
            "uncertain" => Ok(Self::Uncertain),
            "suppressed" => Ok(Self::Suppressed),
            _ => Err(DeliveryError::Integrity),
        }
    }
    pub fn can_retry(self) -> bool {
        matches!(self, Self::Retry | Self::Failed)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ArtifactView {
    pub id: String,
    pub document_id: String,
    pub snapshot_version: i32,
    pub snapshot_checksum: String,
    pub selection: ArtifactSelection,
    pub pdf_checksum: String,
    pub byte_length: i64,
    pub created_at: DateTime<Utc>,
}
#[derive(Debug, Clone, Serialize)]
pub struct DeliveryView {
    pub id: String,
    pub document_id: String,
    pub snapshot_version: i32,
    pub snapshot_checksum: String,
    pub artifact_id: Option<String>,
    pub recipient: RecipientSnapshot,
    pub version: i32,
    pub status: DeliveryStatus,
    pub attempts: i32,
    pub max_attempts: i32,
    pub retry_at: Option<DateTime<Utc>>,
    pub provider_message_id: Option<String>,
    pub provider_accepted_at: Option<DateTime<Utc>>,
    pub delivered_confirmed_at: Option<DateTime<Utc>>,
    pub local_captured_at: Option<DateTime<Utc>>,
    pub last_error_code: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

pub fn validate_key(key: &str) -> DeliveryResult<()> {
    let normalized = key.trim();
    if normalized.is_empty() || normalized.len() > 80 || normalized.chars().any(char::is_control) {
        return Err(DeliveryError::Validation("idempotency key"));
    }
    Ok(())
}

pub fn request_hash<T: Serialize>(value: &T) -> DeliveryResult<String> {
    Ok(checksum(&serde_json::to_vec(value).map_err(|_| {
        DeliveryError::Validation("request encoding")
    })?))
}
pub fn backoff_seconds(attempts: i32) -> i64 {
    (30_i64 << attempts.clamp(0, 7)).min(3600)
}

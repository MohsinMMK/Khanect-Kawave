//! Lane B: reusable secure transactional-email component.
//!
//! Sealed outbox: callers enqueue inside their own transaction (full
//! message sealed under the separately configured AEAD key; the DB never
//! holds plaintext links/tokens/bodies). A bounded leased dispatcher
//! decrypts in memory, verifies binding, enforces durable quota, sends,
//! and purges secrets on terminal paths. No auth/tenancy/signup semantics.
//!
//! Wiring for next lane (identity lifecycle):
//! - [`EmailConfig::from_env`] + [`validate`] gate startup; [`require_key`]
//!   supplies the sealing key; [`can_send`] never claims send when closed.
//! - [`new_capability_token`] mints the raw fragment capability; caller
//!   renders bodies, then [`enqueue_email`] seals + inserts in-caller-tx.
//! - [`drain_once`] claims (lease owner + version), reserves durable
//!   quota, sends via the configured [`EmailTransport`], acks with lease
//!   proof. [`LeaseClaim`] exposes the same primitives for custom loops.
//! - [`build_fragment_link`] renders future setup/invite/reset links.
//!
//! [`validate`]: EmailConfig::validate
//! [`require_key`]: EmailConfig::require_key
//! [`can_send`]: EmailConfig::can_send

mod config;
mod crypto;
mod dispatch;
#[cfg(test)]
mod live_tests;
mod outbox;
mod quote_notification;
mod sanitize;
pub mod staff_notifications;
mod transport;

pub use config::{EmailConfig, EmailMode, SecretString, config_error, redacted_app_url};
pub use crypto::{
    CryptoError, PlainMessage, SealedMessage, new_capability_token, open_message, seal_message,
};
pub use dispatch::{DRAIN_BATCH, LEASE_SECS, MAX_ATTEMPTS, SendOutcome, drain_once};
pub use outbox::{
    Ack, ClaimRow, ENQUEUE_SQL, EnqueueError, EnqueueMessage, LeaseClaim, QuotaConfig,
    QuotaDecision, backoff_secs, claim_sql, enqueue_email, enqueue_sql, mark_dead_sql,
    mark_retry_sql, mark_sent_sql, purge_expired_sql, quota_cleanup_sql, quota_count_sql,
    quota_event_sql, quota_lock_sql, release_sql, reserve_quota, reserve_quota_live,
    sanitize_error,
};
pub use quote_notification::{
    QuoteNotificationBinding, QuoteNotificationContent, open_quote_notification,
    seal_quote_notification,
};
pub use sanitize::{
    CredentialPage, app_url_is_loopback, build_fragment_link, canonical_origin, escape_html,
    fit_subject, link_block_html, parse_trusted_app_url, parsed_url_is_loopback,
    validate_email_address, validate_from_header, validate_subject, validate_trusted_app_url,
};
pub use transport::{
    DisabledTransport, EmailJob, EmailTransport, LocalSpoolTransport, ResendTransport, SendError,
    SendResult, TransportKind, ensure_spool_dir,
};

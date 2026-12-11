//! C2 verified lifecycle + account email runtime: public signup, explicit
//! email-approved password setup, resend, forgot/reset, safe capability
//! inspection, encrypted security notices, and the bounded outbox/activation
//! recovery worker.
//!
//! Authority split: signup creates a pending identity + pending intent +
//! single-use capability + sealed mail, NEVER a business schema or session.
//! Approval consumes the capability atomically, sets the password, then
//! provisions (admitted provisioner) and finalizes exactly one first admin
//! (membership + actor projection + audit + intent-ready) with idempotent
//! recovery. Reset rechecks eligibility live, bumps the credential version,
//! revokes all sessions + outstanding capabilities, and queues a sealed
//! security notice. No auto-login anywhere; the user signs in after.
//!
//! Lock order (extends C1): `lifecycle-email:{email}` advisory lock →
//! `identity-auth:{id}` advisory lock → capability/intent/identity rows
//! (`FOR UPDATE`) + live `clock_timestamp()` revalidation → conditional
//! single-row transitions → membership/session writes. Capability consumes,
//! issuance rotation, and session issuance share the identity advisory
//! lock, so reset/change vs login cannot mint post-revocation sessions.
//! The email lock serializes creation + rotation per address (cross-IP
//! races converge); it is always taken before the identity lock, never
//! the reverse, so no lock-order inversion can deadlock.
//!
//! No raw capabilities, passwords, keys, or password hashes in responses,
//! logs, query strings, or unsealed columns. Fragment links only.
//! `invite` purpose is reserved for lane D: C2 never issues invite
//! capabilities and assigns no invitation semantics.

use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use sqlx::{PgPool, Postgres, Transaction};

use crate::auth::credentials::{
    PasswordNotice, acquire_credential_lock_tx, enqueue_password_notice_tx,
    hash_managed_password_async, is_email_identifier, normalize_email, validate_managed_password,
};
use crate::auth::google::{Failure as GoogleFailure, GoogleIdentity};
use crate::auth::session::hash_token;
use crate::email::{
    CredentialPage, EmailConfig, EmailTransport, LocalSpoolTransport, QuotaConfig, ResendTransport,
    SecretString, SendError, build_fragment_link, drain_once, enqueue_email, new_capability_token,
};
use crate::email::{EnqueueMessage, SendOutcome, escape_html, validate_email_address};
use crate::error::AppError;
use crate::ids::new_id;
use crate::tenancy::{CanonicalRole, ProvisionOutcome};

/// Capability purposes issued by C2. `invite` is reserved for lane D.
pub const PURPOSE_SETUP: &str = "setup";
pub const PURPOSE_RESET: &str = "reset";
pub const PURPOSE_INVITE: &str = "invite";
/// Informational mails carry no token.
pub const PURPOSE_NOTICE: &str = "notice";

/// Fixed server TTLs: setup link 24h, reset link 1h, intent horizon 7d.
pub const SETUP_TTL_SECS: i64 = 24 * 3600;
pub const RESET_TTL_SECS: i64 = 3600;
pub const INTENT_TTL_SECS: i64 = 7 * 24 * 3600;
/// Pre-auth write cooldown per endpoint+IP+email.
pub const REQUEST_COOLDOWN_SECS: i64 = 60;
/// Recovery worker tick and per-tick intent bound.
pub const RECOVERY_TICK_SECS: u64 = 30;
pub const RECOVERY_BATCH: i64 = 10;
/// Lifecycle mail quota service (durable rolling 24h, shared with drain).
pub const LIFECYCLE_QUOTA_SERVICE: &str = "lifecycle";

/// C2 runtime configuration: registration gate + frozen email config.
/// New env names: only `KHANECT_REGISTRATION_ENABLED` (default false);
/// delivery reuses the frozen `KHANECT_EMAIL_*` names.
#[derive(Clone)]
pub struct LifecycleConfig {
    pub registration_enabled: bool,
    pub email: EmailConfig,
    pub email_error: Option<String>,
    /// Sign in with Google; `None` when unset or misconfigured.
    pub google: Option<crate::auth::google::GoogleConfig>,
    pub google_error: Option<String>,
    /// Who receives new-shop emails (`KHANECT_ACCESS_APPROVER_EMAIL`);
    /// `None` when unset or invalid. The operator command always works.
    pub access_approver: Option<String>,
    pub access_approver_error: Option<String>,
    /// The key that seals Console authenticator secrets
    /// (`KHANECT_CONSOLE_TOTP_KEY`, `docs/specs/platform.md`, Approved
    /// Console contract); `None` when unset or invalid, which turns the
    /// Console off.
    pub console_key: Option<[u8; 32]>,
    pub console_key_error: Option<String>,
    /// The key that seals shop two-factor secrets (`KHANECT_TWO_FACTOR_KEY`).
    pub two_factor_key: crate::auth::two_factor::SealKey,
    pub two_factor_key_error: Option<String>,
}

impl std::fmt::Debug for LifecycleConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LifecycleConfig")
            .field("registration_enabled", &self.registration_enabled)
            .field("email", &self.email)
            .field("email_error", &self.email_error)
            .field("google", &self.google)
            .field("google_error", &self.google_error)
            .field(
                "access_approver",
                &self.access_approver.as_ref().map(|_| "[set]"),
            )
            .field("access_approver_error", &self.access_approver_error)
            .field("console_key", &self.console_key.as_ref().map(|_| "[set]"))
            .field("console_key_error", &self.console_key_error)
            .field(
                "two_factor_key",
                &self.two_factor_key.as_ref().map(|_| "[set]"),
            )
            .field("two_factor_key_error", &self.two_factor_key_error)
            .finish()
    }
}

impl LifecycleConfig {
    pub fn disabled() -> Self {
        Self {
            registration_enabled: false,
            email: EmailConfig::from_map(&|_| None, false).expect("empty map is disabled"),
            email_error: None,
            google: None,
            google_error: None,
            access_approver: None,
            access_approver_error: None,
            console_key: None,
            console_key_error: None,
            two_factor_key: None,
            two_factor_key_error: None,
        }
    }

    pub fn from_env() -> Self {
        let registration_enabled = crate::config::parse_registration_enabled(
            std::env::var("KHANECT_REGISTRATION_ENABLED")
                .ok()
                .as_deref(),
        );
        // Google fails closed: a bad setting turns Google off and is
        // reported once at startup; email sign-in is unaffected.
        let (google, google_error) = match crate::auth::google::GoogleConfig::from_env() {
            Ok(google) => (google, None),
            Err(error) => (None, Some(error.to_string())),
        };
        let (access_approver, access_approver_error) =
            match crate::auth::shop_access::approver_from_value(
                std::env::var(crate::auth::shop_access::APPROVER_ENV)
                    .ok()
                    .as_deref(),
            ) {
                Ok(approver) => (approver, None),
                Err(error) => (None, Some(error)),
            };
        let (console_key, console_key_error) = match crate::auth::console::factor::key_from_value(
            std::env::var(crate::auth::console::factor::KEY_ENV)
                .ok()
                .as_deref(),
        ) {
            Ok(key) => (key, None),
            Err(error) => (None, Some(error)),
        };
        let (two_factor_key, two_factor_key_error) =
            match crate::auth::console::factor::named_key_from_value(
                crate::auth::two_factor::KEY_ENV,
                std::env::var(crate::auth::two_factor::KEY_ENV)
                    .ok()
                    .as_deref(),
            ) {
                Ok(key) => (key, None),
                Err(error) => (None, Some(error)),
            };
        match EmailConfig::from_env() {
            Ok(email) => Self {
                registration_enabled,
                email,
                email_error: None,
                google,
                google_error,
                access_approver: access_approver.clone(),
                access_approver_error: access_approver_error.clone(),
                console_key,
                console_key_error: console_key_error.clone(),
                two_factor_key,
                two_factor_key_error: two_factor_key_error.clone(),
            },
            Err(error) => Self {
                registration_enabled,
                email: EmailConfig::from_map(&|_| None, false).expect("empty map is disabled"),
                email_error: Some(error.to_string()),
                google,
                google_error,
                access_approver: access_approver.clone(),
                access_approver_error: access_approver_error.clone(),
                console_key,
                console_key_error: console_key_error.clone(),
                two_factor_key,
                two_factor_key_error: two_factor_key_error.clone(),
            },
        }
    }

    /// Mail for Console accounts. Unlike shop sign-up it does not depend on
    /// registration being open: an operator's setup link and alerts go out
    /// whenever delivery works. `None` when it does not.
    pub fn resolve_console_mail(&self) -> Option<MailCtx> {
        if self.email_error.is_some() || !self.email.can_send() {
            return None;
        }
        let key = self.email.require_key().ok()?;
        Some(MailCtx {
            key,
            from: self.email.from.clone(),
            app_url: self.email.public_app_url.clone(),
        })
    }

    pub fn resolve_mail(&self) -> LifecycleMail {
        if !self.registration_enabled {
            return LifecycleMail::Disabled;
        }
        if self.email_error.is_some() || !self.email.can_send() {
            return LifecycleMail::Misconfigured;
        }
        match self.email.require_key() {
            Ok(key) => LifecycleMail::Ready(MailCtx {
                key,
                from: self.email.from.clone(),
                app_url: self.email.public_app_url.clone(),
            }),
            Err(_) => LifecycleMail::Misconfigured,
        }
    }

    /// Mail context for the new-shop email, when an approver is set and
    /// email can send. Otherwise the shop waits for the operator command.
    pub fn approver_mail(&self) -> Option<crate::auth::shop_access::ApproverMail> {
        let recipient = self.access_approver.clone()?;
        match self.resolve_mail() {
            LifecycleMail::Ready(mail) => Some(crate::auth::shop_access::ApproverMail {
                key: mail.key,
                from: mail.from,
                app_url: mail.app_url,
                recipient,
            }),
            LifecycleMail::Disabled | LifecycleMail::Misconfigured => None,
        }
    }
}

/// Sealed-mail sending context. No secrets in Debug.
#[derive(Clone)]
pub struct MailCtx {
    pub key: [u8; 32],
    pub from: String,
    pub app_url: String,
}

impl std::fmt::Debug for MailCtx {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MailCtx")
            .field("key", &"[redacted 32 bytes]")
            .field("from", &self.from)
            .field("app_url", &crate::email::redacted_app_url(&self.app_url))
            .finish()
    }
}

pub enum LifecycleMail {
    /// Registration closed: generic accepted responses, zero state change.
    Disabled,
    /// Enabled but delivery misconfigured: reject, never pretend to send.
    Misconfigured,
    Ready(MailCtx),
}

/// Public delivery/registration capability metadata for lane E.
/// No secrets, no account data.
#[derive(Debug, Clone, Serialize)]
pub struct LifecycleStatus {
    pub registration_enabled: bool,
    pub email_configured: bool,
    pub signup_open: bool,
    /// Continue with Google is offered on sign-in and invite pages.
    pub google_sign_in: bool,
    /// A new shop can be started with Google (email delivery not needed).
    pub google_signup_open: bool,
}

pub fn lifecycle_status(config: &LifecycleConfig) -> LifecycleStatus {
    let configured = config.email_error.is_none() && config.email.can_send();
    let google = config.google.is_some();
    LifecycleStatus {
        registration_enabled: config.registration_enabled,
        email_configured: configured,
        signup_open: config.registration_enabled && configured,
        google_sign_in: google,
        google_signup_open: config.registration_enabled && google,
    }
}

/// Build the runtime transport from frozen config. Disabled errors closed;
/// local enforces its loopback/private-spool gates; Resend pins https.
pub fn lifecycle_transport(email: &EmailConfig) -> Result<Arc<dyn EmailTransport>, SendError> {
    match email.mode {
        crate::email::EmailMode::Disabled => Err(SendError::NotConfigured("email disabled")),
        crate::email::EmailMode::Local => {
            let dir = email
                .spool_dir
                .clone()
                .ok_or(SendError::NotConfigured("missing spool dir"))?;
            Ok(Arc::new(LocalSpoolTransport::new(
                dir,
                email.from.clone(),
                &email.public_app_url,
                email.cookie_secure,
            )?))
        }
        crate::email::EmailMode::Resend => {
            let key: SecretString = email
                .resend_api_key
                .clone()
                .ok_or(SendError::NotConfigured("missing api key"))?;
            Ok(Arc::new(ResendTransport::new(key, email.from.clone())?))
        }
    }
}

pub fn lifecycle_quota() -> QuotaConfig {
    QuotaConfig {
        service: LIFECYCLE_QUOTA_SERVICE.to_string(),
        max_per_24h: 100,
        pace_secs: 1,
    }
}

fn cooldown_key(endpoint: &str, ip: Option<std::net::IpAddr>, email: &str) -> String {
    let ip = ip
        .map(|addr| addr.to_string())
        .unwrap_or_else(|| "unknown".to_string());
    format!("{endpoint}\n{ip}\n{email}")
}

/// Cooldown gate: true = proceed (and record), false = cooling (caller
/// stays generic). Single atomic conditional upsert on the live clock:
/// exactly one winner for an absent/elapsed key, concurrent losers write
/// nothing and mint nothing. Never an oracle.
pub(crate) async fn check_and_set_cooldown(
    pool: &PgPool,
    key: &str,
    secs: i64,
) -> Result<bool, AppError> {
    let won = sqlx::query(
        "INSERT INTO kawave_control.request_cooldowns (cooldown_key, not_before)
         VALUES ($1, clock_timestamp() + ($2 || ' seconds')::interval)
         ON CONFLICT (cooldown_key) DO UPDATE
         SET not_before = clock_timestamp() + ($2 || ' seconds')::interval
         WHERE request_cooldowns.not_before <= clock_timestamp()
         RETURNING cooldown_key",
    )
    .bind(key)
    .bind(secs.to_string())
    .fetch_optional(pool)
    .await?;
    Ok(won.is_some())
}

/// Per-address serialization key for issuance paths.
fn email_lock_key(email: &str) -> String {
    format!("lifecycle-email:{email}")
}

/// Take the per-address lock (lock order 0). Callers take the identity
/// credential lock next (order 1) after resolving the identity ID —
/// never an intent row before the identity lock, never reversed.
async fn lock_email_tx(tx: &mut Transaction<'_, Postgres>, email: &str) -> Result<(), AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(email_lock_key(email))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

pub(crate) fn valid_cap_token(raw: &str) -> bool {
    !raw.is_empty()
        && raw.len() <= 256
        && raw
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
}

/// Mint one capability + sealed mail inside the caller's transaction.
/// Returns the raw token for the fragment link (caller renders, never
/// stores or logs it).
async fn mint_cap_with_mail_tx(
    tx: &mut Transaction<'_, Postgres>,
    ctx: &MailCtx,
    purpose: &str,
    page: CredentialPage,
    subject: &str,
    lead_html: &str,
    lead_text: &str,
    email: &str,
    identity_id: &str,
    intent_id: Option<&str>,
    business_id: &str,
    credential_version: i32,
    ttl_secs: i64,
    not_after: Option<chrono::DateTime<chrono::Utc>>,
) -> Result<String, AppError> {
    let raw = new_capability_token();
    let link = build_fragment_link(&ctx.app_url, page, &raw).map_err(|_| AppError::internal())?;
    let cap_id = new_id();
    // Cap expiry can never exceed the bound intent horizon: the ceiling
    // keeps DB-clock comparison server-side.
    sqlx::query(
        "INSERT INTO kawave_control.lifecycle_caps
         (cap_id, token_hash, purpose, email_normalized, identity_id,
          intent_id, business_id, credential_version, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                 LEAST(now() + ($9 || ' seconds')::interval, COALESCE($10, now() + ($9 || ' seconds')::interval)))",
    )
    .bind(&cap_id)
    .bind(hash_token(&raw))
    .bind(purpose)
    .bind(email)
    .bind(identity_id)
    .bind(intent_id)
    .bind(business_id)
    .bind(credential_version)
    .bind(ttl_secs.to_string())
    .bind(not_after)
    .execute(&mut **tx)
    .await?;
    let html = format!(
        "<p>{}</p><p><a href=\"{}\">{}</a></p><p>If the button fails, copy this link: {}</p>",
        lead_html,
        escape_html(&link),
        escape_html(subject),
        escape_html(&link),
    );
    let text = format!("{lead_text}\n{link}\n");
    let job_id = new_id();
    let message = EnqueueMessage {
        id: job_id.clone(),
        recipient: email.to_string(),
        subject: subject.to_string(),
        html_body: html,
        text_body: text,
        dedupe_key: job_id.clone(),
        purpose: purpose.to_string(),
        priority: 0,
        expires_at: chrono::Utc::now() + chrono::Duration::seconds(ttl_secs),
        not_before: chrono::Utc::now(),
        business_id: None,
    };
    enqueue_email(tx, &ctx.key, &message)
        .await
        .map_err(|_| AppError::internal())?;
    Ok(raw)
}

/// Revoke outstanding live capabilities for an identity+purpose in-tx.
async fn revoke_live_caps_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
    purpose: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.lifecycle_caps SET revoked_at = now()
         WHERE identity_id = $1 AND purpose = $2
           AND consumed_at IS NULL AND revoked_at IS NULL",
    )
    .bind(identity_id)
    .bind(purpose)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub(crate) async fn revoke_all_live_caps_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.lifecycle_caps SET revoked_at = now()
         WHERE identity_id = $1 AND consumed_at IS NULL AND revoked_at IS NULL",
    )
    .bind(identity_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Get-or-create the canonical identity row for an email. Returns the
/// identity ID only; callers must reread any authorizing attribute after
/// acquiring the identity lock. Concurrent creators converge via the
/// unique email constraint.
async fn ensure_identity_tx(
    tx: &mut Transaction<'_, Postgres>,
    email: &str,
    display_name: &str,
) -> Result<String, AppError> {
    let id = uuid::Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO kawave_control.identities
         (identity_id, email_normalized, display_name, password_hash,
          credential_version, is_active)
         VALUES ($1, $2, $3, '', 1, TRUE)
         ON CONFLICT (email_normalized) DO NOTHING",
    )
    .bind(&id)
    .bind(email)
    .bind(display_name)
    .execute(&mut **tx)
    .await?;
    Ok(sqlx::query_as::<_, (String,)>(
        "SELECT identity_id FROM kawave_control.identities WHERE email_normalized = $1",
    )
    .bind(email)
    .fetch_one(&mut **tx)
    .await?
    .0)
}

#[derive(Debug, Clone)]
pub struct PendingTarget {
    pub intent_id: String,
    pub business_id: String,
    pub business_name: String,
    pub expires_at: chrono::DateTime<chrono::Utc>,
}

/// Resolve (or create) the single pending intent for an email, converging
/// concurrent signups instead of duplicating future businesses/admins.
/// Stale pending intents past their horizon are expired first and never
/// renewed: a fresh intent is created instead. Caller holds the email
/// lock; the row is locked for the intent-bound mint that follows.
async fn resolve_pending_intent_tx(
    tx: &mut Transaction<'_, Postgres>,
    email: &str,
    display_name: &str,
    business_name: &str,
) -> Result<PendingTarget, AppError> {
    sqlx::query(
        "UPDATE kawave_control.signup_intents
         SET status = 'expired', updated_at = clock_timestamp()
         WHERE email_normalized = $1 AND status = 'pending'
           AND expires_at <= clock_timestamp()",
    )
    .bind(email)
    .execute(&mut **tx)
    .await?;
    let business_id = uuid::Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO kawave_control.signup_intents
         (intent_id, email_normalized, display_name, business_name,
          business_id, status, expires_at)
         VALUES ($1, $2, $3, $4, $5, 'pending', now() + ($6 || ' seconds')::interval)
         ON CONFLICT DO NOTHING",
    )
    .bind(new_id())
    .bind(email)
    .bind(display_name)
    .bind(business_name)
    .bind(&business_id)
    .bind(INTENT_TTL_SECS.to_string())
    .execute(&mut **tx)
    .await?;
    let row: Option<(String, String, String, chrono::DateTime<chrono::Utc>)> = sqlx::query_as(
        "SELECT intent_id, business_id, business_name, expires_at
         FROM kawave_control.signup_intents
         WHERE email_normalized = $1 AND status = 'pending'
         ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
    )
    .bind(email)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((intent_id, intent_biz, intent_name, intent_exp)) = row else {
        return Err(AppError::internal());
    };
    Ok(PendingTarget {
        intent_id,
        business_id: intent_biz,
        business_name: intent_name,
        expires_at: intent_exp,
    })
}

fn validate_signup_fields(name: &str, email: &str, business: &str) -> Result<(), AppError> {
    if name.trim().is_empty() {
        return Err(AppError::validation("Enter your name."));
    }
    if name.trim().chars().count() > 200 {
        return Err(AppError::validation(
            "Use a shorter name (up to 200 characters).",
        ));
    }
    validate_email_address(email)
        .map_err(|_| AppError::validation("Enter a valid email address."))?;
    let business_name = business.trim();
    if business_name.is_empty() {
        return Err(AppError::validation("Enter the shop name."));
    }
    // Same 120-byte shop-name rule the books use, so signup cannot accept a
    // name the shop cannot store (Arabic names reach the limit sooner).
    crate::domain::settings::normalize_shop_name(business_name)?;
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
pub struct AcceptedResponse {
    pub accepted: bool,
}

/// Shop name filed on a new signup until the owner names the shop during
/// onboarding. Same text as the books' default, so provisioning leaves the
/// default in place and onboarding asks for the real name.
pub const PLACEHOLDER_SHOP_NAME: &str = "Khanect shop";

/// Public signup: email plus a chosen password. Creates a pending identity
/// holding the password hash (unconfirmed: `password_set_at` stays NULL, so
/// nothing can sign in with it), a pending intent, a setup capability and
/// sealed mail; never a schema or session. The confirmation link plus the
/// same password finish it. Verified/password-ready emails get the same
/// generic response with zero side effects (no mail, no reset, no
/// duplicate business). Legacy usernames stay distinct: only canonical
/// email identifiers are accepted here.
pub async fn request_signup(
    control: &PgPool,
    mail: &LifecycleMail,
    ip: Option<std::net::IpAddr>,
    email_raw: &str,
    password: &str,
) -> Result<AcceptedResponse, AppError> {
    let email = normalize_email(email_raw);
    if !is_email_identifier(&email) || validate_email_address(&email).is_err() {
        return Err(AppError::validation("Enter a valid email address."));
    }
    validate_managed_password(password)?;
    let ctx = match mail {
        LifecycleMail::Disabled => return Ok(AcceptedResponse { accepted: true }),
        LifecycleMail::Misconfigured => return Err(AppError::delivery_unavailable()),
        LifecycleMail::Ready(ctx) => ctx,
    };
    if !check_and_set_cooldown(
        control,
        &cooldown_key("signup", ip, &email),
        REQUEST_COOLDOWN_SECS,
    )
    .await?
    {
        return Ok(AcceptedResponse { accepted: true });
    }
    // Hash before any lookup so an existing account and a new one take the
    // same time (no account oracle).
    let pending_hash = hash_managed_password_async(password.to_string()).await?;
    let mut tx = control.begin().await?;
    lock_email_tx(&mut tx, &email).await?;
    // Discover-or-create the identity: ID only, no authorizing use.
    // Concurrent signups converge on the unique email row.
    let identity_id = ensure_identity_tx(&mut tx, &email, "").await?;
    // Shared identity serialization BEFORE any authorizing read. The
    // verified/password-ready decision below rereads live post-wait, so
    // a concurrently approved account cannot mint a second pending
    // intent — and no intent row is ever locked before this lock.
    acquire_credential_lock_tx(&mut tx, &identity_id).await?;
    // Existing account? Generic response, zero side effects (reread live).
    let existing: Option<(bool, bool, bool)> = sqlx::query_as(concat!(
        "SELECT is_active, ",
        crate::credential_ready_sql!("kawave_control.identities."),
        ", ",
        crate::password_ready_sql!("kawave_control.identities."),
        " FROM kawave_control.identities WHERE identity_id = $1"
    ))
    .bind(&identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    match existing {
        Some((true, ready, password_ready)) if !ready && !password_ready => {}
        _ => {
            tx.rollback().await?;
            return Ok(AcceptedResponse { accepted: true });
        }
    }
    // The newest signup's password wins; earlier links stop working below.
    // If the password was set in between (no row updated), mint nothing and
    // send nothing: the same generic response, zero side effects.
    let updated = sqlx::query(
        "UPDATE kawave_control.identities SET password_hash = $2
         WHERE identity_id = $1 AND password_set_at IS NULL",
    )
    .bind(&identity_id)
    .bind(&pending_hash)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if updated != 1 {
        tx.rollback().await?;
        return Ok(AcceptedResponse { accepted: true });
    }
    let target = resolve_pending_intent_tx(&mut tx, &email, "", PLACEHOLDER_SHOP_NAME).await?;
    revoke_live_caps_tx(&mut tx, &identity_id, PURPOSE_SETUP).await?;
    let lead_html = "Confirm your email to finish creating your Khanect Kawave account. Open the link and enter the password you chose. This link expires in 24 hours.";
    mint_cap_with_mail_tx(
        &mut tx,
        ctx,
        PURPOSE_SETUP,
        CredentialPage::Setup,
        "Confirm your email for Khanect Kawave",
        lead_html,
        lead_html,
        &email,
        &identity_id,
        Some(target.intent_id.as_str()),
        target.business_id.as_str(),
        1,
        SETUP_TTL_SECS,
        Some(target.expires_at),
    )
    .await?;
    tx.commit().await?;
    Ok(AcceptedResponse { accepted: true })
}

/// Resend the setup capability for a pending intent: revokes the old
/// capability first, respects cooldown, stays generic in every case.
pub async fn resend_setup(
    control: &PgPool,
    mail: &LifecycleMail,
    ip: Option<std::net::IpAddr>,
    email_raw: &str,
) -> Result<AcceptedResponse, AppError> {
    let email = normalize_email(email_raw);
    if !is_email_identifier(&email) || validate_email_address(&email).is_err() {
        return Err(AppError::validation("Enter a valid email address."));
    }
    let ctx = match mail {
        LifecycleMail::Disabled => return Ok(AcceptedResponse { accepted: true }),
        LifecycleMail::Misconfigured => return Err(AppError::delivery_unavailable()),
        LifecycleMail::Ready(ctx) => ctx,
    };
    if !check_and_set_cooldown(
        control,
        &cooldown_key("resend", ip, &email),
        REQUEST_COOLDOWN_SECS,
    )
    .await?
    {
        return Ok(AcceptedResponse { accepted: true });
    }
    let mut tx = control.begin().await?;
    lock_email_tx(&mut tx, &email).await?;
    // Discovery only: IDs, no authorizing attributes, no row locks.
    // The intent row is locked only after the identity lock below.
    let discovered: Option<(String, String)> = sqlx::query_as(
        "SELECT i.identity_id, t.intent_id
         FROM kawave_control.identities i
         JOIN kawave_control.signup_intents t
           ON t.email_normalized = i.email_normalized AND t.status = 'pending'
         WHERE i.email_normalized = $1",
    )
    .bind(&email)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((identity_id, _intent_id)) = discovered else {
        tx.rollback().await?;
        return Ok(AcceptedResponse { accepted: true });
    };
    acquire_credential_lock_tx(&mut tx, &identity_id).await?;
    // Live reread post-wait: pending intent row locked, identity still
    // pending-password, horizon evaluated on the live clock AFTER all
    // waits. An intent that expired during the wait is marked expired
    // and never renewed here.
    let row: Option<(
        String,
        String,
        String,
        String,
        chrono::DateTime<chrono::Utc>,
    )> = sqlx::query_as(concat!(
        "SELECT i.identity_id, t.intent_id, t.business_id, t.business_name,
                    t.expires_at
             FROM kawave_control.identities i
             JOIN kawave_control.signup_intents t
               ON t.email_normalized = i.email_normalized AND t.status = 'pending'
             WHERE i.identity_id = $1
               AND NOT ",
        crate::credential_ready_sql!("i."),
        " AND t.expires_at > clock_timestamp()
             FOR UPDATE OF t"
    ))
    .bind(&identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((identity_id, intent_id, business_id, _business_name, intent_exp)) = row else {
        // Missing, already-approved, or expired: expire anything stale
        // and stay generic. Fresh signup (not resend) creates new intents.
        sqlx::query(
            "UPDATE kawave_control.signup_intents
             SET status = 'expired', updated_at = clock_timestamp()
             WHERE email_normalized = $1 AND status = 'pending'
               AND expires_at <= clock_timestamp()",
        )
        .bind(&email)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        return Ok(AcceptedResponse { accepted: true });
    };
    // Post-row-lock live-clock recheck: the expiry predicate above can
    // evaluate BEFORE the FOR UPDATE wait, and a holder that releases the
    // row unchanged never triggers reevaluation. A horizon crossed while
    // waiting refuses here with zero mint/mail effects.
    let now: chrono::DateTime<chrono::Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
        .fetch_one(&mut *tx)
        .await?;
    if intent_exp <= now {
        sqlx::query(
            "UPDATE kawave_control.signup_intents
             SET status = 'expired', updated_at = clock_timestamp()
             WHERE intent_id = $1 AND status = 'pending'",
        )
        .bind(&intent_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        return Ok(AcceptedResponse { accepted: true });
    }
    revoke_live_caps_tx(&mut tx, &identity_id, PURPOSE_SETUP).await?;
    let lead_html = "Here is a fresh link to confirm your email for Khanect Kawave. Open it and enter the password you chose. The previous link no longer works.";
    mint_cap_with_mail_tx(
        &mut tx,
        ctx,
        PURPOSE_SETUP,
        CredentialPage::Setup,
        "Confirm your email for Khanect Kawave",
        lead_html,
        lead_html,
        &email,
        &identity_id,
        Some(intent_id.as_str()),
        business_id.as_str(),
        1,
        SETUP_TTL_SECS,
        Some(intent_exp),
    )
    .await?;
    tx.commit().await?;
    Ok(AcceptedResponse { accepted: true })
}

/// Consumed capability row: (id, purpose, email, identity, intent, business, version).
type LiveCapRow = (String, String, String, String, Option<String>, String, i32);

/// Live capability snapshot after lock + live-clock revalidation; the
/// token's id and purpose are rechecked before it is consumed.
struct LiveCap {
    email: String,
    identity_id: String,
    intent_id: Option<String>,
    business_id: String,
    credential_version: i32,
}

/// Consume one capability atomically: lock-free lookup, then the identity
/// advisory lock, then `FOR UPDATE` reread with live `clock_timestamp()`
/// validation and a conditional single-row consume (exactly one row).
async fn consume_cap_tx(
    tx: &mut Transaction<'_, Postgres>,
    purpose: &str,
    raw: &str,
) -> Result<LiveCap, AppError> {
    if !valid_cap_token(raw) {
        return Err(AppError::unauthenticated());
    }
    let hash = hash_token(raw);
    let probe: Option<(String, String)> = sqlx::query_as(
        "SELECT cap_id, identity_id FROM kawave_control.lifecycle_caps WHERE token_hash = $1",
    )
    .bind(&hash)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((_, identity_id)) = probe else {
        return Err(AppError::unauthenticated());
    };
    acquire_credential_lock_tx(tx, &identity_id).await?;
    let row: Option<LiveCapRow> = sqlx::query_as(
        "SELECT cap_id, purpose, email_normalized, identity_id,
                    intent_id, business_id, credential_version
             FROM kawave_control.lifecycle_caps
             WHERE token_hash = $1 AND purpose = $2
               AND consumed_at IS NULL AND revoked_at IS NULL
               AND expires_at > clock_timestamp()
             FOR UPDATE",
    )
    .bind(&hash)
    .bind(purpose)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((cap_id, found_purpose, email, found_identity, intent_id, business_id, cred_ver)) =
        row
    else {
        return Err(AppError::unauthenticated());
    };
    if found_identity != identity_id || found_purpose != purpose {
        return Err(AppError::unauthenticated());
    }
    let consumed = sqlx::query(
        "UPDATE kawave_control.lifecycle_caps SET consumed_at = clock_timestamp()
         WHERE cap_id = $1 AND consumed_at IS NULL AND revoked_at IS NULL
           AND expires_at > clock_timestamp()",
    )
    .bind(&cap_id)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    if consumed != 1 {
        return Err(AppError::unauthenticated());
    }
    Ok(LiveCap {
        email,
        identity_id,
        intent_id,
        business_id,
        credential_version: cred_ver,
    })
}

#[derive(Debug, Clone, Serialize)]
pub struct SetupOutcome {
    pub approved: bool,
    pub ready: bool,
    /// Where the first admin can sign in once `ready`; kept server-side so
    /// the HTTP layer can issue the session.
    #[serde(skip)]
    pub email: String,
    #[serde(skip)]
    pub business_id: String,
}

/// Cheap pre-redemption gate: shape + purpose + live state, no locks, no
/// KDF, no consumption. Racy by design (optimization only); the consume
/// transaction below stays authoritative. Malformed-token bursts stop here.
async fn cap_preread_ok(control: &PgPool, purpose: &str, raw: &str) -> Result<bool, AppError> {
    if !valid_cap_token(raw) {
        return Ok(false);
    }
    let ok: Option<bool> = sqlx::query_scalar(
        "SELECT TRUE FROM kawave_control.lifecycle_caps
         WHERE token_hash = $1 AND purpose = $2
           AND consumed_at IS NULL AND revoked_at IS NULL
           AND expires_at > clock_timestamp()",
    )
    .bind(hash_token(raw))
    .bind(purpose)
    .fetch_optional(control)
    .await?;
    Ok(ok == Some(true))
}

/// The unconfirmed password a signup stored for the identity behind a live
/// setup capability (`None` for older links that predate it, which still
/// choose a password here). Lock-free read; the consume transaction
/// rechecks that the hash is unchanged.
async fn pending_signup_hash(control: &PgPool, raw: &str) -> Result<Option<String>, AppError> {
    let hash: Option<String> = sqlx::query_scalar(
        "SELECT i.password_hash FROM kawave_control.lifecycle_caps c
         JOIN kawave_control.identities i ON i.identity_id = c.identity_id
         WHERE c.token_hash = $1 AND c.purpose = 'setup'
           AND i.password_set_at IS NULL",
    )
    .bind(hash_token(raw))
    .fetch_optional(control)
    .await?;
    Ok(hash.filter(|hash| crate::auth::credentials::has_usable_password_hash(hash)))
}

/// Email confirmation for a signup: consumes the setup capability, checks
/// the password chosen at signup (older links without one choose it here),
/// confirms the password and email, then provisions the schema (admitted
/// provisioner) and finalizes exactly one first admin. The HTTP layer
/// signs the person in once the business is ready. A wrong password leaves
/// the link usable.
pub async fn approve_setup(
    control: &PgPool,
    registry: &Arc<crate::tenancy::TenantRegistry>,
    base: &sqlx::postgres::PgConnectOptions,
    password: &str,
    raw_token: &str,
) -> Result<SetupOutcome, AppError> {
    // Cheap gates first: malformed/unknown/expired/wrong-purpose tokens
    // never reach password validation or KDF.
    if !cap_preread_ok(control, PURPOSE_SETUP, raw_token).await? {
        return Err(AppError::unauthenticated());
    }
    let pending = pending_signup_hash(control, raw_token).await?;
    // The hash the identity must still hold when the link is consumed:
    // the signup's own (verified here), or a new one for an older link.
    let (expected_hash, final_hash) = match pending {
        Some(hash) => {
            // Wrong tries count on the re-entry throttle, one counter per
            // setup link, so a leaked link cannot be guessed against (BE-10).
            if password.is_empty()
                || password.chars().count() > crate::auth::credentials::MANAGED_PASSWORD_MAX_CHARS
                || !crate::auth::credentials::verify_reentry_bounded(
                    control,
                    &format!("signup:{}", hash_token(raw_token)),
                    password.to_string(),
                    hash.clone(),
                )
                .await?
            {
                return Err(AppError::new(
                    axum::http::StatusCode::BAD_REQUEST,
                    "password_mismatch",
                    "That is not the password you chose when you signed up.",
                ));
            }
            (hash.clone(), hash)
        }
        None => {
            validate_managed_password(password)?;
            (
                String::new(),
                hash_managed_password_async(password.to_string()).await?,
            )
        }
    };
    let mut tx = control.begin().await?;
    let cap = consume_cap_tx(&mut tx, PURPOSE_SETUP, raw_token).await?;
    let intent_id = cap
        .intent_id
        .clone()
        .ok_or_else(AppError::unauthenticated)?;
    // Intent must be pending, live (never expired), and bound to this
    // cap's business + identity.
    let intent: Option<(String, String)> = sqlx::query_as(
        "SELECT business_id, email_normalized FROM kawave_control.signup_intents
         WHERE intent_id = $1 AND status = 'pending'
           AND expires_at > clock_timestamp() FOR UPDATE",
    )
    .bind(&intent_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((intent_biz, intent_email)) = intent else {
        return Err(AppError::unauthenticated());
    };
    if intent_biz != cap.business_id || intent_email != cap.email {
        return Err(AppError::unauthenticated());
    }
    // Identity must be unconfirmed, on the cap's version, and still hold
    // the hash checked above (a newer signup replaces it and this link).
    let ident: Option<(String, i32, String, bool, bool)> = sqlx::query_as(concat!(
        "SELECT email_normalized, credential_version, password_hash, ",
        crate::password_ready_sql!("kawave_control.identities."),
        ", ",
        crate::credential_ready_sql!("kawave_control.identities."),
        " FROM kawave_control.identities WHERE identity_id = $1 FOR UPDATE"
    ))
    .bind(&cap.identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((ident_email, live_cred, live_hash, pwd_ready, verified)) = ident else {
        return Err(AppError::unauthenticated());
    };
    if ident_email != cap.email
        || live_cred != cap.credential_version
        || pwd_ready
        || verified
        || live_hash != expected_hash
    {
        return Err(AppError::unauthenticated());
    }
    sqlx::query(
        "UPDATE kawave_control.identities
         SET password_hash = $2, password_set_at = clock_timestamp(),
             email_verified_at = clock_timestamp()
         WHERE identity_id = $1",
    )
    .bind(&cap.identity_id)
    .bind(&final_hash)
    .execute(&mut *tx)
    .await?;
    let approved = sqlx::query(
        "UPDATE kawave_control.signup_intents
         SET status = 'approved', approved_at = clock_timestamp(),
             updated_at = clock_timestamp()
         WHERE intent_id = $1 AND status = 'pending'
           AND expires_at > clock_timestamp()",
    )
    .bind(&intent_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if approved != 1 {
        return Err(AppError::unauthenticated());
    }
    tx.commit().await?;
    // Durable recoverable provisioning + finalization (idempotent; the
    // recovery worker completes this after any interruption here).
    ensure_provisioned(control, registry, base, &cap.business_id).await?;
    let ready = finalize_first_admin(
        control,
        registry,
        base,
        &cap.business_id,
        &cap.identity_id,
        &intent_id,
    )
    .await?;
    Ok(SetupOutcome {
        approved: true,
        ready,
        email: cap.email,
        business_id: cap.business_id,
    })
}

async fn ensure_provisioned(
    control: &PgPool,
    registry: &Arc<crate::tenancy::TenantRegistry>,
    base: &sqlx::postgres::PgConnectOptions,
    business_id: &str,
) -> Result<(), AppError> {
    // Display name comes from the approved intent row, never raw input.
    let name: Option<String> = sqlx::query_scalar(
        "SELECT business_name FROM kawave_control.signup_intents
         WHERE business_id = $1 AND status IN ('approved', 'ready')",
    )
    .bind(business_id)
    .fetch_optional(control)
    .await?;
    let name = name.unwrap_or_else(|| "Khanect business".to_string());
    match crate::tenancy::provision_business_with_id(control, base, business_id, &name, registry)
        .await?
    {
        ProvisionOutcome::Ready | ProvisionOutcome::Provisioning => Ok(()),
    }
}

/// Atomically finalize exactly one first coequal admin: actor projection +
/// canonical membership + audit + intent-ready commit on the validated
/// leased schema. Idempotent: converges when membership already exists.
/// Schema-ready never implies account-ready; only this commit does.
pub async fn finalize_first_admin(
    control: &PgPool,
    registry: &Arc<crate::tenancy::TenantRegistry>,
    base: &sqlx::postgres::PgConnectOptions,
    business_id: &str,
    identity_id: &str,
    intent_id: &str,
) -> Result<bool, AppError> {
    let lease = registry.acquire(control, base, business_id).await?;
    let mut tx = lease.pool().begin().await?;
    // Lock and revalidate the bound intent INSIDE the finalization
    // transaction, before any projection/membership/audit write:
    // already-ready is a write-free no-op, so concurrent handler +
    // recovery collapse to exactly one `business.first_admin` event.
    // Predicate stays owner+business+intent bound (row is intent-scoped).
    let intent_status: Option<String> = sqlx::query_scalar(
        "SELECT t.status FROM kawave_control.signup_intents t
         JOIN kawave_control.lifecycle_caps c ON c.intent_id = t.intent_id
         WHERE t.intent_id = $1 AND t.business_id = $2
           AND c.identity_id = $3 AND c.purpose = 'setup'
           AND c.consumed_at IS NOT NULL
         FOR UPDATE OF t",
    )
    .bind(intent_id)
    .bind(business_id)
    .bind(identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    match intent_status.as_deref() {
        Some("ready") => {
            tx.rollback().await?;
            return Ok(true);
        }
        Some("approved") => {}
        _ => {
            tx.rollback().await?;
            return Err(AppError::unauthenticated());
        }
    }
    // Full actor UUID binding: the projection id must equal the identity.
    if crate::tenancy::actor_id_for_identity(identity_id)? != identity_id {
        tx.rollback().await?;
        return Err(AppError::unauthenticated());
    }
    let actor =
        crate::tenancy::project_actor_tx(&mut tx, identity_id, CanonicalRole::Admin).await?;
    debug_assert_eq!(actor, identity_id);
    sqlx::query(
        "INSERT INTO kawave_control.memberships
         (business_id, identity_id, canonical_role, status,
          membership_version, actor_user_id)
         VALUES ($1, $2, 'admin', 'active', 1, $3)
         ON CONFLICT (business_id, identity_id) DO NOTHING",
    )
    .bind(business_id)
    .bind(identity_id)
    .bind(&actor)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'business.first_admin', 'business', $3,
                 jsonb_build_object('role', 'admin'))",
    )
    .bind(new_id())
    .bind(&actor)
    .bind(business_id)
    .execute(&mut *tx)
    .await?;
    let transitioned = sqlx::query(
        "UPDATE kawave_control.signup_intents
         SET status = 'ready', ready_at = clock_timestamp(),
             updated_at = clock_timestamp()
         WHERE intent_id = $1 AND status = 'approved'",
    )
    .bind(intent_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    // Row locked above: approved→ready must transition exactly once.
    if transitioned != 1 {
        tx.rollback().await?;
        return Err(AppError::internal());
    }
    // A shop started by signup waits for the product owner after its setup
    // (`docs/specs/platform.md`, Shop access).
    crate::auth::shop_access::hold_new_shop_tx(&mut tx, business_id).await?;
    tx.commit().await?;
    Ok(true)
}

/// Recovery report for one bounded pass.
#[derive(Debug, Clone, Default, Serialize)]
pub struct RecoveryReport {
    pub finalized: u32,
    pub expired: u32,
}

/// Recover interrupted provisioning/finalization idempotently: expire stale
/// intents, then provision + finalize approved-but-incomplete ones.
/// Bounded batch; safe to run on a timer and after restarts.
pub async fn recover_pending_intents(
    control: &PgPool,
    registry: &Arc<crate::tenancy::TenantRegistry>,
    base: &sqlx::postgres::PgConnectOptions,
) -> Result<RecoveryReport, AppError> {
    let mut report = RecoveryReport::default();
    // Pending-only expiry: approved work is authorized and stays
    // recoverable past the intent horizon, never stranded by an outage.
    let expired = sqlx::query(
        "UPDATE kawave_control.signup_intents
         SET status = 'expired', updated_at = clock_timestamp()
         WHERE status = 'pending' AND expires_at <= clock_timestamp()",
    )
    .execute(control)
    .await?
    .rows_affected();
    report.expired = expired.min(u64::from(u32::MAX)) as u32;
    let pending: Vec<(String, String, String, String, String, i32)> = sqlx::query_as(
        "SELECT t.intent_id, t.business_id, t.business_name,
                c.cap_id, c.identity_id, c.credential_version
         FROM kawave_control.signup_intents t
         JOIN kawave_control.lifecycle_caps c ON c.intent_id = t.intent_id
         WHERE t.status = 'approved'
           AND c.purpose = 'setup' AND c.consumed_at IS NOT NULL
         ORDER BY t.created_at LIMIT 10",
    )
    .fetch_all(control)
    .await?;
    for (intent_id, business_id, _business_name, _cap_id, identity_id, _cred) in pending {
        if ensure_provisioned(control, registry, base, &business_id)
            .await
            .is_err()
        {
            continue;
        }
        if finalize_first_admin(
            control,
            registry,
            base,
            &business_id,
            &identity_id,
            &intent_id,
        )
        .await
        .is_ok()
        {
            report.finalized += 1;
        }
    }
    Ok(report)
}

/// Rerun creation for one shop whose schema setup failed (the Console's
/// Retry), then finish its first owner when the owner already confirmed,
/// as the recovery pass would. Returns the shop's status and stored error
/// afterwards; a failure stays in those, not in the result.
pub async fn retry_failed_creation(
    control: &PgPool,
    registry: &Arc<crate::tenancy::TenantRegistry>,
    base: &sqlx::postgres::PgConnectOptions,
    business_id: &str,
) -> Result<(String, String), AppError> {
    match ensure_provisioned(control, registry, base, business_id).await {
        Ok(()) => {
            let owner: Option<(String, String)> = sqlx::query_as(
                "SELECT t.intent_id, c.identity_id
                 FROM kawave_control.signup_intents t
                 JOIN kawave_control.lifecycle_caps c ON c.intent_id = t.intent_id
                 WHERE t.business_id = $1 AND t.status = 'approved'
                   AND c.purpose = 'setup' AND c.consumed_at IS NOT NULL
                 ORDER BY t.created_at LIMIT 1",
            )
            .bind(business_id)
            .fetch_optional(control)
            .await?;
            if let Some((intent_id, identity_id)) = owner
                && let Err(error) = finalize_first_admin(
                    control,
                    registry,
                    base,
                    business_id,
                    &identity_id,
                    &intent_id,
                )
                .await
            {
                tracing::warn!(code = error.code, "retried shop owner not finished");
            }
        }
        Err(error) => tracing::warn!(code = error.code, "shop creation retry failed"),
    }
    let (status, last_error): (String, String) = sqlx::query_as(
        "SELECT status, last_error FROM kawave_control.businesses WHERE business_id = $1",
    )
    .bind(business_id)
    .fetch_one(control)
    .await?;
    Ok((status, last_error))
}

/// Live state of an identity, read under its credential lock.
struct GoogleTarget {
    identity_id: String,
    email: String,
    active: bool,
    credential_ready: bool,
    google_subject: Option<String>,
    credential_version: i32,
}

async fn lock_google_target_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
) -> Result<Option<GoogleTarget>, AppError> {
    acquire_credential_lock_tx(tx, identity_id).await?;
    let row: Option<(String, bool, bool, Option<String>, i32)> = sqlx::query_as(concat!(
        "SELECT email_normalized, is_active, ",
        crate::credential_ready_sql!("kawave_control.identities."),
        ", (SELECT l.subject FROM kawave_control.identity_links l
             WHERE l.identity_id = kawave_control.identities.identity_id AND l.provider = 'google'),
         credential_version
         FROM kawave_control.identities WHERE identity_id = $1 FOR UPDATE"
    ))
    .bind(identity_id)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(row.map(
        |(email, active, credential_ready, google_subject, credential_version)| GoogleTarget {
            identity_id: identity_id.to_string(),
            email,
            active,
            credential_ready,
            google_subject,
            credential_version,
        },
    ))
}

/// Attach the Google subject to a locked, credential-ready account. Only
/// Google-authoritative emails attach on their own (owner decision 17 Oct
/// 2026); everyone else links from Profile after a password sign-in.
async fn attach_existing_tx(
    tx: &mut Transaction<'_, Postgres>,
    target: &GoogleTarget,
    google: &GoogleIdentity,
) -> Result<Result<(), GoogleFailure>, AppError> {
    match target.google_subject.as_deref() {
        Some(subject) if subject == google.subject => return Ok(Ok(())),
        Some(_) => return Ok(Err(GoogleFailure::AlreadyLinked)),
        None => {}
    }
    if !google.email_is_authoritative() {
        return Ok(Err(GoogleFailure::LinkRequired));
    }
    if !crate::auth::google::insert_link_tx(tx, &target.identity_id, google).await? {
        return Ok(Err(GoogleFailure::AlreadyLinked));
    }
    Ok(Ok(()))
}

async fn touch_google_link(control: &PgPool, subject: &str) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.identity_links SET last_used_at = clock_timestamp()
         WHERE provider = 'google' AND subject = $1",
    )
    .bind(subject)
    .execute(control)
    .await?;
    Ok(())
}

/// Google sign-in: the identity for a verified Google subject. A first
/// sign-in attaches to an existing account with the same email only under
/// the email authority rule; Google never creates an account here.
pub async fn google_sign_in_identity(
    control: &PgPool,
    google: &GoogleIdentity,
) -> Result<Result<String, GoogleFailure>, AppError> {
    if let Some(identity) = crate::auth::google::linked_identity(control, &google.subject).await? {
        touch_google_link(control, &google.subject).await?;
        return Ok(Ok(identity));
    }
    let mut tx = control.begin().await?;
    lock_email_tx(&mut tx, &google.email).await?;
    let identity: Option<String> = sqlx::query_scalar(
        "SELECT identity_id FROM kawave_control.identities WHERE email_normalized = $1",
    )
    .bind(&google.email)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(identity) = identity else {
        return Ok(Err(GoogleFailure::NoAccount));
    };
    let Some(target) = lock_google_target_tx(&mut tx, &identity).await? else {
        return Ok(Err(GoogleFailure::NoAccount));
    };
    if !target.active || !target.credential_ready || target.email != google.email {
        return Ok(Err(GoogleFailure::NoAccount));
    }
    if let Err(failure) = attach_existing_tx(&mut tx, &target, google).await? {
        return Ok(Err(failure));
    }
    tx.commit().await?;
    touch_google_link(control, &google.subject).await?;
    Ok(Ok(identity))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GoogleSignup {
    /// The Google account already belongs to a working account: sign in.
    Existing { identity_id: String },
    /// A new business with this person as its first admin.
    Created {
        identity_id: String,
        business_id: String,
    },
}

/// Google signup (owner decision 17 Oct 2026): Google proves the email, so
/// there is no setup link. The approved intent plus an already-consumed
/// setup capability (its token is never shown) keep provisioning on the
/// same recoverable path as email signup.
pub async fn google_signup(
    control: &PgPool,
    registry: &Arc<crate::tenancy::TenantRegistry>,
    base: &sqlx::postgres::PgConnectOptions,
    google: &GoogleIdentity,
    business_raw: &str,
) -> Result<Result<GoogleSignup, GoogleFailure>, AppError> {
    let business = match business_raw.trim() {
        "" => PLACEHOLDER_SHOP_NAME,
        named => named,
    };
    let fallback_name = google.email.split('@').next().unwrap_or_default();
    let display = google
        .name
        .as_deref()
        .filter(|name| !name.trim().is_empty())
        .unwrap_or(fallback_name)
        .trim()
        .to_string();
    validate_signup_fields(&display, &google.email, business)?;
    let linked = crate::auth::google::linked_identity(control, &google.subject).await?;
    // The intent is filed under the account's own email; a linked account
    // keeps its email even when the Google address changed since linking.
    let email: String = match &linked {
        Some(identity) => {
            sqlx::query_scalar(
                "SELECT email_normalized FROM kawave_control.identities WHERE identity_id = $1",
            )
            .bind(identity)
            .fetch_one(control)
            .await?
        }
        None => google.email.clone(),
    };
    let mut tx = control.begin().await?;
    lock_email_tx(&mut tx, &email).await?;
    let identity_id = match &linked {
        Some(identity) => identity.clone(),
        None => ensure_identity_tx(&mut tx, &email, &display).await?,
    };
    let Some(target) = lock_google_target_tx(&mut tx, &identity_id).await? else {
        return Err(AppError::internal());
    };
    if !target.active || target.email != email {
        return Ok(Err(GoogleFailure::NoAccount));
    }
    if linked.is_some() && target.google_subject.as_deref() != Some(google.subject.as_str()) {
        // Unlinked between the lookup and the lock: start over.
        return Ok(Err(GoogleFailure::Expired));
    }
    // A signup already approved for this account that is still provisioning
    // (that runs after commit). The email lock serializes signups, so a
    // double click or a second tab resumes it instead of opening a second
    // business.
    let mut resumed: Option<(String, String)> = None;
    let mut credential_version = target.credential_version;
    if target.credential_ready {
        if let Err(failure) = attach_existing_tx(&mut tx, &target, google).await? {
            return Ok(Err(failure));
        }
        let member: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM kawave_control.memberships m
                              JOIN kawave_control.businesses b ON b.business_id = m.business_id
                             WHERE m.identity_id = $1 AND m.status = 'active' AND b.status = 'ready')",
        )
        .bind(&identity_id)
        .fetch_one(&mut *tx)
        .await?;
        if member {
            tx.commit().await?;
            touch_google_link(control, &google.subject).await?;
            return Ok(Ok(GoogleSignup::Existing { identity_id }));
        }
        resumed = sqlx::query_as(
            "SELECT t.intent_id, t.business_id FROM kawave_control.signup_intents t
             JOIN kawave_control.lifecycle_caps c ON c.intent_id = t.intent_id
             WHERE c.identity_id = $1 AND c.purpose = 'setup'
               AND c.consumed_at IS NOT NULL AND t.status = 'approved'
             ORDER BY t.created_at LIMIT 1",
        )
        .bind(&identity_id)
        .fetch_optional(&mut *tx)
        .await?;
    } else {
        if target.google_subject.is_some() {
            return Ok(Err(GoogleFailure::AlreadyLinked));
        }
        // Same email authority rule as an existing account: a placeholder
        // for a non-Google email is not taken over by a Google sign-up.
        if !google.email_is_authoritative() {
            return Ok(Err(GoogleFailure::LinkRequired));
        }
        // A placeholder (pending signup or invitation) becomes a verified
        // Google-only account. Any password set before Google proved the
        // email is dropped and the version bump voids every link already
        // sent, so nobody who pre-registered keeps a way in.
        credential_version = sqlx::query_scalar(
            "UPDATE kawave_control.identities
             SET password_hash = '!', password_set_at = NULL,
                 credential_version = credential_version + 1,
                 email_verified_at = clock_timestamp(),
                 display_name = CASE WHEN display_name = '' THEN $2 ELSE display_name END
             WHERE identity_id = $1
             RETURNING credential_version",
        )
        .bind(&identity_id)
        .bind(&display)
        .fetch_one(&mut *tx)
        .await?;
        crate::auth::credentials::revoke_all_identity_sessions_tx(&mut tx, &identity_id).await?;
        if !crate::auth::google::insert_link_tx(&mut tx, &identity_id, google).await? {
            return Ok(Err(GoogleFailure::AlreadyLinked));
        }
    }
    let (intent_id, business_id) = match resumed {
        Some(in_flight) => in_flight,
        None => {
            insert_approved_intent_tx(
                &mut tx,
                &email,
                &display,
                business,
                &identity_id,
                credential_version,
            )
            .await?
        }
    };
    tx.commit().await?;
    touch_google_link(control, &google.subject).await?;
    // Same recoverable path as email signup: the recovery worker finishes
    // an interrupted provision or finalization.
    ensure_provisioned(control, registry, base, &business_id).await?;
    finalize_first_admin(
        control,
        registry,
        base,
        &business_id,
        &identity_id,
        &intent_id,
    )
    .await?;
    Ok(Ok(GoogleSignup::Created {
        identity_id,
        business_id,
    }))
}

/// The approved intent plus an already-consumed setup capability for a new
/// Google signup or a signed-in person's new shop; any email signup still
/// waiting for its link is superseded. Returns the intent and the business
/// it will provision.
async fn insert_approved_intent_tx(
    tx: &mut Transaction<'_, Postgres>,
    email: &str,
    display: &str,
    business: &str,
    identity_id: &str,
    credential_version: i32,
) -> Result<(String, String), AppError> {
    sqlx::query(
        "UPDATE kawave_control.signup_intents
         SET status = 'expired', updated_at = clock_timestamp()
         WHERE email_normalized = $1 AND status = 'pending'",
    )
    .bind(email)
    .execute(&mut **tx)
    .await?;
    revoke_live_caps_tx(tx, identity_id, PURPOSE_SETUP).await?;
    let intent_id = new_id();
    let business_id = uuid::Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO kawave_control.signup_intents
         (intent_id, email_normalized, display_name, business_name, business_id,
          status, expires_at, approved_at)
         VALUES ($1, $2, $3, $4, $5, 'approved',
                 now() + ($6 || ' seconds')::interval, clock_timestamp())",
    )
    .bind(&intent_id)
    .bind(email)
    .bind(display)
    .bind(business)
    .bind(&business_id)
    .bind(INTENT_TTL_SECS.to_string())
    .execute(&mut **tx)
    .await?;
    sqlx::query(
        "INSERT INTO kawave_control.lifecycle_caps
         (cap_id, token_hash, purpose, email_normalized, identity_id,
          intent_id, business_id, credential_version, expires_at, consumed_at)
         VALUES ($1, $2, 'setup', $3, $4, $5, $6, $7, now(), clock_timestamp())",
    )
    .bind(new_id())
    .bind(hash_token(&new_capability_token()))
    .bind(email)
    .bind(identity_id)
    .bind(&intent_id)
    .bind(&business_id)
    .bind(credential_version)
    .execute(&mut **tx)
    .await?;
    Ok((intent_id, business_id))
}

/// Shops one owner can have that are not open yet: being set up, waiting for
/// approval or declined.
const MAX_WAITING_SHOPS: i64 = 3;

/// A shop created by a person who is already signed in (owner decision,
/// 21 Oct 2026). They become its first admin on the same recoverable path
/// as signup, set it up next and it waits for approval like a signup shop.
/// They cannot have more than `MAX_WAITING_SHOPS` that are not open yet.
pub async fn create_shop_for_identity(
    control: &PgPool,
    registry: &Arc<crate::tenancy::TenantRegistry>,
    base: &sqlx::postgres::PgConnectOptions,
    identity_id: &str,
    business_raw: &str,
) -> Result<String, AppError> {
    let business = business_raw.trim();
    if business.is_empty() {
        return Err(AppError::validation("Enter the shop name."));
    }
    crate::domain::settings::normalize_shop_name(business)?;
    let email: String = sqlx::query_scalar(
        "SELECT email_normalized FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(identity_id)
    .fetch_optional(control)
    .await?
    .ok_or_else(AppError::unauthenticated)?;
    let mut tx = control.begin().await?;
    lock_email_tx(&mut tx, &email).await?;
    acquire_credential_lock_tx(&mut tx, identity_id).await?;
    let row: Option<(String, String, bool, bool, i32)> = sqlx::query_as(concat!(
        "SELECT email_normalized, display_name, is_active, ",
        crate::credential_ready_sql!("kawave_control.identities."),
        ", credential_version
         FROM kawave_control.identities WHERE identity_id = $1 FOR UPDATE"
    ))
    .bind(identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((locked_email, display, active, credential_ready, credential_version)) = row else {
        return Err(AppError::unauthenticated());
    };
    if !active || !credential_ready || locked_email != email {
        return Err(AppError::unauthenticated());
    }
    // A new shop still being provisioned (a double click, a second tab)
    // is resumed instead of opening another one.
    let in_flight: Option<(String, String)> = sqlx::query_as(
        "SELECT t.intent_id, t.business_id FROM kawave_control.signup_intents t
         JOIN kawave_control.lifecycle_caps c ON c.intent_id = t.intent_id
         WHERE c.identity_id = $1 AND c.purpose = 'setup'
           AND c.consumed_at IS NOT NULL AND t.status = 'approved'
         ORDER BY t.created_at LIMIT 1",
    )
    .bind(identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let (intent_id, business_id) = match in_flight {
        Some(resumed) => resumed,
        None => {
            let waiting: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM kawave_control.memberships m
                   JOIN kawave_control.businesses b ON b.business_id = m.business_id
                  WHERE m.identity_id = $1 AND m.status = 'active'
                    AND m.canonical_role = 'admin'
                    AND b.access_status <> 'approved'",
            )
            .bind(identity_id)
            .fetch_one(&mut *tx)
            .await?;
            if waiting >= MAX_WAITING_SHOPS {
                return Err(AppError::new(
                    axum::http::StatusCode::CONFLICT,
                    "shop_waiting",
                    format!(
                        "You have {MAX_WAITING_SHOPS} shops that aren’t open yet. You can add another once one opens."
                    ),
                ));
            }
            // An unnamed account (an invited person who never set a name)
            // files the intent under its email's first part.
            let display = match display.trim() {
                "" => email.split('@').next().unwrap_or_default().to_string(),
                named => named.to_string(),
            };
            insert_approved_intent_tx(
                &mut tx,
                &email,
                &display,
                business,
                identity_id,
                credential_version,
            )
            .await?
        }
    };
    tx.commit().await?;
    // The recovery worker finishes an interrupted provision or finalization.
    ensure_provisioned(control, registry, base, &business_id).await?;
    finalize_first_admin(
        control,
        registry,
        base,
        &business_id,
        identity_id,
        &intent_id,
    )
    .await?;
    Ok(business_id)
}

/// Generic forgot-password request: eligible canonical emails get a reset
/// capability + sealed mail; everything else gets the identical generic
/// response with zero side effects. Private legacy usernames stay
/// distinct (non-email input is rejected, no invented recovery).
pub async fn request_reset(
    control: &PgPool,
    mail: &LifecycleMail,
    ip: Option<std::net::IpAddr>,
    email_raw: &str,
) -> Result<AcceptedResponse, AppError> {
    let email = normalize_email(email_raw);
    if !is_email_identifier(&email) {
        return Err(AppError::validation("Enter a valid email address."));
    }
    if crate::email::validate_email_address(&email).is_err() {
        return Err(AppError::validation("Enter a valid email address."));
    }
    let ctx = match mail {
        LifecycleMail::Disabled => return Ok(AcceptedResponse { accepted: true }),
        LifecycleMail::Misconfigured => return Err(AppError::delivery_unavailable()),
        LifecycleMail::Ready(ctx) => ctx,
    };
    if !check_and_set_cooldown(
        control,
        &cooldown_key("forgot", ip, &email),
        REQUEST_COOLDOWN_SECS,
    )
    .await?
    {
        return Ok(AcceptedResponse { accepted: true });
    }
    let mut tx = control.begin().await?;
    lock_email_tx(&mut tx, &email).await?;
    // Discovery only: identity ID, no authorizing attributes.
    let discovered: Option<(String,)> = sqlx::query_as(
        "SELECT identity_id FROM kawave_control.identities WHERE email_normalized = $1",
    )
    .bind(&email)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((identity_id,)) = discovered else {
        tx.rollback().await?;
        return Ok(AcceptedResponse { accepted: true });
    };
    // Serialize rotation with login/change under the shared identity
    // lock, then reread the CURRENT normalized email, credential version
    // and complete eligibility as one post-wait snapshot: the minted cap
    // binds live values only, never the pre-wait read.
    acquire_credential_lock_tx(&mut tx, &identity_id).await?;
    let snapshot: Option<(String, i32)> = sqlx::query_as(concat!(
        "SELECT i.email_normalized, i.credential_version
         FROM kawave_control.identities i
         WHERE i.identity_id = $1 AND i.is_active AND ",
        crate::credential_ready_sql!("i."),
        " AND EXISTS (
             SELECT 1 FROM kawave_control.memberships m
             JOIN kawave_control.businesses b ON b.business_id = m.business_id
             WHERE m.identity_id = i.identity_id AND m.status = 'active'
               AND b.status = 'ready'
           )"
    ))
    .bind(&identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((live_email, cred_ver)) = snapshot else {
        tx.rollback().await?;
        return Ok(AcceptedResponse { accepted: true });
    };
    revoke_live_caps_tx(&mut tx, &identity_id, PURPOSE_RESET).await?;
    let lead_html = "Reset your Khanect Kawave password. This link expires in 1 hour. If you did not ask for this, ignore it.";
    let lead_text = "Reset your Khanect Kawave password. This link expires in 1 hour. If you did not ask for this, ignore it.";
    mint_cap_with_mail_tx(
        &mut tx,
        ctx,
        PURPOSE_RESET,
        CredentialPage::Reset,
        "Reset your Khanect Kawave password",
        lead_html,
        lead_text,
        &live_email,
        &identity_id,
        None,
        "",
        cred_ver,
        RESET_TTL_SECS,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(AcceptedResponse { accepted: true })
}

#[derive(Debug, Clone, Serialize)]
pub struct ResetOutcome {
    pub reset: bool,
}

/// Token-authorized password reset: live eligibility recheck, version bump,
/// all-session + outstanding-capability revocation, sealed security notice.
/// No auto-login; the user signs in with the new password.
pub async fn confirm_reset(
    control: &PgPool,
    notice_mail: Option<&MailCtx>,
    new_password: &str,
    raw_token: &str,
) -> Result<ResetOutcome, AppError> {
    // Cheap gates first: malformed/unknown/expired/wrong-purpose tokens
    // never reach password validation or KDF, and nothing is consumed on
    // validation/hash failure (consume happens below, after the hash).
    if !cap_preread_ok(control, PURPOSE_RESET, raw_token).await? {
        return Err(AppError::unauthenticated());
    }
    validate_managed_password(new_password)?;
    let new_hash = hash_managed_password_async(new_password.to_string()).await?;
    let mut tx = control.begin().await?;
    let cap = consume_cap_tx(&mut tx, PURPOSE_RESET, raw_token).await?;
    let live: Option<(String, i32, bool)> = sqlx::query_as(
        "SELECT email_normalized, credential_version, is_active
         FROM kawave_control.identities WHERE identity_id = $1 FOR UPDATE",
    )
    .bind(&cap.identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((live_email, live_cred, active)) = live else {
        return Err(AppError::unauthenticated());
    };
    if !active || live_email != cap.email || live_cred != cap.credential_version {
        return Err(AppError::unauthenticated());
    }
    // Full issuance eligibility rechecked live under the credential lock:
    // active verified password-ready identity WITH live membership in a
    // ready business — no weaker redemption than login, no implicit
    // business access granted by the reset itself.
    let eligible: Option<bool> = sqlx::query_scalar(concat!(
        "SELECT (",
        crate::credential_ready_sql!("i."),
        " AND EXISTS (
                   SELECT 1 FROM kawave_control.memberships m
                   JOIN kawave_control.businesses b ON b.business_id = m.business_id
                   WHERE m.identity_id = i.identity_id AND m.status = 'active'
                     AND b.status = 'ready'
                 ))
         FROM kawave_control.identities i WHERE i.identity_id = $1"
    ))
    .bind(&cap.identity_id)
    .fetch_optional(&mut *tx)
    .await?
    .flatten();
    if eligible != Some(true) {
        return Err(AppError::unauthenticated());
    }
    sqlx::query(
        "UPDATE kawave_control.identities
         SET password_hash = $2, credential_version = credential_version + 1,
             password_set_at = clock_timestamp()
         WHERE identity_id = $1",
    )
    .bind(&cap.identity_id)
    .bind(&new_hash)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE kawave_control.sessions SET revoked_at = clock_timestamp()
         WHERE identity_id = $1 AND revoked_at IS NULL",
    )
    .bind(&cap.identity_id)
    .execute(&mut *tx)
    .await?;
    revoke_all_live_caps_tx(&mut tx, &cap.identity_id).await?;
    if let Some(ctx) = notice_mail {
        let display: Option<String> = sqlx::query_scalar(
            "SELECT display_name FROM kawave_control.identities WHERE identity_id = $1",
        )
        .bind(&cap.identity_id)
        .fetch_optional(&mut *tx)
        .await?;
        enqueue_password_notice_tx(
            &mut tx,
            &PasswordNotice {
                key: ctx.key,
                from: ctx.from.clone(),
                email: cap.email.clone(),
                display_name: display.unwrap_or_default(),
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(ResetOutcome { reset: true })
}

/// Safe capability inspection for the frontend (fragment already captured
/// client-side; the token travels in the POST body, never a query string).
/// Masked email only; no secrets echoed.
#[derive(Debug, Clone, Serialize)]
pub struct CapInspection {
    pub purpose: String,
    pub status: String,
    pub expires_at: chrono::DateTime<chrono::Utc>,
    pub email_masked: String,
    pub business_name: Option<String>,
    /// Setup links only: the signup already chose a password, so the page
    /// asks for that password instead of a new one.
    pub password_chosen: bool,
}

pub fn mask_email(email: &str) -> String {
    match email.split_once('@') {
        Some((local, domain)) => {
            let head = local
                .chars()
                .next()
                .map(|ch| ch.to_string())
                .unwrap_or_default();
            format!("{head}***@{domain}")
        }
        None => "***".to_string(),
    }
}

/// Inspected capability row: (purpose, expires, consumed, revoked, email,
/// business name, intent).
type InspectCapRow = (
    String,
    chrono::DateTime<chrono::Utc>,
    Option<chrono::DateTime<chrono::Utc>>,
    Option<chrono::DateTime<chrono::Utc>>,
    String,
    Option<String>,
    Option<String>,
);

pub async fn inspect_capability(
    control: &PgPool,
    ip: Option<std::net::IpAddr>,
    raw_token: &str,
) -> Result<CapInspection, AppError> {
    // Cheap per-IP abuse gate before any cap lookup; cooling stays generic.
    // Keyed by the resolved client IP (`ClientIp`): the TCP peer, or the
    // right-most X-Forwarded-For entry only when the operator opted in to a
    // trusted loopback proxy. Without that, behind Caddy this would be one
    // global cooldown for every visitor.
    if !check_and_set_cooldown(
        control,
        &cooldown_key("inspect", ip, "-"),
        REQUEST_COOLDOWN_SECS,
    )
    .await?
    {
        return Err(AppError::unauthenticated());
    }
    if !valid_cap_token(raw_token) {
        return Err(AppError::unauthenticated());
    }
    let row: Option<InspectCapRow> = sqlx::query_as(
        "SELECT c.purpose, c.expires_at, c.consumed_at, c.revoked_at,
                    c.email_normalized, t.business_name, c.intent_id
             FROM kawave_control.lifecycle_caps c
             LEFT JOIN kawave_control.signup_intents t ON t.intent_id = c.intent_id
             WHERE c.token_hash = $1",
    )
    .bind(hash_token(raw_token))
    .fetch_optional(control)
    .await?;
    let Some((purpose, expires_at, consumed, revoked, email, business_name, _)) = row else {
        return Err(AppError::unauthenticated());
    };
    let now = chrono::Utc::now();
    // Credential-version agreement: a cap stranded by a password change
    // or reset reports revoked, exactly as redemption decides.
    let live: Option<(Option<bool>, bool)> = sqlx::query_as(
        "SELECT c.credential_version = i.credential_version,
                (c.purpose = 'setup' AND i.password_set_at IS NULL
                 AND i.password_hash <> '' AND i.password_hash <> '!')
         FROM kawave_control.lifecycle_caps c
         JOIN kawave_control.identities i ON i.identity_id = c.identity_id
         WHERE c.token_hash = $1",
    )
    .bind(hash_token(raw_token))
    .fetch_optional(control)
    .await?;
    let version_ok = live.as_ref().and_then(|(ok, _)| *ok);
    let password_chosen = live.is_some_and(|(_, chosen)| chosen);
    let status = if revoked.is_some() || version_ok == Some(false) {
        "revoked"
    } else if consumed.is_some() {
        "consumed"
    } else if expires_at <= now {
        "expired"
    } else {
        "valid"
    };
    Ok(CapInspection {
        purpose,
        status: status.to_string(),
        expires_at,
        email_masked: mask_email(&email),
        business_name,
        password_chosen,
    })
}

/// One bounded recovery + drain pass. Returns (finalized, expired,
/// mail outcomes). Never panics on row errors; the timer loop logs.
pub async fn recover_once(
    state: &crate::AppState,
) -> Result<(RecoveryReport, Vec<SendOutcome>), AppError> {
    let control = crate::db::require_pool(&state.control)?.clone();
    let base = state
        .connect_options
        .clone()
        .ok_or_else(AppError::unavailable)?;
    let report = recover_pending_intents(&control, &state.tenants, &base).await?;
    if let Err(error) = crate::auth::google::purge_expired_flows(&control).await {
        tracing::warn!(code = error.code, "google flow cleanup failed");
    }
    if let Some(mail) = state.lifecycle.approver_mail()
        && let Err(error) = crate::auth::shop_access::send_waiting_requests(&control, &mail).await
    {
        tracing::warn!(code = error.code, "new-shop email catch-up failed");
    }
    if state.lifecycle.console_key.is_some()
        && let Some(mail) = state.lifecycle.resolve_console_mail()
        && let Err(error) = crate::auth::console::mail::send_due_setup_links(&control, &mail).await
    {
        tracing::warn!(code = error.code, "Console setup email catch-up failed");
    }
    if let Some(mail) = state.lifecycle.resolve_console_mail()
        && let Err(error) = crate::auth::console::mail::send_setup_nudges(&control, &mail).await
    {
        tracing::warn!(code = error.code, "setup nudge email failed");
    }
    if state.lifecycle.console_key.is_some()
        && let Some(mail) = state.lifecycle.resolve_console_mail()
        && let Err(error) = crate::auth::console::mail::send_console_notices(
            &control,
            &mail,
            state.lifecycle.access_approver.as_deref(),
        )
        .await
    {
        tracing::warn!(code = error.code, "Console notice email failed");
    }
    if let Err(error) = crate::auth::console::overview::collect_daily_totals(&control).await {
        tracing::warn!(code = error.code, "Console daily totals failed");
    }
    let outcomes = drain_lifecycle_once(state).await.unwrap_or_default();
    Ok((report, outcomes))
}

/// Drain lifecycle mail once with the configured transport + durable quota.
/// Disabled mail drains nothing (never pretends); misconfiguration errors.
pub async fn drain_lifecycle_once(state: &crate::AppState) -> Result<Vec<SendOutcome>, AppError> {
    let config = &state.lifecycle;
    // Console mail goes out while shop sign-up is closed too.
    if !config.registration_enabled && config.console_key.is_none() {
        return Ok(Vec::new());
    }
    if config.email_error.is_some() || !config.email.can_send() {
        return Err(AppError::delivery_unavailable());
    }
    let key = config
        .email
        .require_key()
        .map_err(|_| AppError::delivery_unavailable())?;
    let transport =
        lifecycle_transport(&config.email).map_err(|_| AppError::delivery_unavailable())?;
    let control = crate::db::require_pool(&state.control)?.clone();
    drain_once(
        &control,
        &key,
        transport.as_ref(),
        &lifecycle_quota(),
        "lifecycle-worker",
        crate::email::DRAIN_BATCH,
    )
    .await
    .map_err(|_| AppError::delivery_unavailable())
}

/// Bounded background worker: recovery + drain every tick, log-and-continue.
/// Wired in startup; never started by tests (call `recover_once` instead).
pub async fn run_recovery_worker(state: crate::AppState) {
    let mut timer = tokio::time::interval(Duration::from_secs(RECOVERY_TICK_SECS));
    timer.tick().await;
    loop {
        timer.tick().await;
        match recover_once(&state).await {
            Ok(_) => {}
            Err(error) => tracing::warn!("lifecycle recovery pass failed: {error:?}"),
        }
    }
}

// ---------------------------------------------------------------------------
// Console help for one person (CON-4, `docs/specs/platform.md`, Approved
// Console contract). The Console transaction already holds the operator
// lock; these take the address lock(s), then the person's credential lock,
// then reread the live row, so they serialize with sign-in, reset and
// signup exactly like the public paths.

/// Confirms a new email address from its inbox (Console email change).
pub const PURPOSE_EMAIL_CHANGE: &str = "email_change";
/// How long a Console email-change link stays open.
pub const EMAIL_CHANGE_TTL_SECS: i64 = 24 * 3600;

fn person_not_found() -> AppError {
    AppError::not_found("Person not found.")
}

fn account_changed() -> AppError {
    AppError::conflict("This account just changed. Try again.")
}

fn account_suspended() -> AppError {
    AppError::conflict("This account is suspended. Reactivate it first.")
}

pub(crate) fn email_taken() -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "email_taken",
        "Another account already uses this email.",
    )
}

/// The person's address now, read without a lock (the caller locks it,
/// then rereads).
async fn probe_identity_email_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
) -> Result<String, AppError> {
    sqlx::query_scalar(
        "SELECT email_normalized FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(identity_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(person_not_found)
}

/// Take two address locks in one fixed order, so two changes between the
/// same addresses never wait on each other.
async fn lock_email_pair_tx(
    tx: &mut Transaction<'_, Postgres>,
    first: &str,
    second: &str,
) -> Result<(), AppError> {
    let (low, high) = if first <= second {
        (first, second)
    } else {
        (second, first)
    };
    lock_email_tx(tx, low).await?;
    if high != low {
        lock_email_tx(tx, high).await?;
    }
    Ok(())
}

/// Address lock then credential lock for one person, returning the live
/// address (an address that changed while waiting asks to try again).
pub(crate) async fn console_lock_person_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
) -> Result<String, AppError> {
    let email = probe_identity_email_tx(tx, identity_id).await?;
    lock_email_tx(tx, &email).await?;
    acquire_credential_lock_tx(tx, identity_id).await?;
    if probe_identity_email_tx(tx, identity_id).await? != email {
        return Err(account_changed());
    }
    Ok(email)
}

/// Email a password reset link the Console asked for. The person must be
/// active, finished with setup and in an open shop, as for a reset they ask
/// for themselves. Returns the address it went to.
pub(crate) async fn console_send_reset_tx(
    tx: &mut Transaction<'_, Postgres>,
    ctx: &MailCtx,
    identity_id: &str,
) -> Result<String, AppError> {
    let email = console_lock_person_tx(tx, identity_id).await?;
    let (cred_ver, active, ready, in_open_shop): (i32, bool, bool, bool) = sqlx::query_as(concat!(
        "SELECT i.credential_version, i.is_active, ",
        crate::credential_ready_sql!("i."),
        ", EXISTS (
                 SELECT 1 FROM kawave_control.memberships m
                 JOIN kawave_control.businesses b ON b.business_id = m.business_id
                 WHERE m.identity_id = i.identity_id AND m.status = 'active'
                   AND b.status = 'ready'
               )
             FROM kawave_control.identities i WHERE i.identity_id = $1"
    ))
    .bind(identity_id)
    .fetch_one(&mut **tx)
    .await?;
    if !active {
        return Err(account_suspended());
    }
    if !ready {
        return Err(AppError::conflict(
            "This person has not finished setting up. Resend the setup email instead.",
        ));
    }
    if !in_open_shop {
        return Err(AppError::conflict(
            "This person is not in an open shop, so a reset would not let them in.",
        ));
    }
    revoke_live_caps_tx(tx, identity_id, PURPOSE_RESET).await?;
    let lead = "Khanect support sent you this link to reset your Khanect Kawave password. It expires in 1 hour. If you did not ask for help, ignore it.";
    mint_cap_with_mail_tx(
        tx,
        ctx,
        PURPOSE_RESET,
        CredentialPage::Reset,
        "Reset your Khanect Kawave password",
        lead,
        lead,
        &email,
        identity_id,
        None,
        "",
        cred_ver,
        RESET_TTL_SECS,
        None,
    )
    .await?;
    Ok(email)
}

/// Send a fresh setup link for the person's waiting signup, ending the old
/// one. `None` when nothing is waiting (setup finished, or the signup ran
/// out); an expired signup is marked expired, never renewed.
pub(crate) async fn console_resend_setup_tx(
    tx: &mut Transaction<'_, Postgres>,
    ctx: &MailCtx,
    identity_id: &str,
) -> Result<Option<String>, AppError> {
    let email = console_lock_person_tx(tx, identity_id).await?;
    let row: Option<(String, String, chrono::DateTime<chrono::Utc>)> = sqlx::query_as(concat!(
        "SELECT t.intent_id, t.business_id, t.expires_at
             FROM kawave_control.identities i
             JOIN kawave_control.signup_intents t
               ON t.email_normalized = i.email_normalized AND t.status = 'pending'
             WHERE i.identity_id = $1
               AND NOT ",
        crate::credential_ready_sql!("i."),
        " FOR UPDATE OF t"
    ))
    .bind(identity_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((intent_id, business_id, intent_exp)) = row else {
        return Ok(None);
    };
    let now: chrono::DateTime<chrono::Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
        .fetch_one(&mut **tx)
        .await?;
    if intent_exp <= now {
        sqlx::query(
            "UPDATE kawave_control.signup_intents
             SET status = 'expired', updated_at = clock_timestamp()
             WHERE intent_id = $1 AND status = 'pending'",
        )
        .bind(&intent_id)
        .execute(&mut **tx)
        .await?;
        return Ok(None);
    }
    revoke_live_caps_tx(tx, identity_id, PURPOSE_SETUP).await?;
    let lead = "Here is a fresh link to confirm your email for Khanect Kawave. Open it and enter the password you chose. The previous link no longer works.";
    mint_cap_with_mail_tx(
        tx,
        ctx,
        PURPOSE_SETUP,
        CredentialPage::Setup,
        "Confirm your email for Khanect Kawave",
        lead,
        lead,
        &email,
        identity_id,
        Some(intent_id.as_str()),
        business_id.as_str(),
        1,
        SETUP_TTL_SECS,
        Some(intent_exp),
    )
    .await?;
    Ok(Some(email))
}

/// The address a Console email change moves to: a valid email that is not
/// the person's own already.
pub(crate) fn new_email_for_change(raw: &str, current: &str) -> Result<String, AppError> {
    let email = normalize_email(raw);
    if !is_email_identifier(&email) || validate_email_address(&email).is_err() {
        return Err(AppError::validation("Enter a valid email address."));
    }
    if email == current {
        return Err(AppError::validation("This is already their email."));
    }
    Ok(email)
}

async fn email_used_by_other_tx(
    tx: &mut Transaction<'_, Postgres>,
    email: &str,
    identity_id: &str,
) -> Result<bool, AppError> {
    let used: Option<bool> = sqlx::query_scalar(
        "SELECT TRUE FROM kawave_control.identities
         WHERE email_normalized = $1 AND identity_id <> $2",
    )
    .bind(email)
    .bind(identity_id)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(used == Some(true))
}

/// Start moving a person to a new address: a confirm link goes to the new
/// inbox and nothing changes until it is opened. Returns `(old, new)`.
pub(crate) async fn console_start_email_change_tx(
    tx: &mut Transaction<'_, Postgres>,
    ctx: &MailCtx,
    identity_id: &str,
    new_email_raw: &str,
) -> Result<(String, String), AppError> {
    let old = probe_identity_email_tx(tx, identity_id).await?;
    let new = new_email_for_change(new_email_raw, &old)?;
    lock_email_pair_tx(tx, &old, &new).await?;
    acquire_credential_lock_tx(tx, identity_id).await?;
    let (live_email, cred_ver, active): (String, i32, bool) = sqlx::query_as(
        "SELECT email_normalized, credential_version, is_active
         FROM kawave_control.identities WHERE identity_id = $1 FOR UPDATE",
    )
    .bind(identity_id)
    .fetch_one(&mut **tx)
    .await?;
    if live_email != old {
        return Err(account_changed());
    }
    if !active {
        return Err(account_suspended());
    }
    if email_used_by_other_tx(tx, &new, identity_id).await? {
        return Err(email_taken());
    }
    revoke_live_caps_tx(tx, identity_id, PURPOSE_EMAIL_CHANGE).await?;
    let lead = "Khanect support was asked to move your Khanect Kawave account to this email. Open this link within 24 hours to confirm it. Until then you sign in with your old email. If you did not ask for this, ignore it.";
    mint_cap_with_mail_tx(
        tx,
        ctx,
        PURPOSE_EMAIL_CHANGE,
        CredentialPage::ConfirmEmail,
        "Confirm your new email for Khanect Kawave",
        lead,
        lead,
        &new,
        identity_id,
        None,
        "",
        cred_ver,
        EMAIL_CHANGE_TTL_SECS,
        None,
    )
    .await?;
    Ok((old, new))
}

#[derive(Debug, Clone, Serialize)]
pub struct EmailChangeOutcome {
    pub confirmed: bool,
}

/// Confirm a Console email change from the new inbox: the account moves to
/// the new address, every session and open link ends, and the person signs
/// in again with the new email and the same password.
pub async fn confirm_email_change(
    control: &PgPool,
    raw_token: &str,
) -> Result<EmailChangeOutcome, AppError> {
    if !cap_preread_ok(control, PURPOSE_EMAIL_CHANGE, raw_token).await? {
        return Err(AppError::unauthenticated());
    }
    // Lock-free discovery of both addresses; rechecked after the locks.
    let probe: Option<(String, String)> = sqlx::query_as(
        "SELECT c.email_normalized, i.email_normalized
         FROM kawave_control.lifecycle_caps c
         JOIN kawave_control.identities i ON i.identity_id = c.identity_id
         WHERE c.token_hash = $1 AND c.purpose = $2",
    )
    .bind(hash_token(raw_token))
    .bind(PURPOSE_EMAIL_CHANGE)
    .fetch_optional(control)
    .await?;
    let Some((new, old)) = probe else {
        return Err(AppError::unauthenticated());
    };
    let mut tx = control.begin().await?;
    lock_email_pair_tx(&mut tx, &old, &new).await?;
    let cap = consume_cap_tx(&mut tx, PURPOSE_EMAIL_CHANGE, raw_token).await?;
    let live: Option<(String, i32, bool)> = sqlx::query_as(
        "SELECT email_normalized, credential_version, is_active
         FROM kawave_control.identities WHERE identity_id = $1 FOR UPDATE",
    )
    .bind(&cap.identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((live_email, live_cred, active)) = live else {
        return Err(AppError::unauthenticated());
    };
    if !active || live_email != old || cap.email != new || live_cred != cap.credential_version {
        return Err(AppError::unauthenticated());
    }
    if email_used_by_other_tx(&mut tx, &new, &cap.identity_id).await? {
        return Err(email_taken());
    }
    sqlx::query(
        "UPDATE kawave_control.identities
         SET email_normalized = $2, credential_version = credential_version + 1,
             email_verified_at = clock_timestamp()
         WHERE identity_id = $1",
    )
    .bind(&cap.identity_id)
    .bind(&new)
    .execute(&mut *tx)
    .await?;
    crate::auth::credentials::revoke_all_identity_sessions_tx(&mut tx, &cap.identity_id).await?;
    revoke_all_live_caps_tx(&mut tx, &cap.identity_id).await?;
    crate::auth::console::audit::Entry::new(
        crate::auth::console::audit::Actor::System,
        "person.email_confirmed",
    )
    .target("person", &cap.identity_id)
    .before(serde_json::json!({ "email": old }))
    .after(serde_json::json!({ "email": new }))
    .write_tx(&mut tx)
    .await?;
    tx.commit().await?;
    Ok(EmailChangeOutcome { confirmed: true })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn email_masking_never_shows_local_part() {
        assert_eq!(mask_email("fixture@example.com"), "f***@example.com");
        assert_eq!(mask_email("a@example.com"), "a***@example.com");
        assert_eq!(mask_email("no-at-sign"), "***");
        assert!(!mask_email("fixture@example.com").contains("ixture"));
    }

    #[test]
    fn cap_token_shape_rejects_garbage() {
        assert!(!valid_cap_token(""));
        assert!(!valid_cap_token("has space"));
        assert!(!valid_cap_token("has/slash"));
        assert!(!valid_cap_token(&"x".repeat(257)));
        assert!(valid_cap_token(
            crate::email::new_capability_token().as_str()
        ));
    }

    #[test]
    fn signup_business_name_uses_the_shop_byte_limit() {
        assert!(validate_signup_fields("Alex Owner", "alex@example.test", "Al Noor").is_ok());
        assert_eq!(
            validate_signup_fields("   ", "alex@example.test", "Al Noor")
                .unwrap_err()
                .message,
            "Enter your name."
        );
        assert!(validate_signup_fields(&"n".repeat(200), "alex@example.test", "Al Noor").is_ok());
        assert_eq!(
            validate_signup_fields(&"n".repeat(201), "alex@example.test", "Al Noor")
                .unwrap_err()
                .message,
            "Use a shorter name (up to 200 characters)."
        );
        assert!(validate_signup_fields("Alex Owner", "alex@example.test", "  Al Noor  ").is_ok());
        let empty = validate_signup_fields("Alex Owner", "alex@example.test", "   ").unwrap_err();
        assert_eq!(empty.message, "Enter the shop name.");
        assert!(validate_signup_fields("Alex Owner", "alex@example.test", &"م".repeat(60)).is_ok());
        let arabic =
            validate_signup_fields("Alex Owner", "alex@example.test", &"م".repeat(61)).unwrap_err();
        assert_eq!(
            arabic.message,
            crate::domain::settings::shop_name_limit_message()
        );
        assert!(!arabic.message.contains("character"));
        let ascii = validate_signup_fields("Alex Owner", "alex@example.test", &"a".repeat(121))
            .unwrap_err();
        assert_eq!(ascii.message, arabic.message);
    }

    #[test]
    fn lifecycle_status_exposes_no_secrets() {
        let status = lifecycle_status(&LifecycleConfig::disabled());
        let rendered = serde_json::to_value(&status).unwrap();
        assert_eq!(rendered.as_object().unwrap().len(), 5);
        assert_eq!(rendered["registration_enabled"], false);
        assert_eq!(rendered["email_configured"], false);
        assert_eq!(rendered["signup_open"], false);
        assert_eq!(rendered["google_sign_in"], false);
        assert_eq!(rendered["google_signup_open"], false);
    }

    const _: () = {
        assert!(SETUP_TTL_SECS >= 3600);
        assert!(RESET_TTL_SECS >= 600);
        assert!(INTENT_TTL_SECS > SETUP_TTL_SECS);
        assert!(REQUEST_COOLDOWN_SECS >= 30);
        assert!(RECOVERY_BATCH <= 25);
    };
}

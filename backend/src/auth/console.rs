//! The Console: the product owner's own page for every shop
//! (`docs/specs/platform.md`, Console). Phase 1 is read-only except
//! approving a waiting shop.
//!
//! One person may use it: the active managed identity whose email equals
//! `KHANECT_CONSOLE_OWNER_EMAIL`. The email is always read from the control
//! plane by the session's identity id, never from client input. Any other
//! signed-in person (and everyone while the Console is off) gets
//! `404 not_found`, so the routes say nothing about who the owner is or what
//! the Console holds. The routes themselves are not hidden: the session
//! extractor runs first, so a signed-out request gets the usual `401` and a
//! write without the CSRF token the usual `403`.
//!
//! Reads come from `kawave_control` only. A shop's setup details come from
//! that shop's own `shop_settings` through a schema-pinned lease from
//! `resolve_registered_business`; this module never reads another schema by
//! qualified name and never sets a search path.

use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::PgPool;

use crate::AppState;
use crate::auth::credentials::acquire_credential_lock_tx;
use crate::auth::extract::AuthUser;
use crate::auth::shop_access::{self, ApprovedVia};
use crate::db::require_pool;
use crate::domain::business_access::{StepUp, check_step_up_tx, step_up};
use crate::error::AppError;

/// Who may use the Console. Unset: the Console is off.
pub const OWNER_ENV: &str = "KHANECT_CONSOLE_OWNER_EMAIL";
/// The most shops one list returns.
pub const SHOP_LIST_LIMIT: i64 = 500;

/// Read and check the Console owner address. `Ok(None)` when unset.
pub fn owner_from_value(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(raw) = raw.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    // The same normaliser as stored identity emails, so the comparison with
    // `email_normalized` holds for any address.
    let email = crate::auth::credentials::normalize_email(raw);
    crate::email::validate_email_address(&email)
        .map_err(|_| format!("{OWNER_ENV} is not a valid email address"))?;
    Ok(Some(email))
}

fn hidden() -> AppError {
    AppError::not_found("Not found.")
}

/// Whether this identity is the Console owner: the Console is on, the
/// identity is active and its stored email is the configured one.
pub async fn is_owner_identity(
    state: &AppState,
    control: &PgPool,
    identity_id: &str,
) -> Result<bool, AppError> {
    let Some(owner) = state.lifecycle.console_owner.as_deref() else {
        return Ok(false);
    };
    let matches: Option<bool> = sqlx::query_scalar(
        "SELECT email_normalized = $2 FROM kawave_control.identities
         WHERE identity_id = $1 AND is_active",
    )
    .bind(identity_id)
    .bind(owner)
    .fetch_optional(control)
    .await?;
    Ok(matches.unwrap_or(false))
}

/// The signed-in Console owner. Every Console handler takes this first.
#[derive(Debug, Clone)]
pub struct ConsoleOwner {
    pub identity_id: String,
    pub session_id: String,
}

/// `404 not_found` unless the session is the Console owner's managed session.
pub async fn require_owner(state: &AppState, user: &AuthUser) -> Result<ConsoleOwner, AppError> {
    // Legacy sessions carry no identity and never qualify.
    let Some(identity_id) = user.identity_id.as_deref() else {
        return Err(hidden());
    };
    if state.lifecycle.console_owner.is_none() {
        return Err(hidden());
    }
    let control = require_pool(&state.control)?;
    if !is_owner_identity(state, control, identity_id).await? {
        return Err(hidden());
    }
    Ok(ConsoleOwner {
        identity_id: identity_id.to_string(),
        session_id: user.session_id.clone(),
    })
}

/// Shops that finished setup and wait for approval.
pub async fn waiting_count(state: &AppState) -> Result<i64, AppError> {
    let control = require_pool(&state.control)?;
    let waiting: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.businesses
         WHERE access_status = 'pending' AND access_requested_at IS NOT NULL",
    )
    .fetch_one(control)
    .await?;
    Ok(waiting)
}

/// One shop in the list. No secrets: never the code or link hashes.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct ShopRow {
    pub business_id: String,
    pub shop_name: String,
    pub status: String,
    pub access_status: String,
    pub setup_finished: bool,
    pub owner_email: String,
    pub owner_name: String,
    pub members_active: i64,
    pub members_total: i64,
    pub created_at: DateTime<Utc>,
    pub requested_at: Option<DateTime<Utc>>,
    pub approved_at: Option<DateTime<Utc>>,
    pub approved_via: Option<String>,
    pub last_seen_at: Option<DateTime<Utc>>,
}

macro_rules! shop_select {
    () => {
        "
    SELECT b.business_id,
           b.display_name AS shop_name,
           b.status,
           b.access_status,
           (b.access_status = 'approved' OR b.access_requested_at IS NOT NULL) AS setup_finished,
           COALESCE((SELECT i.email_normalized
                     FROM kawave_control.memberships m
                     JOIN kawave_control.identities i ON i.identity_id = m.identity_id
                     WHERE m.business_id = b.business_id AND m.canonical_role = 'admin'
                     ORDER BY m.created_at, m.identity_id LIMIT 1), '') AS owner_email,
           COALESCE((SELECT i.display_name
                     FROM kawave_control.memberships m
                     JOIN kawave_control.identities i ON i.identity_id = m.identity_id
                     WHERE m.business_id = b.business_id AND m.canonical_role = 'admin'
                     ORDER BY m.created_at, m.identity_id LIMIT 1), '') AS owner_name,
           (SELECT count(*) FROM kawave_control.memberships m
             WHERE m.business_id = b.business_id AND m.status = 'active')::bigint AS members_active,
           (SELECT count(*) FROM kawave_control.memberships m
             WHERE m.business_id = b.business_id)::bigint AS members_total,
           b.created_at,
           b.access_requested_at AS requested_at,
           b.access_approved_at AS approved_at,
           b.access_approved_via AS approved_via,
           (SELECT max(s.last_seen_at) FROM kawave_control.sessions s
             WHERE s.business_id = b.business_id) AS last_seen_at
    FROM kawave_control.businesses b"
    };
}

/// Every shop: waiting shops that finished setup first (oldest request
/// first), then shops still in setup, then the rest, newest first.
pub async fn list_shops(state: &AppState) -> Result<Vec<ShopRow>, AppError> {
    let control = require_pool(&state.control)?;
    let query = concat!(
        shop_select!(),
        "
         ORDER BY CASE WHEN b.access_status = 'pending' AND b.access_requested_at IS NOT NULL THEN 0
                       WHEN b.access_status = 'pending' THEN 1
                       ELSE 2 END,
                  CASE WHEN b.access_status = 'pending' AND b.access_requested_at IS NOT NULL
                       THEN b.access_requested_at END ASC,
                  b.created_at DESC, b.business_id
         LIMIT $1"
    );
    Ok(sqlx::query_as::<_, ShopRow>(query)
        .bind(SHOP_LIST_LIMIT)
        .fetch_all(control)
        .await?)
}

/// A business id as stored: the canonical lowercase UUID text.
pub fn canonical_business_id(raw: &str) -> Result<String, AppError> {
    match uuid::Uuid::parse_str(raw) {
        Ok(id) if id.to_string() == raw => Ok(raw.to_string()),
        _ => Err(AppError::not_found("Shop not found.")),
    }
}

async fn find_shop(control: &PgPool, business_id: &str) -> Result<ShopRow, AppError> {
    let query = concat!(shop_select!(), " WHERE b.business_id = $1");
    sqlx::query_as::<_, ShopRow>(query)
        .bind(business_id)
        .fetch_optional(control)
        .await?
        .ok_or_else(|| AppError::not_found("Shop not found."))
}

/// What the shop chose in setup, from its own `shop_settings`.
#[derive(Debug, Clone, Serialize)]
pub struct ShopSetup {
    pub business_profile: crate::domain::settings::BusinessProfile,
    pub country_code: String,
    pub time_zone: String,
    pub base_currency: String,
    pub tax_status: String,
    pub business_address: Option<String>,
    pub business_phone: Option<String>,
    pub business_email: Option<String>,
    pub onboarding_completed_at: Option<DateTime<Utc>>,
}

/// One person in a shop.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct ShopMember {
    pub identity_id: String,
    pub email: String,
    pub display_name: String,
    pub role: String,
    pub status: String,
    pub joined_at: DateTime<Utc>,
    pub last_seen_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShopDetail {
    pub shop: ShopRow,
    pub setup: Option<ShopSetup>,
    pub members: Vec<ShopMember>,
}

/// One shop with its setup details and people. An unknown or malformed id
/// is `404`. Setup details are `None` for a shop that is not ready.
pub async fn shop_detail(state: &AppState, raw_business_id: &str) -> Result<ShopDetail, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let control = require_pool(&state.control)?;
    let shop = find_shop(control, &business_id).await?;
    let members = sqlx::query_as::<_, ShopMember>(
        "SELECT m.identity_id, i.email_normalized AS email, i.display_name,
                m.canonical_role AS role, m.status, m.created_at AS joined_at,
                (SELECT max(s.last_seen_at) FROM kawave_control.sessions s
                  WHERE s.business_id = m.business_id AND s.identity_id = m.identity_id)
                    AS last_seen_at
         FROM kawave_control.memberships m
         JOIN kawave_control.identities i ON i.identity_id = m.identity_id
         WHERE m.business_id = $1
         ORDER BY m.created_at, m.identity_id",
    )
    .bind(&business_id)
    .fetch_all(control)
    .await?;
    let setup = if shop.status == "ready" {
        match crate::tenancy::resolve_registered_business(state, &business_id).await {
            Ok(lease) => {
                let settings = crate::domain::settings::get_settings(lease.pool()).await?;
                Some(ShopSetup {
                    business_profile: settings.business_profile,
                    country_code: settings.country_code,
                    time_zone: settings.time_zone,
                    base_currency: settings.base_currency,
                    tax_status: settings.tax_status,
                    business_address: settings.business_address,
                    business_phone: settings.business_phone,
                    business_email: settings.business_email,
                    onboarding_completed_at: settings.onboarding_completed_at,
                })
            }
            Err(error) if error.code == "not_found" => None,
            Err(error) => return Err(error),
        }
    } else {
        None
    };
    Ok(ShopDetail {
        shop,
        setup,
        members,
    })
}

/// Prepare the owner's step-up proof from the current password or a Google
/// confirmation. Password work happens here, before any lock is taken.
pub async fn prepare_step_up(
    state: &AppState,
    owner: &ConsoleOwner,
    password: &str,
    google_confirmation: Option<&str>,
) -> Result<StepUp, AppError> {
    let control = require_pool(&state.control)?;
    step_up(control, &owner.identity_id, password, google_confirmation).await
}

/// Let a waiting shop in from the Console. The caller has already prepared
/// the step-up proof (password work happens before any lock). In one control
/// transaction: the identity's credential lock, the session and the owner
/// email rechecked, the proof checked against the live credential, then the
/// shop row locked and approved. `false` when the shop was not waiting: only
/// a shop that finished setup and asked for access is let in here, never one
/// still in setup or one already approved.
pub async fn approve_shop(
    state: &AppState,
    owner: &ConsoleOwner,
    raw_business_id: &str,
    proof: &StepUp,
) -> Result<bool, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let control = require_pool(&state.control)?;
    let configured = state
        .lifecycle
        .console_owner
        .as_deref()
        .ok_or_else(hidden)?;
    let mut tx = control.begin().await?;
    acquire_credential_lock_tx(&mut tx, &owner.identity_id).await?;
    let live: Option<(String, i32, String)> = sqlx::query_as(concat!(
        "SELECT i.email_normalized, i.credential_version, i.password_hash
         FROM kawave_control.sessions s
         JOIN kawave_control.identities i ON i.identity_id = s.identity_id
         WHERE s.session_id = $1 AND s.identity_id = $2
           AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
           AND s.credential_version = i.credential_version
           AND i.is_active AND ",
        crate::credential_ready_sql!("i.")
    ))
    .bind(&owner.session_id)
    .bind(&owner.identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((email, credential_version, password_hash)) = live else {
        return Err(AppError::unauthenticated());
    };
    if email != configured {
        return Err(hidden());
    }
    check_step_up_tx(
        &mut tx,
        proof,
        &owner.identity_id,
        &owner.session_id,
        credential_version,
        &password_hash,
    )
    .await?;
    let waiting: Option<bool> = sqlx::query_scalar(
        "SELECT access_status = 'pending' AND access_requested_at IS NOT NULL
         FROM kawave_control.businesses WHERE business_id = $1 FOR UPDATE",
    )
    .bind(&business_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(waiting) = waiting else {
        return Err(AppError::not_found("Shop not found."));
    };
    let approved = if waiting {
        shop_access::approve_tx(&mut tx, &business_id, ApprovedVia::Command).await?
    } else {
        false
    };
    // Committed either way, so a Google confirmation is spent like any other
    // checked step-up.
    tx.commit().await?;
    if approved {
        // The row says `command`; this line says who. Ids only, no email.
        tracing::info!(
            business_id,
            approver_identity_id = owner.identity_id.as_str(),
            source = "console",
            "shop access approved from the Console"
        );
    }
    Ok(approved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn owner_address_is_checked() {
        assert_eq!(owner_from_value(None), Ok(None));
        assert_eq!(owner_from_value(Some("")), Ok(None));
        assert_eq!(owner_from_value(Some("   ")), Ok(None));
        assert_eq!(
            owner_from_value(Some("  Owner@Example.COM ")),
            Ok(Some("owner@example.com".to_string()))
        );
        // Non-ASCII letters fold exactly as stored identity emails do.
        let unicode = "  ÖWNER@Bücher.Example ";
        assert_eq!(
            owner_from_value(Some(unicode)),
            Ok(Some(crate::auth::credentials::normalize_email(unicode)))
        );
        assert_eq!(
            owner_from_value(Some(unicode)),
            Ok(Some("öwner@bücher.example".to_string()))
        );
        let error = owner_from_value(Some("not an email")).expect_err("invalid address");
        assert!(error.contains(OWNER_ENV));
        assert!(!error.contains("not an email"), "never echo the value");
        assert!(owner_from_value(Some("a@b.com\r\nBcc: x@y.com")).is_err());
    }

    #[test]
    fn business_ids_must_be_canonical_uuids() {
        let id = "0b9a7f3e-6a47-4f5a-9d1e-7f3d6f0a1b22";
        assert_eq!(canonical_business_id(id).ok().as_deref(), Some(id));
        assert!(canonical_business_id("not-a-uuid").is_err());
        assert!(canonical_business_id(&id.to_uppercase()).is_err());
        assert!(canonical_business_id(&id.replace('-', "")).is_err());
    }
}

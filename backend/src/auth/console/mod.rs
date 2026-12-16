//! The Console: Khanect's own staff area for every shop
//! (`docs/specs/platform.md`, Approved Console contract). It has its own
//! accounts (`console_operators`), sessions and audit trail in
//! `kawave_control`, and no shop: a Console session never reaches shop
//! routes and a shop session never reaches Console routes.
//!
//! While `KHANECT_CONSOLE_TOTP_KEY` is unset the Console is off and every
//! Console route is `404 not_found`. Without a live Console session every
//! signed-in route is `404` too, so the routes say nothing about who uses it.
//!
//! Reads come from `kawave_control` only. A shop's setup details come from
//! that shop's own `shop_settings` through a schema-pinned lease from
//! `resolve_registered_business`; this module never reads another schema by
//! qualified name and never sets a search path.

pub mod account;
pub mod ai;
pub mod announcements;
pub mod audit;
pub mod factor;
pub mod mail;
pub mod operators;
pub mod overview;
pub mod people;
pub mod plans;
pub mod session;
pub mod settings;
pub mod shop_actions;
pub mod support;
pub mod system;
pub mod team;

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::AppState;
use crate::auth::console::audit::{Entry, TableAction, replay_tx};
use crate::auth::console::session::{ConsoleSession, recheck_tx};
use crate::auth::rate_limit::reserve_console_write;
use crate::auth::shop_access::{self, ApprovedVia};
use crate::db::require_pool;
use crate::error::AppError;

/// The most shops one list returns.
pub const SHOP_LIST_LIMIT: i64 = 500;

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
    pub declined_at: Option<DateTime<Utc>>,
    pub decline_reason: Option<String>,
    /// How many times the owner asked again after a decline (at most 1).
    pub rerequest_count: i32,
    pub info_requested_at: Option<DateTime<Utc>>,
    pub suspended_at: Option<DateTime<Utc>>,
    pub suspended_reason: Option<String>,
    pub closed_at: Option<DateTime<Utc>>,
    pub internal: bool,
    /// The stage a failed creation stopped at; empty otherwise.
    pub last_error: String,
    pub setup_nudged_at: Option<DateTime<Utc>>,
    /// When an owner last downloaded the shop's records (CON-9).
    pub last_export_at: Option<DateTime<Utc>>,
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
             WHERE s.business_id = b.business_id) AS last_seen_at,
           b.access_declined_at AS declined_at,
           b.access_decline_reason AS decline_reason,
           b.access_rerequest_count AS rerequest_count,
           b.access_info_requested_at AS info_requested_at,
           b.suspended_at,
           b.suspended_reason,
           b.closed_at,
           b.internal,
           b.last_error,
           b.setup_nudged_at,
           (SELECT max(x.created_at) FROM kawave_control.shop_exports x
             WHERE x.business_id = b.business_id) AS last_export_at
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
    pub business_profile: crate::domain::business_type::BusinessType,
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
    /// The person's job in this shop, once the shop can be read.
    #[sqlx(skip)]
    pub job: Option<crate::auth::job::Job>,
    pub status: String,
    pub joined_at: DateTime<Utc>,
    pub last_seen_at: Option<DateTime<Utc>>,
    pub membership_version: i32,
    /// The account can sign in at all (not suspended by the Console).
    pub account_active: bool,
    pub two_factor_on: bool,
    /// Too many wrong authenticator codes; waits or a Console unlock.
    pub two_factor_locked: bool,
    /// Too many wrong passwords from some address; waits or an unlock.
    pub sign_in_locked: bool,
    /// The account has no usable password yet (setup not finished).
    pub setup_pending: bool,
    pub sessions_open: i64,
    /// What the person may do in this shop; `None` while the shop is not
    /// ready to read.
    #[sqlx(skip)]
    pub permissions: Option<crate::domain::staff_permissions::PersonPermissions>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShopDetail {
    pub shop: ShopRow,
    pub setup: Option<ShopSetup>,
    pub members: Vec<ShopMember>,
    /// Invitations, newest first (pending ones can be resent or cancelled).
    pub invitations: Vec<crate::domain::business_access::InvitationRecord>,
    /// The plan in force, its trial and every limit with what is used.
    pub limits: plans::ShopLimits,
}

/// One shop with its setup details and people. An unknown or malformed id
/// is `404`. Setup details are `None` for a shop that is not ready.
pub async fn shop_detail(state: &AppState, raw_business_id: &str) -> Result<ShopDetail, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let control = require_pool(&state.control)?;
    let shop = find_shop(control, &business_id).await?;
    let mut members = sqlx::query_as::<_, ShopMember>(concat!(
        "SELECT m.identity_id, i.email_normalized AS email, i.display_name,
                m.canonical_role AS role, m.status, m.created_at AS joined_at,
                (SELECT max(s.last_seen_at) FROM kawave_control.sessions s
                  WHERE s.business_id = m.business_id AND s.identity_id = m.identity_id)
                    AS last_seen_at,
                m.membership_version, i.is_active AS account_active,
                (f.enabled_at IS NOT NULL) AS two_factor_on,
                COALESCE(f.locked_until > clock_timestamp(), FALSE) AS two_factor_locked,
                EXISTS (SELECT 1 FROM kawave_control.login_throttle t
                         WHERE right(t.throttle_key, char_length(i.email_normalized) + 1)
                               = E'\\n' || i.email_normalized
                           AND t.throttle_key NOT LIKE 'console:%'
                           AND t.blocked_until > clock_timestamp()) AS sign_in_locked,
                NOT (",
        crate::credential_ready_sql!("i."),
        ") AS setup_pending,
                (SELECT count(*) FROM kawave_control.sessions s
                  WHERE s.identity_id = m.identity_id AND s.revoked_at IS NULL
                    AND s.expires_at > clock_timestamp()) AS sessions_open
         FROM kawave_control.memberships m
         JOIN kawave_control.identities i ON i.identity_id = m.identity_id
         LEFT JOIN kawave_control.identity_two_factor f ON f.identity_id = m.identity_id
         WHERE m.business_id = $1
         ORDER BY m.created_at, m.identity_id"
    ))
    .bind(&business_id)
    .fetch_all(control)
    .await?;
    let invitations =
        sqlx::query_as::<_, crate::domain::business_access::InvitationRecord>(concat!(
            "SELECT invitation_id, email_normalized AS email, canonical_role AS role, ",
            crate::job_sql!("job", "canonical_role"),
            ", status,
                version, expires_at
         FROM kawave_control.invitations WHERE business_id = $1
         ORDER BY created_at DESC LIMIT 200",
        ))
        .bind(&business_id)
        .fetch_all(control)
        .await?;
    let setup = if shop.status == "ready" {
        match crate::tenancy::resolve_registered_business(state, &business_id).await {
            Ok(lease) => {
                fill_permissions(lease.pool(), &mut members).await?;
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
    let limits = plans::shop_limits(state, &business_id, shop.status == "ready").await?;
    Ok(ShopDetail {
        shop,
        setup,
        members,
        invitations,
        limits,
    })
}

/// Each person's permissions in the shop: the stored list, or the role's
/// defaults for someone not yet in the shop's own people table.
async fn fill_permissions(pool: &PgPool, members: &mut [ShopMember]) -> Result<(), AppError> {
    use crate::auth::capabilities::permission_views;
    use crate::auth::extract::Role;
    use crate::domain::staff_permissions::{PersonPermissions, load_people};
    let ids: Vec<String> = members.iter().map(|m| m.identity_id.clone()).collect();
    let mut stored = load_people(pool, &ids).await?;
    for member in members {
        member.permissions = match stored.remove(&member.identity_id) {
            Some(found) => Some(found),
            None => {
                let role = Role::parse(
                    crate::tenancy::CanonicalRole::parse(&member.role)?.domain_alias(),
                )?;
                let job = crate::auth::job::Job::of_role(role);
                Some(PersonPermissions {
                    job,
                    permissions: permission_views(job, &[]),
                    permissions_version: 1,
                })
            }
        };
        member.job = member.permissions.as_ref().map(|access| access.job);
    }
    Ok(())
}

/// Let a waiting shop in (a table action: code again, a reason and an
/// idempotency key). In one control transaction: the session rechecked
/// under the operator lock, an earlier result for the same key replayed,
/// then the shop row locked and approved, the audit row written and the
/// "you're in" email queued when Console mail works. `approved: false` when
/// the shop was not waiting: only a shop that finished setup and asked for
/// access is let in here, never one still in setup or one already approved.
pub async fn approve_shop(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    session::require_role(&session.operator.role, "shop.approve")?;
    if !session.stepped_up() {
        return Err(session::step_up_required());
    }
    let control = require_pool(&state.control)?;
    reserve_console_write(control, &session.operator.operator_id).await?;
    let mut tx = control.begin().await?;
    let role = recheck_tx(&mut tx, session, true).await?;
    session::require_role(&role, "shop.approve")?;
    if let Some(earlier) = replay_tx(
        &mut tx,
        &session.operator.operator_id,
        session.request_hash.as_deref(),
        &action.idempotency_key,
        "shop.approve",
        &business_id,
    )
    .await?
    {
        return Ok(earlier);
    }
    let waiting: Option<(bool, String)> = sqlx::query_as(
        "SELECT access_status = 'pending' AND access_requested_at IS NOT NULL, display_name
         FROM kawave_control.businesses WHERE business_id = $1 FOR UPDATE",
    )
    .bind(&business_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((waiting, shop_name)) = waiting else {
        return Err(AppError::not_found("Shop not found."));
    };
    let approved = if waiting {
        shop_access::approve_tx(&mut tx, &business_id, ApprovedVia::Console).await?
    } else {
        false
    };
    let response = json!({ "approved": approved });
    Entry::by(session, "shop.approve")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .before(json!({ "waiting": waiting }))
        .after(json!({ "access_status": if approved { "approved" } else { "unchanged" } }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    if approved && let Some(mail) = state.lifecycle.resolve_console_mail() {
        let admin: Option<String> = sqlx::query_scalar(
            "SELECT i.email_normalized
             FROM kawave_control.memberships m
             JOIN kawave_control.identities i ON i.identity_id = m.identity_id
             WHERE m.business_id = $1 AND m.canonical_role = 'admin'
             ORDER BY m.created_at, m.identity_id LIMIT 1",
        )
        .bind(&business_id)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(admin) = admin {
            mail::queue_shop_approved_tx(&mut tx, &mail, &business_id, &admin, &shop_name).await?;
        }
    }
    tx.commit().await?;
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn business_ids_must_be_canonical_uuids() {
        let id = "0b9a7f3e-6a47-4f5a-9d1e-7f3d6f0a1b22";
        assert_eq!(canonical_business_id(id).ok().as_deref(), Some(id));
        assert!(canonical_business_id("not-a-uuid").is_err());
        assert!(canonical_business_id(&id.to_uppercase()).is_err());
        assert!(canonical_business_id(&id.replace('-', "")).is_err());
    }
}

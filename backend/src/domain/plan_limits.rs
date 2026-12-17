//! Plan limits (CON-5, `docs/specs/platform.md`, Plans and limits).
//!
//! A shop's plan sets how many people, owners, accountants, cashiers,
//! locations, products and document emails a day it may have, and which
//! features are on. A null limit means no limit; a shop's allowance adds to
//! its plan's limit until the allowance ends. A shop whose trial has ended,
//! or that has no plan row, is on the default plan for new shops.
//!
//! A plan also includes a number of AI questions a month. That is not one of
//! these limits (0 is none, and there is no "no limit"); `ai::ledger` counts
//! them.
//!
//! Checks run inside the change's transaction. People are checked under the
//! shop's membership lock (the caller holds the business row); locations,
//! products and document emails take a per-shop lock for that limit first.
//! Going past a limit answers `409 plan_limit_reached`. Lowering a limit
//! below what a shop uses blocks new additions and removes nothing.

use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{PgConnection, Postgres, Transaction};

use crate::error::AppError;

/// Feature switches a plan may turn on.
pub const FEATURES: &[&str] = &["document_email"];

/// One limit a plan or allowance sets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Limit {
    Members,
    Owners,
    Accountants,
    Cashiers,
    Locations,
    Products,
    DocumentEmails,
}

impl Limit {
    pub const ALL: [Limit; 7] = [
        Limit::Members,
        Limit::Owners,
        Limit::Accountants,
        Limit::Cashiers,
        Limit::Locations,
        Limit::Products,
        Limit::DocumentEmails,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Limit::Members => "members",
            Limit::Owners => "owners",
            Limit::Accountants => "accountants",
            Limit::Cashiers => "cashiers",
            Limit::Locations => "locations",
            Limit::Products => "products",
            Limit::DocumentEmails => "document_emails",
        }
    }

    /// What the limit counts, as an owner's email names it.
    pub fn noun(self) -> &'static str {
        match self {
            Limit::Members => "people",
            Limit::Owners => "owners",
            Limit::Accountants => "accountants",
            Limit::Cashiers => "cashiers",
            Limit::Locations => "locations",
            Limit::Products => "products",
            Limit::DocumentEmails => "document emails a day",
        }
    }

    pub fn parse(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|limit| limit.key() == key)
    }

    /// The limit counting a membership role (`admin` is the owner).
    fn for_role(role: &str) -> Option<Self> {
        match role {
            "admin" => Some(Limit::Owners),
            "accountant" => Some(Limit::Accountants),
            "cashier" => Some(Limit::Cashiers),
            _ => None,
        }
    }

    fn of(self, plan: &PlanLimits) -> Option<i32> {
        match self {
            Limit::Members => plan.max_members,
            Limit::Owners => plan.max_owners,
            Limit::Accountants => plan.max_accountants,
            Limit::Cashiers => plan.max_cashiers,
            Limit::Locations => plan.max_locations,
            Limit::Products => plan.max_products,
            Limit::DocumentEmails => plan.max_document_emails_per_day,
        }
    }

    /// "Your plan allows 3 people."
    fn sentence(self, allowed: i64) -> String {
        let (one, many) = match self {
            Limit::Members => ("person", "people"),
            Limit::Owners => ("owner", "owners"),
            Limit::Accountants => ("accountant", "accountants"),
            Limit::Cashiers => ("cashier", "cashiers"),
            Limit::Locations => ("location", "locations"),
            Limit::Products => ("product", "products"),
            Limit::DocumentEmails => ("document email a day", "document emails a day"),
        };
        let noun = if allowed == 1 { one } else { many };
        format!("Your plan allows {allowed} {noun}. Contact Kawave for more.")
    }
}

/// The limits a plan sets; `None` means no limit.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, serde::Deserialize, sqlx::FromRow)]
pub struct PlanLimits {
    pub max_members: Option<i32>,
    pub max_owners: Option<i32>,
    pub max_accountants: Option<i32>,
    pub max_cashiers: Option<i32>,
    pub max_locations: Option<i32>,
    pub max_products: Option<i32>,
    pub max_document_emails_per_day: Option<i32>,
}

/// The plan a shop is on now.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct PlanInForce {
    pub plan_id: String,
    pub name: String,
    #[sqlx(flatten)]
    #[serde(flatten)]
    pub limits: PlanLimits,
    /// AI questions a month on Kawave's key; 0 is none (`docs/specs/ai.md`).
    pub ai_questions_per_month: i32,
    pub features: Vec<String>,
    /// The plan the Console chose, when a trial on it has ended.
    pub trial_plan_id: Option<String>,
    pub trial_ends_at: Option<DateTime<Utc>>,
    pub trial_ended: bool,
}

/// One limit as a shop stands against it.
#[derive(Debug, Clone, Serialize)]
pub struct LimitUse {
    pub limit: &'static str,
    /// The plan's limit plus any running allowance; `None` is no limit.
    pub allowed: Option<i64>,
    pub used: i64,
    /// The running allowance, if any.
    pub extra: Option<i32>,
    pub extra_ends_at: Option<DateTime<Utc>>,
}

pub fn limit_reached(limit: Limit, allowed: i64, used: i64) -> AppError {
    let mut error = AppError::new(
        axum::http::StatusCode::CONFLICT,
        "plan_limit_reached",
        limit.sentence(allowed),
    );
    error.details = Some(serde_json::json!({
        "limit": limit.key(),
        "allowed": allowed,
        "used": used,
    }));
    error
}

pub fn feature_off(feature: &'static str) -> AppError {
    let what = match feature {
        "document_email" => "emailing documents",
        _ => "this",
    };
    let mut error = AppError::new(
        axum::http::StatusCode::CONFLICT,
        "plan_feature_off",
        format!("Your plan does not include {what}. Contact Kawave for more."),
    );
    error.details = Some(serde_json::json!({ "feature": feature }));
    error
}

/// The shop's plan now: its chosen plan while any trial runs, otherwise
/// the default plan. `None` only when no plan applies (no row and no
/// default), which means no limits.
pub async fn plan_in_force(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<Option<PlanInForce>, AppError> {
    Ok(sqlx::query_as::<_, PlanInForce>(
        "WITH chosen AS (
             SELECT plan_id, trial_ends_at,
                    trial_ends_at IS NOT NULL AND trial_ends_at <= clock_timestamp() AS ended
             FROM kawave_control.business_plans WHERE business_id = $1
         ), fallback AS (
             SELECT plan_id FROM kawave_control.console_plans WHERE is_default
         )
         SELECT p.plan_id, p.name, p.max_members, p.max_owners, p.max_accountants,
                p.max_cashiers, p.max_locations, p.max_products,
                p.max_document_emails_per_day, p.ai_questions_per_month, p.features,
                CASE WHEN c.ended THEN c.plan_id END AS trial_plan_id,
                c.trial_ends_at, COALESCE(c.ended, false) AS trial_ended
         FROM (SELECT 1) one
         LEFT JOIN chosen c ON true
         JOIN kawave_control.console_plans p ON p.plan_id = CASE
             WHEN c.plan_id IS NULL OR c.ended THEN (SELECT plan_id FROM fallback)
             ELSE c.plan_id END",
    )
    .bind(business_id)
    .fetch_optional(conn)
    .await?)
}

/// Each managed shop's plan name and AI questions a month now, for the
/// shops whose plan includes any. The same rule as `plan_in_force`.
pub(crate) async fn ai_questions_by_shop(
    conn: &mut PgConnection,
) -> Result<Vec<(String, String, i32)>, AppError> {
    Ok(sqlx::query_as(
        "SELECT b.business_id, p.name, p.ai_questions_per_month
         FROM kawave_control.businesses b
         LEFT JOIN kawave_control.business_plans c
           ON c.business_id = b.business_id
          AND (c.trial_ends_at IS NULL OR c.trial_ends_at > clock_timestamp())
         JOIN kawave_control.console_plans p
           ON p.plan_id = COALESCE(c.plan_id,
                  (SELECT plan_id FROM kawave_control.console_plans WHERE is_default))
         WHERE p.ai_questions_per_month > 0",
    )
    .fetch_all(conn)
    .await?)
}

/// AI questions a month in the default plan, where a shop goes when its
/// trial ends.
pub(crate) async fn default_ai_questions(conn: &mut PgConnection) -> Result<i32, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT ai_questions_per_month FROM kawave_control.console_plans WHERE is_default",
    )
    .fetch_optional(conn)
    .await?
    .unwrap_or(0))
}

/// Running allowances by limit: (extra, ends at).
async fn allowances(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<Vec<(String, i32, Option<DateTime<Utc>>)>, AppError> {
    Ok(sqlx::query_as(
        "SELECT limit_key, extra, ends_at FROM kawave_control.business_allowances
         WHERE business_id = $1 AND (ends_at IS NULL OR ends_at > clock_timestamp())",
    )
    .bind(business_id)
    .fetch_all(conn)
    .await?)
}

/// What the shop may have for `limit`: the plan's limit plus a running
/// allowance, or `None` for no limit.
async fn allowed(
    conn: &mut PgConnection,
    business_id: &str,
    limit: Limit,
) -> Result<Option<i64>, AppError> {
    let Some(plan) = plan_in_force(conn, business_id).await? else {
        return Ok(None);
    };
    let Some(base) = limit.of(&plan.limits) else {
        return Ok(None);
    };
    let extra: Option<i32> = sqlx::query_scalar(
        "SELECT extra FROM kawave_control.business_allowances
         WHERE business_id = $1 AND limit_key = $2
           AND (ends_at IS NULL OR ends_at > clock_timestamp())",
    )
    .bind(business_id)
    .bind(limit.key())
    .fetch_optional(conn)
    .await?;
    Ok(Some(i64::from(base) + i64::from(extra.unwrap_or(0))))
}

/// People holding or invited to a seat in the shop, leaving out
/// `except_identity`, optionally only those with `role`.
async fn seats(
    conn: &mut PgConnection,
    business_id: &str,
    except_identity: Option<&str>,
    role: Option<&str>,
) -> Result<i64, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM kawave_control.memberships
                  WHERE business_id = $1 AND status = 'active'
                    AND ($2::text IS NULL OR identity_id <> $2)
                    AND ($3::text IS NULL OR canonical_role = $3))
              + (SELECT count(*) FROM kawave_control.invitations
                  WHERE business_id = $1 AND status = 'pending'
                    AND expires_at > clock_timestamp()
                    AND ($2::text IS NULL OR recipient_identity_id <> $2)
                    AND ($3::text IS NULL OR canonical_role = $3))",
    )
    .bind(business_id)
    .bind(except_identity)
    .bind(role)
    .fetch_one(conn)
    .await?)
}

/// How one person's change grows the shop's seats.
#[derive(Debug, Clone, Copy)]
pub struct SeatChange<'a> {
    pub identity_id: &'a str,
    pub role: &'a str,
    /// The person takes a seat they did not hold (invited, joining,
    /// reactivated). Accepting an invitation holds the seat already, so it
    /// counts as taking it: the invitation is left out of the count.
    pub takes_seat: bool,
    /// The person's role is new to them.
    pub role_changes: bool,
}

/// Refuse a people change past the shop's limits. The caller holds the
/// shop's business row.
pub async fn ensure_seat_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    change: SeatChange<'_>,
) -> Result<(), AppError> {
    let mut checks = Vec::new();
    if change.takes_seat {
        checks.push((Limit::Members, None));
    }
    if (change.takes_seat || change.role_changes)
        && let Some(limit) = Limit::for_role(change.role)
    {
        checks.push((limit, Some(change.role)));
    }
    for (limit, role) in checks {
        let Some(allowed) = allowed(tx, business_id, limit).await? else {
            continue;
        };
        let others = seats(tx, business_id, Some(change.identity_id), role).await?;
        if others + 1 > allowed {
            return Err(limit_reached(limit, allowed, others));
        }
    }
    Ok(())
}

/// The shop whose schema this connection is pinned to, when the control
/// plane knows it.
async fn business_here(conn: &mut PgConnection) -> Result<Option<String>, AppError> {
    let control: bool =
        sqlx::query_scalar("SELECT to_regclass('kawave_control.business_plans') IS NOT NULL")
            .fetch_one(&mut *conn)
            .await?;
    if !control {
        return Ok(None);
    }
    Ok(sqlx::query_scalar(
        "SELECT business_id FROM kawave_control.businesses WHERE schema_name = current_schema()",
    )
    .fetch_optional(conn)
    .await?)
}

/// What the shop in this schema uses of a limit that lives in its schema.
async fn used_here(
    conn: &mut PgConnection,
    business_id: &str,
    limit: Limit,
) -> Result<i64, AppError> {
    let query = match limit {
        Limit::Locations => {
            "SELECT count(*) FROM inventory_locations WHERE is_active AND id <> 'loc_transit'"
        }
        Limit::Products => "SELECT count(*) FROM products WHERE is_active",
        Limit::DocumentEmails => {
            "SELECT count(*) FROM document_deliveries
             WHERE business_id = $1 AND created_at > now() - interval '24 hours'"
        }
        _ => return Err(AppError::internal()),
    };
    Ok(sqlx::query_scalar(query)
        .bind(business_id)
        .fetch_one(conn)
        .await?)
}

/// Take the shop's lock for `limit` early, before a table lock that a
/// check later in the same transaction would otherwise wait behind.
pub async fn lock_limit_tx(
    tx: &mut Transaction<'_, Postgres>,
    limit: Limit,
) -> Result<(), AppError> {
    crate::domain::business_lock::lock_business_key(tx, &format!("plan_limit:{}", limit.key()))
        .await
}

/// Refuse adding `adding` locations, products or document emails past the
/// limit of the shop this transaction's schema belongs to.
pub async fn ensure_room_here_tx(
    tx: &mut Transaction<'_, Postgres>,
    limit: Limit,
    adding: i64,
) -> Result<(), AppError> {
    if adding <= 0 {
        return Ok(());
    }
    let Some(business_id) = business_here(tx).await? else {
        return Ok(());
    };
    lock_limit_tx(tx, limit).await?;
    let Some(allowed) = allowed(tx, &business_id, limit).await? else {
        return Ok(());
    };
    let used = used_here(tx, &business_id, limit).await?;
    if used + adding > allowed {
        return Err(limit_reached(limit, allowed, used));
    }
    Ok(())
}

/// Refuse a feature the plan of the shop in this schema leaves off.
pub async fn ensure_feature_here_tx(
    tx: &mut Transaction<'_, Postgres>,
    feature: &'static str,
) -> Result<(), AppError> {
    let Some(business_id) = business_here(tx).await? else {
        return Ok(());
    };
    match plan_in_force(tx, &business_id).await? {
        Some(plan) if !plan.features.iter().any(|on| on == feature) => Err(feature_off(feature)),
        _ => Ok(()),
    }
}

/// The shop's people against its people limit, for Settings › Team.
pub async fn people_use(conn: &mut PgConnection, business_id: &str) -> Result<LimitUse, AppError> {
    let allowed = allowed(conn, business_id, Limit::Members).await?;
    let used = seats(conn, business_id, None, None).await?;
    Ok(LimitUse {
        limit: Limit::Members.key(),
        allowed,
        used,
        extra: None,
        extra_ends_at: None,
    })
}

/// Every limit as the shop stands against it, for the Console. `here` is
/// a connection pinned to the shop's schema, or `None` while the shop is
/// not ready (its schema limits then show nothing used).
pub async fn shop_use(
    control: &mut PgConnection,
    here: Option<&mut PgConnection>,
    business_id: &str,
) -> Result<(Option<PlanInForce>, Vec<LimitUse>), AppError> {
    let plan = plan_in_force(control, business_id).await?;
    let running = allowances(control, business_id).await?;
    let mut uses = Vec::with_capacity(Limit::ALL.len());
    let mut here = here;
    for limit in Limit::ALL {
        let allowance = running.iter().find(|(key, _, _)| key == limit.key());
        let base = plan.as_ref().and_then(|plan| limit.of(&plan.limits));
        let allowed = base.map(|base| {
            i64::from(base) + i64::from(allowance.map(|(_, extra, _)| *extra).unwrap_or(0))
        });
        let used = match limit {
            Limit::Members => seats(control, business_id, None, None).await?,
            Limit::Owners => seats(control, business_id, None, Some("admin")).await?,
            Limit::Accountants => seats(control, business_id, None, Some("accountant")).await?,
            Limit::Cashiers => seats(control, business_id, None, Some("cashier")).await?,
            _ => match here.as_deref_mut() {
                Some(conn) => used_here(conn, business_id, limit).await?,
                None => 0,
            },
        };
        uses.push(LimitUse {
            limit: limit.key(),
            allowed,
            used,
            extra: allowance.map(|(_, extra, _)| *extra),
            extra_ends_at: allowance.and_then(|(_, _, ends)| *ends),
        });
    }
    Ok((plan, uses))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refusal_names_the_limit_in_plain_words() {
        let error = limit_reached(Limit::Members, 3, 3);
        assert_eq!(error.code, "plan_limit_reached");
        assert_eq!(
            error.message,
            "Your plan allows 3 people. Contact Kawave for more."
        );
        assert_eq!(
            error.details,
            Some(serde_json::json!({"limit": "members", "allowed": 3, "used": 3}))
        );
        assert_eq!(
            limit_reached(Limit::Owners, 1, 1).message,
            "Your plan allows 1 owner. Contact Kawave for more."
        );
    }

    #[test]
    fn limit_keys_round_trip() {
        for limit in Limit::ALL {
            assert_eq!(Limit::parse(limit.key()), Some(limit));
        }
        assert_eq!(Limit::parse("tills"), None);
    }
}

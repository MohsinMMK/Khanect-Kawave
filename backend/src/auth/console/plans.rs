//! Console plans and limits (CON-5, `docs/specs/platform.md`, Plans and
//! limits): the plan list, adding and editing a plan, moving shops to a
//! plan with an optional trial, and one shop's own allowance.
//!
//! Every change is super-admin only and follows the Console write pattern:
//! code again, a reason, an idempotency key and one audit row (plus a row
//! per shop when shops move) in the same control transaction. The limits
//! themselves are enforced where shops add things
//! (`crate::domain::plan_limits`).

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{Postgres, Transaction};

use crate::AppState;
use crate::auth::console::audit::{Entry, TableAction};
use crate::auth::console::canonical_business_id;
use crate::auth::console::mail::ShopNotice;
use crate::auth::console::session::ConsoleSession;
use crate::auth::console::shop_actions::{Begun, begin, tell_owners_tx};
use crate::db::require_pool;
use crate::domain::plan_limits::{FEATURES, Limit, LimitUse, PlanInForce, PlanLimits};
use crate::error::AppError;

/// The most shops one plan change moves.
pub const SHOPS_PER_CHANGE: usize = 200;

/// One plan in the list, with how many shops chose it.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct PlanView {
    pub plan_id: String,
    pub name: String,
    #[sqlx(flatten)]
    #[serde(flatten)]
    pub limits: PlanLimits,
    /// AI questions a month on Kawave's key; 0 is none.
    pub ai_questions_per_month: i32,
    pub features: Vec<String>,
    pub is_default: bool,
    pub version: i32,
    pub shop_count: i64,
    pub updated_at: DateTime<Utc>,
}

/// A plan as the Console writes it.
#[derive(Debug, Clone)]
pub struct PlanWrite {
    pub name: String,
    pub limits: PlanLimits,
    pub ai_questions_per_month: i32,
    pub features: Vec<String>,
    pub is_default: bool,
}

/// The shop's plan, trial and every limit, for the shop's Limits tab.
#[derive(Debug, Clone, Serialize)]
pub struct ShopLimits {
    pub plan: Option<PlanInForce>,
    pub limits: Vec<LimitUse>,
}

/// A plan id as stored; anything else is `404`.
fn plan_id(raw: &str) -> Result<String, AppError> {
    let chars = raw.chars().count();
    if (1..=64).contains(&chars)
        && raw
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        Ok(raw.to_string())
    } else {
        Err(AppError::not_found("Plan not found."))
    }
}

pub async fn list_plans(state: &AppState) -> Result<Vec<PlanView>, AppError> {
    let control = require_pool(&state.control)?;
    Ok(sqlx::query_as::<_, PlanView>(
        "SELECT p.plan_id, p.name, p.max_members, p.max_owners, p.max_accountants,
                p.max_cashiers, p.max_locations, p.max_products,
                p.max_document_emails_per_day, p.ai_questions_per_month, p.features,
                p.is_default, p.version,
                (SELECT count(*) FROM kawave_control.business_plans b
                  WHERE b.plan_id = p.plan_id)::bigint AS shop_count,
                p.updated_at
         FROM kawave_control.console_plans p
         ORDER BY p.is_default DESC, lower(p.name)",
    )
    .fetch_all(control)
    .await?)
}

/// A plan write, checked: the name trimmed, limits in range and features
/// from the fixed list.
fn checked(write: &PlanWrite) -> Result<(String, Vec<String>), AppError> {
    let name = write.name.trim();
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err(AppError::validation("Give the plan a short name."));
    }
    let limits = &write.limits;
    let at_least =
        |value: Option<i32>, least: i32| value.is_none_or(|n| (least..=100_000).contains(&n));
    if !(at_least(limits.max_members, 1)
        && at_least(limits.max_owners, 1)
        && at_least(limits.max_accountants, 0)
        && at_least(limits.max_cashiers, 0)
        && at_least(limits.max_locations, 1)
        && at_least(limits.max_products, 0)
        && at_least(limits.max_document_emails_per_day, 0))
    {
        return Err(AppError::validation(
            "Each limit is a whole number up to 100000; people, owners and locations start at 1.",
        ));
    }
    if !(0..=100_000).contains(&write.ai_questions_per_month) {
        return Err(AppError::validation(
            "AI questions a month is a whole number from 0 to 100000.",
        ));
    }
    let mut features = Vec::new();
    for feature in &write.features {
        if !FEATURES.contains(&feature.as_str()) {
            return Err(AppError::validation("Choose features from the list."));
        }
        if !features.contains(feature) {
            features.push(feature.clone());
        }
    }
    Ok((name.to_string(), features))
}

fn name_taken(error: sqlx::Error) -> AppError {
    match &error {
        sqlx::Error::Database(db) if db.constraint() == Some("console_plans_name_key") => {
            AppError::conflict("Another plan has this name.")
        }
        _ => AppError::from(error),
    }
}

async fn plan_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    plan_id: &str,
) -> Result<PlanView, AppError> {
    sqlx::query_as::<_, PlanView>(
        "SELECT p.plan_id, p.name, p.max_members, p.max_owners, p.max_accountants,
                p.max_cashiers, p.max_locations, p.max_products,
                p.max_document_emails_per_day, p.ai_questions_per_month, p.features,
                p.is_default, p.version,
                (SELECT count(*) FROM kawave_control.business_plans b
                  WHERE b.plan_id = p.plan_id)::bigint AS shop_count,
                p.updated_at
         FROM kawave_control.console_plans p WHERE p.plan_id = $1",
    )
    .bind(plan_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Plan not found."))
}

/// Make `plan_id` the one default plan.
async fn take_default_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    plan_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.console_plans
         SET is_default = false, version = version + 1, updated_at = clock_timestamp()
         WHERE is_default AND plan_id <> $1",
    )
    .bind(plan_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn create_plan(
    state: &AppState,
    session: &ConsoleSession,
    write: &PlanWrite,
    action: &TableAction,
) -> Result<Value, AppError> {
    let (name, features) = checked(write)?;
    let mut tx = match begin(
        state,
        session,
        "plans",
        &action.idempotency_key,
        "plan.create",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    // One plan change at a time keeps the single default.
    sqlx::query("LOCK TABLE kawave_control.console_plans IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut *tx)
        .await?;
    let plan_id = crate::ids::new_id();
    if write.is_default {
        take_default_tx(&mut tx, &plan_id).await?;
    }
    let limits = &write.limits;
    sqlx::query(
        "INSERT INTO kawave_control.console_plans
             (plan_id, name, max_members, max_owners, max_accountants, max_cashiers,
              max_locations, max_products, max_document_emails_per_day, features, is_default,
              ai_questions_per_month)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
    )
    .bind(&plan_id)
    .bind(&name)
    .bind(limits.max_members)
    .bind(limits.max_owners)
    .bind(limits.max_accountants)
    .bind(limits.max_cashiers)
    .bind(limits.max_locations)
    .bind(limits.max_products)
    .bind(limits.max_document_emails_per_day)
    .bind(&features)
    .bind(write.is_default)
    .bind(write.ai_questions_per_month)
    .execute(&mut *tx)
    .await
    .map_err(name_taken)?;
    let plan = plan_tx(&mut tx, &plan_id).await?;
    let response = serde_json::to_value(&plan).map_err(|_| AppError::internal())?;
    Entry::by(session, "plan.create")
        .target("plans", "plans")
        .reason(&action.reason)
        .after(response.clone())
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Edit a plan. Lowering a limit below what a shop uses blocks new
/// additions there and removes nothing. The default plan stays the
/// default until another plan takes it.
pub async fn update_plan(
    state: &AppState,
    session: &ConsoleSession,
    raw_plan_id: &str,
    write: &PlanWrite,
    expected_version: i32,
    action: &TableAction,
) -> Result<Value, AppError> {
    let (name, features) = checked(write)?;
    let plan_id = plan_id(raw_plan_id)?;
    let mut tx = match begin(
        state,
        session,
        &plan_id,
        &action.idempotency_key,
        "plan.update",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    sqlx::query("LOCK TABLE kawave_control.console_plans IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut *tx)
        .await?;
    let before = plan_tx(&mut tx, &plan_id).await?;
    if before.version != expected_version {
        return Err(AppError::version_conflict(before.version));
    }
    if before.is_default && !write.is_default {
        return Err(AppError::validation(
            "New shops need a default plan. Make another plan the default instead.",
        ));
    }
    if write.is_default {
        take_default_tx(&mut tx, &plan_id).await?;
    }
    let limits = &write.limits;
    sqlx::query(
        "UPDATE kawave_control.console_plans
         SET name = $2, max_members = $3, max_owners = $4, max_accountants = $5,
             max_cashiers = $6, max_locations = $7, max_products = $8,
             max_document_emails_per_day = $9, features = $10, is_default = $11,
             ai_questions_per_month = $12,
             version = version + 1, updated_at = clock_timestamp()
         WHERE plan_id = $1",
    )
    .bind(&plan_id)
    .bind(&name)
    .bind(limits.max_members)
    .bind(limits.max_owners)
    .bind(limits.max_accountants)
    .bind(limits.max_cashiers)
    .bind(limits.max_locations)
    .bind(limits.max_products)
    .bind(limits.max_document_emails_per_day)
    .bind(&features)
    .bind(write.is_default)
    .bind(write.ai_questions_per_month)
    .execute(&mut *tx)
    .await
    .map_err(name_taken)?;
    let plan = plan_tx(&mut tx, &plan_id).await?;
    let response = serde_json::to_value(&plan).map_err(|_| AppError::internal())?;
    Entry::by(session, "plan.update")
        .target("plan", &plan_id)
        .reason(&action.reason)
        .before(serde_json::to_value(&before).map_err(|_| AppError::internal())?)
        .after(response.clone())
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// The calendar day of `at` in `zone`, as an email names it ("30 November
/// 2026"). The Console sends an end as the close of the operator's chosen day,
/// so the operator's zone gives back the day they picked.
async fn day_in_zone_tx(
    tx: &mut Transaction<'_, Postgres>,
    at: DateTime<Utc>,
    zone: &str,
) -> Result<String, AppError> {
    Ok(
        sqlx::query_scalar("SELECT to_char($1::timestamptz AT TIME ZONE $2, 'FMDD FMMonth YYYY')")
            .bind(at)
            .bind(zone)
            .fetch_one(&mut **tx)
            .await?,
    )
}

/// Move shops to a plan, with a trial end or none. When the trial ends the
/// shop is on the default plan.
pub async fn set_shop_plans(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_ids: &[String],
    raw_plan_id: &str,
    trial_ends_at: Option<DateTime<Utc>>,
    action: &TableAction,
) -> Result<Value, AppError> {
    if raw_business_ids.is_empty() || raw_business_ids.len() > SHOPS_PER_CHANGE {
        return Err(AppError::validation("Choose up to 200 shops."));
    }
    let mut business_ids = Vec::with_capacity(raw_business_ids.len());
    for raw in raw_business_ids {
        let id = canonical_business_id(raw)?;
        if !business_ids.contains(&id) {
            business_ids.push(id);
        }
    }
    business_ids.sort();
    if trial_ends_at.is_some_and(|ends| ends <= Utc::now()) {
        return Err(AppError::validation("Choose a trial end in the future."));
    }
    let plan_id = plan_id(raw_plan_id)?;
    let mut tx = match begin(
        state,
        session,
        &plan_id,
        &action.idempotency_key,
        "plan.assign",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let plan = plan_tx(&mut tx, &plan_id).await?;
    // Shop rows in id order, the membership lock every people change takes.
    let found: Vec<(String, String)> = sqlx::query_as(
        "SELECT business_id, display_name FROM kawave_control.businesses
         WHERE business_id = ANY($1) ORDER BY business_id FOR UPDATE",
    )
    .bind(&business_ids)
    .fetch_all(&mut *tx)
    .await?;
    if found.len() != business_ids.len() {
        return Err(AppError::not_found("Shop not found."));
    }
    for (business_id, shop_name) in &found {
        let before: Option<(String, Option<DateTime<Utc>>)> = sqlx::query_as(
            "SELECT plan_id, trial_ends_at FROM kawave_control.business_plans
             WHERE business_id = $1",
        )
        .bind(business_id)
        .fetch_optional(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO kawave_control.business_plans (business_id, plan_id, trial_ends_at)
             VALUES ($1, $2, $3)
             ON CONFLICT (business_id) DO UPDATE
             SET plan_id = EXCLUDED.plan_id, trial_ends_at = EXCLUDED.trial_ends_at,
                 version = kawave_control.business_plans.version + 1,
                 updated_at = clock_timestamp()",
        )
        .bind(business_id)
        .bind(&plan_id)
        .bind(trial_ends_at)
        .execute(&mut *tx)
        .await?;
        // A shop with no row is already on the default plan.
        let changed = match &before {
            Some((id, ends)) => *id != plan_id || *ends != trial_ends_at,
            None => !plan.is_default || trial_ends_at.is_some(),
        };
        Entry::by(session, "shop.plan")
            .target("business", business_id)
            .business(business_id)
            .reason(&action.reason)
            .before(json!({
                "plan_id": before.as_ref().map(|(id, _)| id),
                "trial_ends_at": before.as_ref().and_then(|(_, ends)| *ends),
            }))
            .after(json!({ "plan_id": plan_id, "plan": plan.name, "trial_ends_at": trial_ends_at }))
            .write_tx(&mut tx)
            .await?;
        // The owners hear of a real change, before a limit surprises them.
        if changed {
            let mut message = format!("Khanect moved {shop_name} to the {} plan.", plan.name);
            if let Some(ends) = trial_ends_at {
                let day = day_in_zone_tx(&mut tx, ends, &session.operator.time_zone).await?;
                message.push_str(&format!(" The trial ends on {day}."));
            }
            tell_owners_tx(
                state,
                &mut tx,
                business_id,
                shop_name,
                ShopNotice::PlanChanged,
                &message,
                false,
            )
            .await?;
        }
    }
    let response = json!({ "moved": business_ids.len(), "plan_id": plan_id });
    Entry::by(session, "plan.assign")
        .target("plan", &plan_id)
        .reason(&action.reason)
        .after(json!({ "business_ids": business_ids, "trial_ends_at": trial_ends_at }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Give one shop extra room on one limit until an end date or for good,
/// or remove it (`extra` none).
pub async fn set_allowance(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    limit_key: &str,
    extra: Option<i32>,
    ends_at: Option<DateTime<Utc>>,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let limit = Limit::parse(limit_key).ok_or_else(|| AppError::validation("Choose a limit."))?;
    if extra.is_some_and(|n| !(1..=100_000).contains(&n)) {
        return Err(AppError::validation(
            "Give a whole number from 1 to 100000.",
        ));
    }
    if extra.is_some() && ends_at.is_some_and(|ends| ends <= Utc::now()) {
        return Err(AppError::validation("Choose an end date in the future."));
    }
    let mut tx = match begin(
        state,
        session,
        &business_id,
        &action.idempotency_key,
        "shop.allowance",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let shop = crate::auth::console::shop_actions::lock_shop_tx(&mut tx, &business_id).await?;
    let before: Option<(i32, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT extra, ends_at FROM kawave_control.business_allowances
         WHERE business_id = $1 AND limit_key = $2",
    )
    .bind(&business_id)
    .bind(limit.key())
    .fetch_optional(&mut *tx)
    .await?;
    match extra {
        Some(extra) => {
            sqlx::query(
                "INSERT INTO kawave_control.business_allowances
                     (business_id, limit_key, extra, ends_at, created_by_operator_id)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (business_id, limit_key) DO UPDATE
                 SET extra = EXCLUDED.extra, ends_at = EXCLUDED.ends_at,
                     created_by_operator_id = EXCLUDED.created_by_operator_id,
                     created_at = clock_timestamp()",
            )
            .bind(&business_id)
            .bind(limit.key())
            .bind(extra)
            .bind(ends_at)
            .bind(&session.operator.operator_id)
            .execute(&mut *tx)
            .await?;
        }
        None => {
            sqlx::query(
                "DELETE FROM kawave_control.business_allowances
                 WHERE business_id = $1 AND limit_key = $2",
            )
            .bind(&business_id)
            .bind(limit.key())
            .execute(&mut *tx)
            .await?;
        }
    }
    let response = json!({ "limit": limit.key(), "extra": extra, "ends_at": ends_at });
    Entry::by(session, "shop.allowance")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .before(json!({
            "limit": limit.key(),
            "extra": before.map(|(extra, _)| extra),
            "ends_at": before.and_then(|(_, ends)| ends),
        }))
        .after(response.clone())
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    // Owners hear of a real change; clearing room that was never given is not one.
    let changed = match extra {
        Some(value) => before != Some((value, ends_at)),
        None => before.is_some(),
    };
    if changed {
        let message = match (extra, ends_at) {
            (Some(extra), Some(ends)) => format!(
                "Khanect gave {} room for {extra} more {} until {}.",
                shop.shop_name,
                limit.noun(),
                day_in_zone_tx(&mut tx, ends, &session.operator.time_zone).await?
            ),
            (Some(extra), None) => format!(
                "Khanect gave {} room for {extra} more {}.",
                shop.shop_name,
                limit.noun()
            ),
            (None, _) => format!(
                "Khanect ended the extra room for {} in {}. The plan's own limit applies again.",
                limit.noun(),
                shop.shop_name
            ),
        };
        tell_owners_tx(
            state,
            &mut tx,
            &business_id,
            &shop.shop_name,
            ShopNotice::PlanChanged,
            &message,
            false,
        )
        .await?;
    }
    tx.commit().await?;
    Ok(response)
}

/// The shop's plan and every limit with what it uses. Locations, products
/// and document emails are read through the shop's schema-pinned lease and
/// show nothing used while the shop is not ready.
pub async fn shop_limits(
    state: &AppState,
    business_id: &str,
    ready: bool,
) -> Result<ShopLimits, AppError> {
    let control = require_pool(&state.control)?;
    let mut control_conn = control.acquire().await?;
    let lease = if ready {
        match crate::tenancy::resolve_registered_business(state, business_id).await {
            Ok(lease) => Some(lease),
            Err(error) if error.code == "not_found" => None,
            Err(error) => return Err(error),
        }
    } else {
        None
    };
    let mut here = match &lease {
        Some(lease) => Some(lease.pool().acquire().await?),
        None => None,
    };
    let (plan, limits) =
        crate::domain::plan_limits::shop_use(&mut control_conn, here.as_deref_mut(), business_id)
            .await?;
    Ok(ShopLimits { plan, limits })
}

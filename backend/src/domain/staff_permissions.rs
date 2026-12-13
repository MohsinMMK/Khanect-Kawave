//! Per-person staff permissions (owner decision 12 Oct 2026, migration 0083).
//!
//! The job sets defaults (`Capability::allowed`); the owner replaces a
//! person's whole adjustment set behind current-password step-up. Only
//! differences from the job's default are stored. Owners/admins are never
//! adjustable. Every change is compare-and-set on `users.permissions_version`
//! and audited as `staff.permissions_update`; a role or job change clears the set and
//! bumps the version (`reset_for_role_change_tx`). Sessions read adjustments
//! on every request, so a change applies on the person's next request without
//! signing them out.
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Transaction};

use crate::auth::capabilities::{
    Capability, PermissionOverride, PermissionView, parse_overrides, permission_views_with,
};
use crate::auth::extract::{AuthUser, Role};
use crate::auth::job::Job;
use crate::domain::business_access::{ConsoleChange, ManagedActor};
use crate::error::AppError;
use crate::ids::new_id;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionsReplace {
    pub overrides: BTreeMap<String, bool>,
    pub expected_permissions_version: i32,
    #[serde(default)]
    pub current_password: String,
    /// Managed businesses only: Google step-up for people without a password.
    #[serde(default)]
    pub google_confirmation: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct StaffPermissionsView {
    pub user_id: String,
    pub permissions: Vec<PermissionView>,
    pub permissions_version: i32,
}

/// Permissions block attached to each person in the team / user lists.
#[derive(Debug, Clone, Serialize)]
pub struct PersonPermissions {
    /// The person's record already carries its job.
    #[serde(skip)]
    pub job: Job,
    pub permissions: Vec<PermissionView>,
    pub permissions_version: i32,
}

/// One person's job and stored adjustments (unknown keys dropped), in one
/// read so the two always agree.
pub async fn load_access(
    executor: impl sqlx::PgExecutor<'_>,
    user_id: &str,
) -> Result<(Job, Vec<PermissionOverride>), AppError> {
    type AccessRow = (String, Option<String>, Vec<String>, Vec<bool>);
    let row: Option<AccessRow> = sqlx::query_as(
        "SELECT u.role, u.job,
                ARRAY(SELECT o.permission FROM staff_permission_adjustments o
                      WHERE o.user_id = u.id ORDER BY o.permission),
                ARRAY(SELECT o.allowed FROM staff_permission_adjustments o
                      WHERE o.user_id = u.id ORDER BY o.permission)
         FROM users u WHERE u.id = $1",
    )
    .bind(user_id)
    .fetch_optional(executor)
    .await?;
    let (role, job, keys, allowed) = row.ok_or_else(AppError::unauthenticated)?;
    Ok((
        Job::stored(Role::parse(&role)?, job.as_deref()),
        parse_overrides(keys, allowed),
    ))
}

/// A person's own stored adjustments, without their job's defaults.
async fn personal_overrides(
    executor: impl sqlx::PgExecutor<'_>,
    user_id: &str,
) -> Result<Vec<PermissionOverride>, AppError> {
    let rows: Vec<(String, bool)> = sqlx::query_as(
        "SELECT permission, allowed FROM staff_permission_overrides
         WHERE user_id = $1 ORDER BY permission",
    )
    .bind(user_id)
    .fetch_all(executor)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(key, allowed)| Capability::parse(&key).map(|key| (key, allowed)))
        .collect())
}

/// One job's defaults from `{"job/permission": allowed}`.
fn grants_for(job: Job, all: &BTreeMap<String, bool>) -> Vec<PermissionOverride> {
    all.iter()
        .filter_map(|(name, allowed)| {
            let (stored_job, key) = name.split_once('/')?;
            let key = Capability::parse(key)?;
            (stored_job == job.as_str() && key.adjustable(job)).then_some((key, *allowed))
        })
        .collect()
}

/// The shop's own job defaults (migration 0137), per job; unknown keys and
/// rows a job cannot adjust are dropped.
pub async fn all_job_grants(
    executor: impl sqlx::PgExecutor<'_>,
) -> Result<BTreeMap<Job, Vec<PermissionOverride>>, AppError> {
    let rows: Vec<(String, String, bool)> = sqlx::query_as(
        "SELECT job, permission, allowed FROM job_permission_defaults ORDER BY job, permission",
    )
    .fetch_all(executor)
    .await?;
    let mut grants: BTreeMap<Job, Vec<PermissionOverride>> = BTreeMap::new();
    for (job, key, allowed) in rows {
        if let (Some(job), Some(key)) = (Job::parse(&job), Capability::parse(&key))
            && key.adjustable(job)
        {
            grants.entry(job).or_default().push((key, allowed));
        }
    }
    Ok(grants)
}

/// (user id, role, job, permissions version, override keys, override allowed,
/// the shop's job defaults as `{"job/permission": allowed}`).
type PersonRow = (
    String,
    String,
    Option<String>,
    i32,
    Vec<String>,
    Vec<bool>,
    sqlx::types::Json<BTreeMap<String, bool>>,
);

/// Permission blocks for many people of one business (team / user lists).
/// Roles come from the local `users` projection that enforcement reads.
pub async fn load_people(
    executor: impl sqlx::PgExecutor<'_>,
    user_ids: &[String],
) -> Result<BTreeMap<String, PersonPermissions>, AppError> {
    let rows: Vec<PersonRow> = sqlx::query_as(
        "SELECT u.id, u.role, u.job, u.permissions_version,
                ARRAY(SELECT o.permission FROM staff_permission_overrides o
                      WHERE o.user_id = u.id ORDER BY o.permission),
                ARRAY(SELECT o.allowed FROM staff_permission_overrides o
                      WHERE o.user_id = u.id ORDER BY o.permission),
                (SELECT COALESCE(jsonb_object_agg(d.job || '/' || d.permission, d.allowed), '{}')
                 FROM job_permission_defaults d)
         FROM users u WHERE u.id = ANY($1)",
    )
    .bind(user_ids)
    .fetch_all(executor)
    .await?;
    rows.into_iter()
        .map(|(id, role, job, version, keys, allowed, grants)| {
            let job = Job::stored(Role::parse(&role)?, job.as_deref());
            let job_grants = grants_for(job, &grants.0);
            let mut overrides = parse_overrides(keys, allowed);
            overrides.extend(job_grants.iter().copied());
            Ok((
                id,
                PersonPermissions {
                    job,
                    permissions: permission_views_with(job, &job_grants, &overrides),
                    permissions_version: version,
                },
            ))
        })
        .collect()
}

/// Give a person a job under the role they already hold. A real change
/// starts them again from the new job's defaults, like a role change.
pub async fn set_job_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: &str,
    job: Job,
) -> Result<(), AppError> {
    let row: Option<(String, Option<String>)> =
        sqlx::query_as("SELECT role, job FROM users WHERE id = $1 FOR UPDATE")
            .bind(user_id)
            .fetch_optional(&mut **tx)
            .await?;
    let (role, stored) = row.ok_or_else(|| AppError::not_found("Staff member not found."))?;
    if Job::stored(Role::parse(&role)?, stored.as_deref()) == job {
        return Ok(());
    }
    sqlx::query("UPDATE users SET job = $2 WHERE id = $1")
        .bind(user_id)
        .bind(job.to_stored())
        .execute(&mut **tx)
        .await?;
    reset_for_role_change_tx(tx, user_id).await
}

/// Role changes start the person again from the new role's defaults. Runs in
/// the caller's role-change transaction so no session ever sees an old
/// adjustment under a new role, and bumps the version so a concurrent
/// owner save based on the old role conflicts.
pub async fn reset_for_role_change_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: &str,
) -> Result<(), AppError> {
    sqlx::query("DELETE FROM staff_permission_overrides WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    sqlx::query(
        "UPDATE users SET permissions_version = permissions_version + 1, updated_at = clock_timestamp()
         WHERE id = $1",
    )
    .bind(user_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

fn field_errors(fields: BTreeMap<String, &'static str>, message: &str) -> AppError {
    let mut error = AppError::validation(message);
    error.details = Some(serde_json::json!({ "fields": fields }));
    error
}

/// Parse request keys. Unknown keys are a 400 before any password work.
fn parse_request(overrides: &BTreeMap<String, bool>) -> Result<Vec<PermissionOverride>, AppError> {
    let mut parsed = Vec::with_capacity(overrides.len());
    let mut unknown = BTreeMap::new();
    for (key, allowed) in overrides {
        match Capability::parse(key).filter(|key| Capability::PERSONAL.contains(key)) {
            Some(capability) => parsed.push((capability, *allowed)),
            None => {
                unknown.insert(key.clone(), "unknown");
            }
        }
    }
    if unknown.is_empty() {
        Ok(parsed)
    } else {
        Err(field_errors(
            unknown,
            "One of these permissions does not exist. Reload the page and try again.",
        ))
    }
}

/// Keep only real differences from the job's default. A key that cannot be
/// adjusted for the job is accepted only when it repeats the default.
fn normalize_for_job(
    job: Job,
    grants: &[PermissionOverride],
    requested: &[PermissionOverride],
) -> Result<Vec<PermissionOverride>, AppError> {
    let mut rejected = BTreeMap::new();
    let mut kept = Vec::new();
    for (key, allowed) in requested {
        if *allowed == key.effective(job, grants) {
            continue;
        }
        if key.adjustable(job) {
            kept.push((*key, *allowed));
        } else {
            rejected.insert(key.as_str().to_string(), "not_adjustable");
        }
    }
    if !rejected.is_empty() {
        return Err(field_errors(
            rejected,
            "This permission cannot be changed for this job.",
        ));
    }
    kept.sort();
    Ok(kept)
}

fn normalized_stored(
    job: Job,
    grants: &[PermissionOverride],
    stored: &[PermissionOverride],
) -> Vec<PermissionOverride> {
    let mut kept: Vec<_> = stored
        .iter()
        .copied()
        .filter(|(key, allowed)| key.adjustable(job) && *allowed != key.effective(job, grants))
        .collect();
    kept.sort();
    kept
}

/// Shared replacement once the caller holds its authority locks and proof.
/// `actor_user_id` is the stored author of the adjustments; a Console change
/// (`console`) is audited with no staff actor and `actor_kind` `console`.
async fn replace_locked(
    tx: &mut Transaction<'_, Postgres>,
    actor_user_id: &str,
    business_id: Option<&str>,
    target: &str,
    requested: &[PermissionOverride],
    expected_version: i32,
    console: Option<&ConsoleChange<'_>>,
) -> Result<StaffPermissionsView, AppError> {
    let row: Option<(String, Option<String>, bool, i32)> = sqlx::query_as(
        "SELECT role, job, is_active, permissions_version FROM users WHERE id = $1 FOR UPDATE",
    )
    .bind(target)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((role, job, true, version)) = row else {
        return Err(AppError::not_found("Staff member not found."));
    };
    let role = Role::parse(&role)?;
    if role == Role::Owner {
        return Err(field_errors(
            BTreeMap::from([("user_id".to_string(), "owner_target")]),
            "Owners and admins always have every permission.",
        ));
    }
    let job = Job::stored(role, job.as_deref());
    let grants = all_job_grants(&mut **tx)
        .await?
        .remove(&job)
        .unwrap_or_default();
    let with_grants = |personal: &[PermissionOverride]| {
        let mut all = personal.to_vec();
        all.extend(grants.iter().copied());
        permission_views_with(job, &grants, &all)
    };
    let wanted = normalize_for_job(job, &grants, requested)?;
    let stored = normalized_stored(job, &grants, &personal_overrides(&mut **tx, target).await?);
    if wanted == stored {
        // Content-idempotent: a retry of a saved change, or a save that
        // changes nothing, returns the current state without a new version.
        return Ok(StaffPermissionsView {
            user_id: target.to_string(),
            permissions: with_grants(&stored),
            permissions_version: version,
        });
    }
    if version != expected_version {
        return Err(AppError::version_conflict(version));
    }
    sqlx::query("DELETE FROM staff_permission_overrides WHERE user_id = $1")
        .bind(target)
        .execute(&mut **tx)
        .await?;
    for (key, allowed) in &wanted {
        sqlx::query(
            "INSERT INTO staff_permission_overrides (user_id, permission, allowed, updated_by)
             VALUES ($1, $2, $3, $4)",
        )
        .bind(target)
        .bind(key.as_str())
        .bind(allowed)
        .bind(actor_user_id)
        .execute(&mut **tx)
        .await?;
    }
    let next = version.checked_add(1).ok_or_else(AppError::internal)?;
    sqlx::query(
        "UPDATE users SET permissions_version = $2, updated_at = clock_timestamp() WHERE id = $1",
    )
    .bind(target)
    .bind(next)
    .execute(&mut **tx)
    .await?;
    let summary: BTreeMap<&str, bool> = wanted
        .iter()
        .map(|(key, allowed)| (key.as_str(), *allowed))
        .collect();
    let changed: Vec<&str> = Capability::PERSONAL
        .into_iter()
        .filter(|key| {
            let before: Vec<_> = stored.iter().chain(&grants).copied().collect();
            let after: Vec<_> = wanted.iter().chain(&grants).copied().collect();
            key.effective(job, &before) != key.effective(job, &after)
        })
        .map(Capability::as_str)
        .collect();
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'staff.permissions_update', 'user', $3, $4)",
    )
    .bind(new_id())
    .bind(console.is_none().then_some(actor_user_id))
    .bind(target)
    .bind(match console {
        Some(change) => change.payload(
            business_id.unwrap_or_default(),
            serde_json::json!({
                "role": role.as_str(),
                "job": job.as_str(),
                "prior_version": version,
                "version": next,
                "overrides": summary,
                "changed": changed,
            }),
        ),
        None => serde_json::json!({
            "business_id": business_id,
            "role": role.as_str(),
            "job": job.as_str(),
            "prior_version": version,
            "version": next,
            "overrides": summary,
            "changed": changed,
        }),
    })
    .execute(&mut **tx)
    .await?;
    Ok(StaffPermissionsView {
        user_id: target.to_string(),
        permissions: with_grants(&wanted),
        permissions_version: next,
    })
}

/// Managed business: `member_manage` admin, current-password step-up, then
/// the business_access lock order (credential locks, business row, actor
/// recheck) before the target row.
pub async fn replace_managed(
    actor: &ManagedActor,
    target: &str,
    request: PermissionsReplace,
) -> Result<StaffPermissionsView, AppError> {
    // Canonical form: actor rows, credential locks and memberships all use
    // the lowercase hyphenated identity ID.
    let target = &crate::tenancy::actor_id_for_identity(target)
        .map_err(|_| AppError::not_found("Staff member not found."))?;
    let requested = parse_request(&request.overrides)?;
    let proof = crate::domain::business_access::step_up(
        &actor.control,
        &actor.meta.identity_id,
        &request.current_password,
        request.google_confirmation.as_deref(),
    )
    .await?;
    let mut tx = actor.pool.begin().await?;
    crate::domain::business_access::lock_actor(&mut tx, actor, &[target], true, Some(&proof))
        .await?;
    let status: Option<String> = sqlx::query_scalar(
        "SELECT status FROM kawave_control.memberships WHERE business_id = $1 AND identity_id = $2",
    )
    .bind(&actor.meta.business_id)
    .bind(target)
    .fetch_optional(&mut *tx)
    .await?;
    if status.as_deref() != Some("active") {
        return Err(AppError::not_found("Staff member not found."));
    }
    let view = replace_locked(
        &mut tx,
        &actor.meta.actor_user_id,
        Some(&actor.meta.business_id),
        target,
        &requested,
        request.expected_permissions_version,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(view)
}

/// Console change of one person's adjustments (CON-4). The caller holds
/// `console_lock_shop_tx` with the target and the shop's oldest active owner,
/// who is stored as the author (`updated_by` must be a person in the shop);
/// the audit row says the Console made it.
pub async fn replace_console_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    owner_actor_id: &str,
    target: &str,
    overrides: &BTreeMap<String, bool>,
    expected_version: i32,
    change: &ConsoleChange<'_>,
) -> Result<StaffPermissionsView, AppError> {
    let requested = parse_request(overrides)?;
    let status: Option<String> = sqlx::query_scalar(
        "SELECT status FROM kawave_control.memberships WHERE business_id = $1 AND identity_id = $2",
    )
    .bind(business_id)
    .bind(target)
    .fetch_optional(&mut **tx)
    .await?;
    if status.as_deref() != Some("active") {
        return Err(AppError::not_found("Staff member not found."));
    }
    replace_locked(
        tx,
        owner_actor_id,
        Some(business_id),
        target,
        &requested,
        expected_version,
        Some(change),
    )
    .await
}

/// Legacy business step-up: the owner's current password, verified before
/// any transaction opens. Returns the hash it was checked against, which
/// `recheck_legacy_owner_tx` confirms is unchanged under the auth lock.
pub(crate) async fn prove_legacy_owner(
    pool: &PgPool,
    actor_id: &str,
    password: String,
) -> Result<String, AppError> {
    if password.is_empty() || password.len() > 2048 {
        return Err(AppError::unauthenticated());
    }
    let stored_hash: Option<String> =
        sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1 AND is_active")
            .bind(actor_id)
            .fetch_optional(pool)
            .await?;
    let Some(stored_hash) = stored_hash else {
        return Err(AppError::unauthenticated());
    };
    if !crate::auth::credentials::verify_reentry_bounded(
        pool,
        &format!("user:{actor_id}"),
        password,
        stored_hash.clone(),
    )
    .await?
    {
        return Err(AppError::unauthenticated());
    }
    Ok(stored_hash)
}

/// Inside the change's transaction: takes the owner's auth lock and checks
/// they are still the active owner with the password that was proved.
pub(crate) async fn recheck_legacy_owner_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    stored_hash: &str,
) -> Result<(), AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("user-auth:{actor_id}"))
        .execute(&mut **tx)
        .await?;
    let live: Option<(String, String, bool)> =
        sqlx::query_as("SELECT password_hash, role, is_active FROM users WHERE id = $1 FOR SHARE")
            .bind(actor_id)
            .fetch_optional(&mut **tx)
            .await?;
    match live {
        Some((hash, role, true)) if hash == stored_hash && role == Role::Owner.as_str() => Ok(()),
        _ => Err(AppError::unauthenticated()),
    }
}

/// Legacy business: the owner, current password verified before the
/// transaction and rechecked unchanged under the owner's auth lock.
pub async fn replace_legacy(
    pool: &PgPool,
    actor: &AuthUser,
    target: &str,
    request: PermissionsReplace,
) -> Result<StaffPermissionsView, AppError> {
    if actor.role != Role::Owner {
        return Err(AppError::forbidden());
    }
    if target.is_empty() || target.len() > 128 {
        return Err(AppError::not_found("Staff member not found."));
    }
    let requested = parse_request(&request.overrides)?;
    let stored_hash = prove_legacy_owner(pool, &actor.id, request.current_password).await?;
    let mut tx = pool.begin().await?;
    recheck_legacy_owner_tx(&mut tx, &actor.id, &stored_hash).await?;
    let view = replace_locked(
        &mut tx,
        &actor.id,
        None,
        target,
        &requested,
        request.expected_permissions_version,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(view)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_keys_must_be_personal_permissions() {
        let ok = BTreeMap::from([("price_override".to_string(), true)]);
        assert_eq!(
            parse_request(&ok).unwrap(),
            vec![(Capability::PriceOverride, true)]
        );
        for key in ["teleport", "member_manage", "financial_export", ""] {
            let error = parse_request(&BTreeMap::from([(key.to_string(), true)])).unwrap_err();
            assert_eq!(error.code, "validation_failed");
            assert_eq!(
                error.details.unwrap()["fields"][key],
                serde_json::json!("unknown")
            );
        }
    }

    #[test]
    fn normalization_drops_defaults_and_rejects_non_adjustable_changes() {
        let requested = [
            (Capability::PriceOverride, true),
            (Capability::SaleReturn, true),
            (Capability::CorrectionIssue, false),
            (Capability::PartyWrite, false),
        ];
        assert_eq!(
            normalize_for_job(Job::Cashier, &[], &requested).unwrap(),
            vec![
                (Capability::PriceOverride, true),
                (Capability::PartyWrite, false)
            ]
        );
        let error = normalize_for_job(Job::Cashier, &[], &[(Capability::CorrectionIssue, true)])
            .unwrap_err();
        assert_eq!(
            error.details.unwrap()["fields"]["correction_issue"],
            serde_json::json!("not_adjustable")
        );
        assert!(
            normalize_for_job(Job::Accountant, &[], &[(Capability::PriceOverride, false)]).is_ok()
        );
        assert!(normalize_for_job(Job::Owner, &[], &[(Capability::PriceOverride, false)]).is_err());
    }

    #[test]
    fn stored_rows_compare_after_job_normalization() {
        // A stale row that is no longer a difference (or not adjustable)
        // does not make an identical request look like a change.
        let stored = [
            (Capability::CorrectionIssue, true),
            (Capability::SaleReturn, true),
            (Capability::Backdate, true),
        ];
        assert_eq!(
            normalized_stored(Job::Cashier, &[], &stored),
            vec![(Capability::Backdate, true)]
        );
    }
}

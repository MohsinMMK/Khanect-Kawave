//! Job permission defaults (12 Dec 2026, migration 0137): the owner's own
//! starting permissions for each job. A person's own adjustment for a
//! permission wins; without one their job's default applies; with no row at
//! all the built-in default (`Capability::allowed`) applies, as before.
//! Only adjustable permissions can be changed for a job, the same rule as
//! for one person. Price changes and earlier-date posting are never a job
//! default (docs/policies.md): they stay per-person grants only, so they are
//! left out of the matrix and a job value that differs from the built-in is
//! refused `per_person_only`.
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::PgPool;

use crate::auth::capabilities::{Capability, PermissionOverride};
use crate::auth::job::Job;
use crate::domain::business_access::{ManagedActor, StepUp, lock_actor};
use crate::domain::staff_permissions::{all_job_grants, recheck_legacy_owner_tx};
use crate::error::AppError;
use crate::ids::new_id;

/// Permissions only ever granted to one person, never to a whole job.
pub const PER_PERSON_ONLY: [Capability; 2] = [Capability::PriceOverride, Capability::Backdate];

/// The permissions a job default may hold.
fn job_keys() -> impl Iterator<Item = Capability> {
    Capability::PERSONAL
        .into_iter()
        .filter(|key| !PER_PERSON_ONLY.contains(key))
}

/// Jobs that take defaults. The owner always has everything.
pub const JOBS: [Job; 6] = [
    Job::Manager,
    Job::Accountant,
    Job::Cashier,
    Job::Waiter,
    Job::Kitchen,
    Job::Housekeeping,
];

#[derive(Debug, Serialize)]
pub struct JobRow {
    pub job: Job,
    pub label: &'static str,
    pub base_role: &'static str,
    pub member_count: i64,
    pub custom: bool,
}

#[derive(Debug, Serialize)]
pub struct JobPermissions {
    pub jobs: Vec<JobRow>,
    pub capabilities: Vec<Capability>,
    /// Each job's starting value for every listed permission.
    pub grants: BTreeMap<Job, BTreeMap<Capability, bool>>,
    /// Which permissions the owner may change for each job.
    pub adjustable: BTreeMap<Job, Vec<Capability>>,
    pub version: i32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JobPermissionsWrite {
    pub grants: BTreeMap<String, BTreeMap<String, bool>>,
    pub expected_version: i32,
    #[serde(default)]
    pub current_password: String,
    /// Managed businesses only: Google step-up for an owner without a password.
    #[serde(default)]
    pub google_confirmation: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JobPermissionsReset {
    pub expected_version: i32,
    #[serde(default)]
    pub current_password: String,
    #[serde(default)]
    pub google_confirmation: Option<String>,
}

/// The owner changing the defaults, with the password step-up already
/// proved (before any transaction): a job default changes what everyone in
/// that job may do, so it needs the same step-up as changing one person.
pub(crate) enum Authority {
    Managed {
        actor: Box<ManagedActor>,
        proof: StepUp,
    },
    Legacy {
        actor_id: String,
        stored_hash: String,
    },
}

impl Authority {
    /// Check the proof again as the first step of the change's transaction,
    /// in the step-up's lock order: credential locks, business row, the
    /// owner's live session.
    pub(crate) async fn recheck_tx(
        &self,
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    ) -> Result<(), AppError> {
        match self {
            Authority::Managed { actor, proof } => {
                lock_actor(tx, actor, &[], true, Some(proof)).await?;
                Ok(())
            }
            Authority::Legacy {
                actor_id,
                stored_hash,
            } => recheck_legacy_owner_tx(tx, actor_id, stored_hash).await,
        }
    }
}

fn label(job: Job) -> &'static str {
    match job {
        Job::Owner => "Owner",
        Job::Manager => "Manager",
        Job::Accountant => "Accountant",
        Job::Cashier => "Cashier",
        Job::Waiter => "Waiter",
        Job::Kitchen => "Kitchen",
        Job::Housekeeping => "Housekeeping",
    }
}

async fn version(executor: impl sqlx::PgExecutor<'_>) -> Result<i32, AppError> {
    Ok(
        sqlx::query_scalar("SELECT version FROM job_permission_settings WHERE singleton")
            .fetch_one(executor)
            .await?,
    )
}

pub async fn read(pool: &PgPool) -> Result<JobPermissions, AppError> {
    let stored = all_job_grants(pool).await?;
    let people: Vec<(String, Option<String>)> =
        sqlx::query_as("SELECT role, job FROM users WHERE is_active AND role <> 'owner'")
            .fetch_all(pool)
            .await?;
    let mut counts: BTreeMap<Job, i64> = BTreeMap::new();
    for (role, job) in people {
        if let Ok(role) = crate::auth::extract::Role::parse(&role) {
            *counts.entry(Job::stored(role, job.as_deref())).or_default() += 1;
        }
    }
    let empty = Vec::new();
    let jobs = JOBS
        .into_iter()
        .map(|job| JobRow {
            job,
            label: label(job),
            base_role: job.role().as_str(),
            member_count: counts.get(&job).copied().unwrap_or(0),
            custom: stored.get(&job).is_some_and(|grants| !grants.is_empty()),
        })
        .collect();
    let grants = JOBS
        .into_iter()
        .map(|job| {
            let job_grants = stored.get(&job).unwrap_or(&empty);
            let values = job_keys()
                .map(|key| (key, key.effective(job, job_grants)))
                .collect();
            (job, values)
        })
        .collect();
    let adjustable = JOBS
        .into_iter()
        .map(|job| {
            let keys = job_keys().filter(|key| key.adjustable(job)).collect();
            (job, keys)
        })
        .collect();
    Ok(JobPermissions {
        jobs,
        capabilities: job_keys().collect(),
        grants,
        adjustable,
        version: version(pool).await?,
    })
}

fn field_errors(fields: BTreeMap<String, &'static str>, message: &str) -> AppError {
    let mut error = AppError::validation(message);
    error.details = Some(json!({ "fields": fields }));
    error
}

/// The wanted rows per job: differences from the built-in default only.
fn wanted_rows(
    request: &BTreeMap<String, BTreeMap<String, bool>>,
    current: &BTreeMap<Job, Vec<PermissionOverride>>,
) -> Result<BTreeMap<Job, Vec<PermissionOverride>>, AppError> {
    // Any per-person-only row stored before this rule is dropped on save.
    let mut wanted: BTreeMap<Job, Vec<PermissionOverride>> = JOBS
        .into_iter()
        .map(|job| {
            let mut rows = current.get(&job).cloned().unwrap_or_default();
            rows.retain(|(key, _)| !PER_PERSON_ONLY.contains(key));
            (job, rows)
        })
        .collect();
    let mut rejected = BTreeMap::new();
    for (job_name, values) in request {
        let Some(job) = Job::parse(job_name).filter(|job| JOBS.contains(job)) else {
            rejected.insert(job_name.clone(), "unknown_job");
            continue;
        };
        let rows = wanted.entry(job).or_default();
        for (key_name, allowed) in values {
            let Some(key) =
                Capability::parse(key_name).filter(|key| Capability::PERSONAL.contains(key))
            else {
                rejected.insert(format!("{job_name}.{key_name}"), "unknown");
                continue;
            };
            rows.retain(|(stored, _)| *stored != key);
            if *allowed == key.allowed(job) {
                continue;
            }
            if PER_PERSON_ONLY.contains(&key) {
                rejected.insert(format!("{job_name}.{key_name}"), "per_person_only");
            } else if key.adjustable(job) {
                rows.push((key, *allowed));
            } else {
                rejected.insert(format!("{job_name}.{key_name}"), "not_adjustable");
            }
        }
        rows.sort();
    }
    if rejected.is_empty() {
        Ok(wanted)
    } else {
        Err(field_errors(
            rejected,
            "One of these permissions cannot be changed for this job.",
        ))
    }
}

async fn replace(
    pool: &PgPool,
    actor: &str,
    authority: &Authority,
    expected_version: i32,
    wanted: impl FnOnce(
        &BTreeMap<Job, Vec<PermissionOverride>>,
    ) -> Result<BTreeMap<Job, Vec<PermissionOverride>>, AppError>,
    action: &str,
) -> Result<JobPermissions, AppError> {
    let mut tx = pool.begin().await?;
    // The step-up first, then the defaults' own lock.
    authority.recheck_tx(&mut tx).await?;
    super::business_lock::lock_business_key(&mut tx, "job-permissions").await?;
    let current_version = version(&mut *tx).await?;
    let mut current = all_job_grants(&mut *tx).await?;
    for rows in current.values_mut() {
        rows.sort();
    }
    let wanted = wanted(&current)?;
    let changed_jobs: Vec<Job> = JOBS
        .into_iter()
        .filter(|job| {
            current.get(job).map(Vec::as_slice).unwrap_or(&[])
                != wanted.get(job).map(Vec::as_slice).unwrap_or(&[])
        })
        .collect();
    if changed_jobs.is_empty() {
        tx.commit().await?;
        return read(pool).await;
    }
    if current_version != expected_version {
        return Err(AppError::version_conflict(current_version));
    }
    let names: Vec<&str> = changed_jobs.iter().map(|job| job.as_str()).collect();
    sqlx::query("DELETE FROM job_permission_defaults WHERE job = ANY($1)")
        .bind(&names)
        .execute(&mut *tx)
        .await?;
    let mut summary = BTreeMap::new();
    for job in &changed_jobs {
        let rows = wanted.get(job).cloned().unwrap_or_default();
        for (key, allowed) in &rows {
            sqlx::query(
                "INSERT INTO job_permission_defaults (job, permission, allowed, updated_by)
                 VALUES ($1, $2, $3, $4)",
            )
            .bind(job.as_str())
            .bind(key.as_str())
            .bind(allowed)
            .bind(actor)
            .execute(&mut *tx)
            .await?;
        }
        let values: BTreeMap<&str, bool> = rows
            .iter()
            .map(|(key, allowed)| (key.as_str(), *allowed))
            .collect();
        summary.insert(job.as_str(), values);
    }
    sqlx::query(
        "UPDATE job_permission_settings SET version = version + 1, updated_by = $1,
                updated_at = clock_timestamp()
         WHERE singleton",
    )
    .bind(actor)
    .execute(&mut *tx)
    .await?;
    // A person's permissions changed, so a save based on the old set
    // conflicts. Roles here are the stored ones; a missing job is the role's.
    sqlx::query(
        "UPDATE users SET permissions_version = permissions_version + 1, updated_at = clock_timestamp()
         WHERE role <> 'owner'
           AND COALESCE(job, role) = ANY($1)",
    )
    .bind(&names)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, 'job_permissions', 'jobs', $4)",
    )
    .bind(new_id())
    .bind(actor)
    .bind(action)
    .bind(json!({
        "prior_version": current_version,
        "version": current_version + 1,
        "defaults": summary,
    }))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    read(pool).await
}

pub(crate) async fn update(
    pool: &PgPool,
    actor: &str,
    authority: &Authority,
    write: JobPermissionsWrite,
) -> Result<JobPermissions, AppError> {
    replace(
        pool,
        actor,
        authority,
        write.expected_version,
        |current| wanted_rows(&write.grants, current),
        "job_permissions.update",
    )
    .await
}

pub(crate) async fn reset(
    pool: &PgPool,
    actor: &str,
    authority: &Authority,
    write: JobPermissionsReset,
) -> Result<JobPermissions, AppError> {
    replace(
        pool,
        actor,
        authority,
        write.expected_version,
        |_| Ok(BTreeMap::new()),
        "job_permissions.reset",
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_keep_only_differences_and_refuse_what_a_job_cannot_change() {
        let request = BTreeMap::from([(
            "waiter".to_owned(),
            BTreeMap::from([
                ("sale_return".to_owned(), true),
                ("party_write".to_owned(), true),
            ]),
        )]);
        let wanted = wanted_rows(&request, &BTreeMap::new()).unwrap();
        assert_eq!(wanted[&Job::Waiter], vec![(Capability::SaleReturn, true)]);
        assert!(wanted[&Job::Manager].is_empty());

        let refused = BTreeMap::from([(
            "cashier".to_owned(),
            BTreeMap::from([("catalog_write".to_owned(), true)]),
        )]);
        let error = wanted_rows(&refused, &BTreeMap::new()).unwrap_err();
        assert_eq!(
            error.details.unwrap()["fields"]["cashier.catalog_write"],
            json!("not_adjustable")
        );
        let owner = BTreeMap::from([("owner".to_owned(), BTreeMap::new())]);
        assert!(wanted_rows(&owner, &BTreeMap::new()).is_err());
    }

    #[test]
    fn a_job_left_out_keeps_its_rows() {
        let current = BTreeMap::from([(Job::Waiter, vec![(Capability::SaleReturn, true)])]);
        let request = BTreeMap::from([(
            "manager".to_owned(),
            BTreeMap::from([("party_write".to_owned(), false)]),
        )]);
        let wanted = wanted_rows(&request, &current).unwrap();
        assert_eq!(wanted[&Job::Waiter], vec![(Capability::SaleReturn, true)]);
        assert_eq!(wanted[&Job::Manager], vec![(Capability::PartyWrite, false)]);
    }

    #[test]
    fn price_changes_and_earlier_dates_stay_per_person() {
        for (job, key, value) in [
            ("cashier", "price_override", true),
            ("waiter", "backdate", true),
            ("manager", "backdate", false),
        ] {
            let request =
                BTreeMap::from([(job.to_owned(), BTreeMap::from([(key.to_owned(), value)]))]);
            let error = wanted_rows(&request, &BTreeMap::new()).unwrap_err();
            assert_eq!(
                error.details.unwrap()["fields"][format!("{job}.{key}")],
                json!("per_person_only")
            );
        }
        // The built-in value is no change; an old stored row is dropped.
        let current = BTreeMap::from([(Job::Cashier, vec![(Capability::PriceOverride, true)])]);
        let request = BTreeMap::from([(
            "manager".to_owned(),
            BTreeMap::from([("price_override".to_owned(), true)]),
        )]);
        let wanted = wanted_rows(&request, &current).unwrap();
        assert!(wanted[&Job::Cashier].is_empty());
        assert!(wanted[&Job::Manager].is_empty());
    }
}

use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Transaction};

use crate::auth::credentials::hash_password_bounded;
use crate::auth::extract::Role;
use crate::auth::job::Job;
use crate::auth::password::{validate_new_password, validate_username};
use crate::error::AppError;
use crate::ids::new_id;

/// The one staff display name for a `users` row, as a SQL string literal
/// for `concat!`. A managed member's row is a projection (`id` = identity
/// id, username `managed-<id>`), so it shows the identity's display name, or
/// the sign-in email when that is blank; a legacy account keeps its
/// username. A missing (LEFT JOIN) user stays NULL. The argument is the row
/// qualifier including the trailing dot (`"u."`). `kawave_control` exists
/// in every deployment, legacy included (legacy registration writes there).
#[macro_export]
macro_rules! staff_name_sql {
    ($user:literal) => {
        concat!(
            "COALESCE((SELECT COALESCE(NULLIF(btrim(sn_i.display_name), ''), sn_i.email_normalized)",
            " FROM kawave_control.identities sn_i WHERE sn_i.identity_id = ",
            $user, "id AND ", $user, "username = 'managed-' || ", $user, "id), ",
            $user, "username)"
        )
    };
}

#[derive(Debug, Serialize)]
pub struct UserRecord {
    pub id: String,
    pub username: String,
    pub role: Role,
    pub job: Job,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateUserRequest {
    pub username: String,
    pub password: String,
    pub role: String,
    /// The person's job under that role; the role's own when left out.
    #[serde(default)]
    pub job: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PatchUserRequest {
    pub is_active: Option<bool>,
    pub password: Option<String>,
}

pub async fn create_owner(
    pool: &PgPool,
    username: &str,
    password: &str,
) -> Result<UserRecord, AppError> {
    validate_username(username)?;
    validate_new_password(password)?;
    // Hash before the transaction so no lock is held during the KDF.
    let password_hash = hash_password_bounded(password.to_string()).await?;
    let mut tx = pool.begin().await?;
    super::business_lock::lock_business_key(&mut tx, "khanect-bootstrap-owner").await?;
    let existing: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&mut *tx)
        .await?;
    if existing > 0 {
        return Err(AppError::conflict("An owner account already exists."));
    }
    let user = insert_user_tx(&mut tx, username, &password_hash, Job::Owner).await?;
    tx.commit().await?;
    Ok(user)
}

pub async fn create_user(
    pool: &PgPool,
    actor_id: &str,
    request: CreateUserRequest,
) -> Result<UserRecord, AppError> {
    validate_username(&request.username)?;
    validate_new_password(&request.password)?;
    let role =
        Role::parse(&request.role).map_err(|_| AppError::validation("Choose a valid role."))?;
    if role == Role::Owner {
        return Err(AppError::validation(
            "More owner accounts cannot be created here.",
        ));
    }
    let job = Job::requested(role, request.job.as_deref())?.unwrap_or(Job::of_role(role));
    // Bounded hash on the blocking pool, before the transaction opens.
    let password_hash = hash_password_bounded(request.password).await?;
    let mut tx = pool.begin().await?;
    let user = insert_user_tx(&mut tx, &request.username, &password_hash, job).await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'user.create', 'user', $3, jsonb_build_object('role', $4, 'job', $5))",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(&user.id)
    .bind(role.as_str())
    .bind(job.as_str())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(user)
}

async fn insert_user_tx(
    tx: &mut Transaction<'_, Postgres>,
    username: &str,
    password_hash: &str,
    job: Job,
) -> Result<UserRecord, AppError> {
    let id = new_id();
    sqlx::query("INSERT INTO users (id, username, password_hash, role) VALUES ($1, $2, $3, $4)")
        .bind(&id)
        .bind(username)
        .bind(password_hash)
        .bind(job.role().as_str())
        .execute(&mut **tx)
        .await?;
    if let Some(stored) = job.to_stored() {
        sqlx::query("UPDATE users SET job = $2 WHERE id = $1")
            .bind(&id)
            .bind(stored)
            .execute(&mut **tx)
            .await?;
    }
    Ok(UserRecord {
        id,
        username: username.to_string(),
        role: job.role(),
        job,
        is_active: true,
    })
}

pub async fn list_users(pool: &PgPool) -> Result<Vec<UserRecord>, AppError> {
    let rows =
        sqlx::query("SELECT id, username, role, job, is_active FROM users ORDER BY username")
            .fetch_all(pool)
            .await?;
    rows.into_iter().map(map_user).collect()
}

/// Legacy staff list row with the person's permission list (owner decision
/// 12 Oct 2026). Create/patch responses keep the plain `UserRecord`.
#[derive(Debug, Serialize)]
pub struct UserListRecord {
    #[serde(flatten)]
    pub user: UserRecord,
    #[serde(flatten)]
    pub permissions: crate::domain::staff_permissions::PersonPermissions,
}

pub async fn list_users_with_permissions(pool: &PgPool) -> Result<Vec<UserListRecord>, AppError> {
    let users = list_users(pool).await?;
    let ids: Vec<String> = users.iter().map(|user| user.id.clone()).collect();
    let mut people = crate::domain::staff_permissions::load_people(pool, &ids).await?;
    users
        .into_iter()
        .map(|user| {
            let permissions = people.remove(&user.id).ok_or_else(AppError::internal)?;
            Ok(UserListRecord { user, permissions })
        })
        .collect()
}

pub async fn get_user(pool: &PgPool, id: &str) -> Result<UserRecord, AppError> {
    let row = sqlx::query("SELECT id, username, role, job, is_active FROM users WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("Staff member not found."))?;
    map_user(row)
}

pub async fn patch_user(
    pool: &PgPool,
    actor_id: &str,
    user_id: &str,
    request: PatchUserRequest,
) -> Result<UserRecord, AppError> {
    if request.is_active.is_none()
        && request
            .password
            .as_ref()
            .is_none_or(|value| value.is_empty())
    {
        return Err(AppError::validation(
            "Choose a status or enter a new password.",
        ));
    }
    // A new password is checked and hashed (bounded, on the blocking pool)
    // before the transaction and the `user-auth` lock, so neither is held
    // during the KDF.
    let new_password_hash = match request
        .password
        .as_deref()
        .filter(|value| !value.is_empty())
    {
        Some(password) => {
            validate_new_password(password)?;
            Some(hash_password_bounded(password.to_string()).await?)
        }
        None => None,
    };
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("user-auth:{user_id}"))
        .execute(&mut *tx)
        .await?;
    let target_row = sqlx::query(
        "SELECT id, username, role, job, is_active FROM users WHERE id = $1 FOR UPDATE",
    )
    .bind(user_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Staff member not found."))?;
    let target = map_user(target_row)?;
    if let Some(is_active) = request.is_active {
        if !is_active {
            if target.role == Role::Owner {
                return Err(AppError::validation(
                    "The owner account cannot be turned off.",
                ));
            }
            if target.id == actor_id {
                return Err(AppError::validation(
                    "You cannot turn off your own account.",
                ));
            }
        }
        sqlx::query("UPDATE users SET is_active = $2, updated_at = now() WHERE id = $1")
            .bind(user_id)
            .bind(is_active)
            .execute(&mut *tx)
            .await?;
        if !is_active {
            crate::auth::session::revoke_sessions_for_user_tx(&mut tx, user_id).await?;
        }
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1, $2, 'user.patch', 'user', $3, jsonb_build_object('is_active', $4))",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(user_id)
        .bind(is_active)
        .execute(&mut *tx)
        .await?;
    }
    if let Some(password_hash) = new_password_hash {
        sqlx::query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1")
            .bind(user_id)
            .bind(&password_hash)
            .execute(&mut *tx)
            .await?;
        crate::auth::session::revoke_sessions_for_user_tx(&mut tx, user_id).await?;
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1, $2, 'user.password_reset', 'user', $3, '{}'::jsonb)",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    get_user(pool, user_id).await
}

fn map_user(row: sqlx::postgres::PgRow) -> Result<UserRecord, AppError> {
    use sqlx::Row;
    let role = Role::parse(row.try_get("role")?)?;
    Ok(UserRecord {
        id: row.try_get("id")?,
        username: row.try_get("username")?,
        role,
        job: Job::stored(role, row.try_get("job")?),
        is_active: row.try_get("is_active")?,
    })
}

pub async fn find_user_by_username(
    pool: &PgPool,
    username: &str,
) -> Result<Option<(UserRecord, String)>, AppError> {
    let row = sqlx::query(
        "SELECT id, username, role, job, is_active, password_hash FROM users WHERE username = $1",
    )
    .bind(username)
    .fetch_optional(pool)
    .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    use sqlx::Row;
    let password_hash = row.try_get("password_hash")?;
    Ok(Some((map_user(row)?, password_hash)))
}

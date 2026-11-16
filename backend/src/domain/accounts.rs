use serde::{Deserialize, Serialize};
use sqlx::PgPool;

use crate::error::AppError;
use crate::ids::new_id;

#[derive(Debug, Serialize)]
pub struct Account {
    pub id: String,
    pub code: String,
    pub name: String,
    pub nature: String,
    pub report_group: String,
    pub account_purpose: String,
    pub is_control: bool,
    pub manual_posting_allowed: bool,
    pub is_system: bool,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct AccountWrite {
    pub code: String,
    pub name: String,
    pub nature: String,
    pub report_group: String,
    pub account_purpose: String,
    pub is_control: Option<bool>,
    pub manual_posting_allowed: Option<bool>,
}

pub async fn list_accounts(pool: &PgPool) -> Result<Vec<Account>, AppError> {
    let rows = sqlx::query(
        "SELECT id, code, name, nature, report_group, account_purpose,
                is_control, manual_posting_allowed, is_system, is_active
         FROM accounts ORDER BY code",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_account).collect()
}

pub async fn get_account(pool: &PgPool, id: &str) -> Result<Account, AppError> {
    let row = sqlx::query(
        "SELECT id, code, name, nature, report_group, account_purpose,
                is_control, manual_posting_allowed, is_system, is_active
         FROM accounts WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Account not found."))?;
    map_account(row)
}

pub async fn create_account(
    pool: &PgPool,
    actor_id: &str,
    write: AccountWrite,
) -> Result<Account, AppError> {
    let nature = write.nature.as_str();
    if !matches!(
        nature,
        "asset" | "liability" | "equity" | "revenue" | "expense"
    ) {
        return Err(AppError::validation("Choose a valid account type."));
    }
    if write.code.trim().is_empty() || write.code.len() > 16 {
        return Err(AppError::validation(
            "The account code must be 1 to 16 characters long.",
        ));
    }
    if write.name.trim().is_empty() || write.name.len() > 120 {
        return Err(AppError::validation(
            "The name must be 1 to 120 characters long.",
        ));
    }
    if write.report_group.trim().is_empty() || write.account_purpose.trim().is_empty() {
        return Err(AppError::validation(
            "Choose a report group and a purpose for the account.",
        ));
    }
    let id = new_id();
    let is_control = write.is_control.unwrap_or(false);
    let manual_posting_allowed = write.manual_posting_allowed.unwrap_or(true);
    // The account and its audit row commit together.
    let mut tx = pool.begin().await?;
    sqlx::query(
        "INSERT INTO accounts (
            id, code, name, nature, report_group, account_purpose,
            is_control, manual_posting_allowed, is_system
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE)",
    )
    .bind(&id)
    .bind(write.code.trim())
    .bind(write.name.trim())
    .bind(nature)
    .bind(write.report_group.trim())
    .bind(write.account_purpose.trim())
    .bind(is_control)
    .bind(manual_posting_allowed)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'account.create', 'account', $3, $4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(&id)
    .bind(serde_json::json!({
        "code": write.code.trim(),
        "name": write.name.trim(),
        "nature": nature,
        "report_group": write.report_group.trim(),
        "account_purpose": write.account_purpose.trim(),
        "is_control": is_control,
        "manual_posting_allowed": manual_posting_allowed,
    }))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_account(pool, &id).await
}

pub fn map_account(row: sqlx::postgres::PgRow) -> Result<Account, AppError> {
    use sqlx::Row;
    Ok(Account {
        id: row.try_get("id")?,
        code: row.try_get("code")?,
        name: row.try_get("name")?,
        nature: row.try_get("nature")?,
        report_group: row.try_get("report_group")?,
        account_purpose: row.try_get("account_purpose")?,
        is_control: row.try_get("is_control")?,
        manual_posting_allowed: row.try_get("manual_posting_allowed")?,
        is_system: row.try_get("is_system")?,
        is_active: row.try_get("is_active")?,
    })
}

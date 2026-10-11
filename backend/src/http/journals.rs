use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use sqlx::Row;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::posting::{JournalView, PostJournalRequest, post_accountant_journal};
use crate::error::AppError;
use crate::money::money_string;

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<PostJournalRequest>,
) -> Result<(StatusCode, Json<JournalView>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant])?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(post_accountant_journal(pool, &user.id, body).await?),
    ))
}

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<JournalView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant])?;
    let pool = &__tenant_pool;
    let header = sqlx::query(
        "SELECT id, document_id, period_id, memo, posted_at FROM journals WHERE id = $1",
    )
    .bind(&id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Journal not found."))?;
    let lines = sqlx::query(
        "SELECT line_no, account_id, debit_amount, credit_amount, party_id, memo
         FROM journal_lines WHERE journal_id = $1 ORDER BY line_no",
    )
    .bind(&id)
    .fetch_all(pool)
    .await?;
    Ok(Json(JournalView {
        id: header.try_get("id")?,
        document_id: header.try_get("document_id")?,
        period_id: header.try_get("period_id")?,
        memo: header.try_get("memo")?,
        posted_at: header
            .try_get::<chrono::DateTime<chrono::Utc>, _>("posted_at")?
            .to_rfc3339(),
        lines: lines
            .into_iter()
            .map(|row| {
                Ok(crate::domain::posting::JournalLineView {
                    line_no: row.try_get("line_no")?,
                    account_id: row.try_get("account_id")?,
                    debit: money_string(row.try_get("debit_amount")?),
                    credit: money_string(row.try_get("credit_amount")?),
                    party_id: row.try_get("party_id")?,
                    memo: row.try_get("memo")?,
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?,
    }))
}

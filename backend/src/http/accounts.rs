use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::accounts::{Account, AccountWrite, create_account, list_accounts};
use crate::error::AppError;

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<Account>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let pool = &__tenant_pool;
    Ok(Json(list_accounts(pool).await?))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<AccountWrite>,
) -> Result<(StatusCode, Json<Account>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant])?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(create_account(pool, &user.id, body).await?),
    ))
}

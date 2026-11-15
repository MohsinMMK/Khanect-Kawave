//! Settings › Printer and scanner › Label printers: the shop's printers and
//! the rolls loaded in each. Everyone who prints labels reads them; people
//! who may change the catalog add, change and remove them.
use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::label_printers::{
    LabelPrinter, LabelPrinterRemove, LabelPrinterReplace, LabelPrinterWrite, create_label_printer,
    list_label_printers, remove_label_printer, replace_label_printer,
};
use crate::error::AppError;

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<LabelPrinter>>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    Ok(Json(list_label_printers(&pool).await?))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<LabelPrinterWrite>,
) -> Result<(StatusCode, Json<LabelPrinter>), AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::CatalogWrite)?;
    Ok((
        StatusCode::CREATED,
        Json(create_label_printer(&pool, &user.id, body).await?),
    ))
}

pub async fn replace(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<LabelPrinterReplace>,
) -> Result<Json<LabelPrinter>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::CatalogWrite)?;
    Ok(Json(
        replace_label_printer(&pool, &user.id, &id, body).await?,
    ))
}

pub async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<LabelPrinterRemove>,
) -> Result<StatusCode, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::CatalogWrite)?;
    remove_label_printer(&pool, &user.id, &id, body).await?;
    Ok(StatusCode::NO_CONTENT)
}

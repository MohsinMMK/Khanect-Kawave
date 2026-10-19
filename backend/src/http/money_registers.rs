//! Read-only registers for trade-ins, payments and expenses.

use axum::Json;
use axum::extract::{Path, Query, State};
use chrono::NaiveDate;
use serde::Deserialize;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::money_registers::{
    EXPENSE_SORT_KEYS, ExpenseRegisterFilter, ExpenseRegisterPage, ExpenseRegisterRow,
    PAYMENT_SORT_KEYS, PaymentRegisterFilter, PaymentRegisterPage, PaymentRegisterRow,
    RecordStatus, RegisterSort, list_expense_register_page, list_payment_register_page,
    parse_methods, payment_kinds,
};
use crate::domain::trade_in_register::{
    TRADE_IN_SORT_KEYS, TradeInRegisterFilter, TradeInRegisterPage, TradeInRegisterRow,
    list_trade_in_register_page,
};
use crate::error::AppError;

use super::business::cashier_may_view_doc;

fn staff(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

fn books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

fn parse_status(value: Option<&str>) -> Result<Option<RecordStatus>, AppError> {
    match value {
        None | Some("") => Ok(None),
        Some(value) => RecordStatus::parse(value).map(Some),
    }
}

fn parse_sort(value: Option<&str>, keys: &[&'static str]) -> Result<RegisterSort, AppError> {
    value
        .map(|value| RegisterSort::parse(value, keys))
        .transpose()
        .map(Option::unwrap_or_default)
}

#[derive(Debug, Default, Deserialize)]
pub struct PaymentRegisterQuery {
    /// Comma list of payment kinds (document types).
    kind: Option<String>,
    /// `in` or `out`.
    direction: Option<String>,
    /// Comma list of `cash`, `card_terminal`, `bank_transfer`.
    method: Option<String>,
    party_id: Option<String>,
    /// `posted` or `cancelled`; both when absent.
    status: Option<String>,
    date_from: Option<NaiveDate>,
    date_to: Option<NaiveDate>,
    search: Option<String>,
    id: Option<String>,
    /// `<date|amount|number|party>_<asc|desc>`; default `date_desc`.
    sort: Option<String>,
    offset: Option<i64>,
    limit: Option<i64>,
}

/// Cashiers see customer-side payments, and only the documents they may open.
fn redact_payment_for_role(mut row: PaymentRegisterRow, role: Role) -> PaymentRegisterRow {
    if role == Role::Cashier {
        row.applied_to
            .retain(|applied| cashier_may_view_doc(&applied.doc_type));
    }
    row
}

async fn payment_page(
    state: &AppState,
    user: &AuthUser,
    query: &PaymentRegisterQuery,
    id: Option<&str>,
    limit: i64,
) -> Result<PaymentRegisterPage, AppError> {
    let pool = user.tenant_pool(state)?;
    staff(user)?;
    let kinds = payment_kinds(
        query.kind.as_deref(),
        query.direction.as_deref(),
        user.role == Role::Cashier,
    )?;
    let methods = query
        .method
        .as_deref()
        .map(parse_methods)
        .transpose()?
        .unwrap_or_default();
    let mut page = list_payment_register_page(
        &pool,
        &PaymentRegisterFilter {
            kinds,
            methods,
            party_id: query.party_id.as_deref(),
            status: parse_status(query.status.as_deref())?,
            date_from: query.date_from,
            date_to: query.date_to,
            search: query.search.as_deref(),
            id,
            sort: parse_sort(query.sort.as_deref(), &PAYMENT_SORT_KEYS)?,
            offset: query.offset.unwrap_or(0),
            limit,
        },
    )
    .await?;
    page.rows = page
        .rows
        .into_iter()
        .map(|row| redact_payment_for_role(row, user.role))
        .collect();
    Ok(page)
}

/// One page of the Payments register (money received and paid), newest first.
pub async fn payment_register(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<PaymentRegisterQuery>,
) -> Result<Json<PaymentRegisterPage>, AppError> {
    let limit = query.limit.unwrap_or(50);
    Ok(Json(
        payment_page(&state, &user, &query, query.id.as_deref(), limit).await?,
    ))
}

/// One payment as the register shows it.
pub async fn payment_detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<PaymentRegisterRow>, AppError> {
    payment_page(
        &state,
        &user,
        &PaymentRegisterQuery::default(),
        Some(&id),
        1,
    )
    .await?
    .rows
    .into_iter()
    .next()
    .map(Json)
    .ok_or_else(|| AppError::not_found("Payment not found."))
}

#[derive(Debug, Default, Deserialize)]
pub struct ExpenseRegisterQuery {
    category_id: Option<String>,
    /// Comma list of `cash`, `card_terminal`, `bank_transfer`.
    method: Option<String>,
    /// `posted` or `cancelled`; both when absent.
    status: Option<String>,
    date_from: Option<NaiveDate>,
    date_to: Option<NaiveDate>,
    search: Option<String>,
    id: Option<String>,
    /// `<date|amount|number|category>_<asc|desc>`; default `date_desc`.
    sort: Option<String>,
    offset: Option<i64>,
    limit: Option<i64>,
}

async fn expense_page(
    state: &AppState,
    user: &AuthUser,
    query: &ExpenseRegisterQuery,
    id: Option<&str>,
    limit: i64,
) -> Result<ExpenseRegisterPage, AppError> {
    let pool = user.tenant_pool(state)?;
    books(user)?;
    let methods = query
        .method
        .as_deref()
        .map(parse_methods)
        .transpose()?
        .unwrap_or_default();
    list_expense_register_page(
        &pool,
        &ExpenseRegisterFilter {
            category_id: query.category_id.as_deref(),
            methods,
            status: parse_status(query.status.as_deref())?,
            date_from: query.date_from,
            date_to: query.date_to,
            search: query.search.as_deref(),
            id,
            sort: parse_sort(query.sort.as_deref(), &EXPENSE_SORT_KEYS)?,
            offset: query.offset.unwrap_or(0),
            limit,
        },
    )
    .await
}

/// One page of the Expenses register, newest first.
pub async fn expense_register(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ExpenseRegisterQuery>,
) -> Result<Json<ExpenseRegisterPage>, AppError> {
    let limit = query.limit.unwrap_or(50);
    Ok(Json(
        expense_page(&state, &user, &query, query.id.as_deref(), limit).await?,
    ))
}

/// One expense as the register shows it.
pub async fn expense_detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<ExpenseRegisterRow>, AppError> {
    expense_page(
        &state,
        &user,
        &ExpenseRegisterQuery::default(),
        Some(&id),
        1,
    )
    .await?
    .rows
    .into_iter()
    .next()
    .map(Json)
    .ok_or_else(|| AppError::not_found("Expense not found."))
}

#[derive(Debug, Default, Deserialize)]
pub struct TradeInRegisterQuery {
    party_id: Option<String>,
    /// `posted` or `cancelled`; both when absent.
    status: Option<String>,
    date_from: Option<NaiveDate>,
    date_to: Option<NaiveDate>,
    search: Option<String>,
    /// The trade-in, its sale or its purchase.
    id: Option<String>,
    /// `<date|value|number|party>_<asc|desc>`; default `date_desc`.
    sort: Option<String>,
    offset: Option<i64>,
    limit: Option<i64>,
}

async fn trade_in_page(
    state: &AppState,
    user: &AuthUser,
    query: &TradeInRegisterQuery,
    id: Option<&str>,
    limit: i64,
) -> Result<TradeInRegisterPage, AppError> {
    let pool = user.tenant_pool(state)?;
    books(user)?;
    list_trade_in_register_page(
        &pool,
        &TradeInRegisterFilter {
            party_id: query.party_id.as_deref(),
            status: parse_status(query.status.as_deref())?,
            date_from: query.date_from,
            date_to: query.date_to,
            search: query.search.as_deref(),
            id,
            sort: parse_sort(query.sort.as_deref(), &TRADE_IN_SORT_KEYS)?,
            offset: query.offset.unwrap_or(0),
            limit,
        },
    )
    .await
}

/// One page of the Trade-ins register, newest first.
pub async fn trade_in_register(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<TradeInRegisterQuery>,
) -> Result<Json<TradeInRegisterPage>, AppError> {
    let limit = query.limit.unwrap_or(50);
    Ok(Json(
        trade_in_page(&state, &user, &query, query.id.as_deref(), limit).await?,
    ))
}

/// One trade-in, found by its own id or its sale or purchase id.
pub async fn trade_in_detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<TradeInRegisterRow>, AppError> {
    trade_in_page(
        &state,
        &user,
        &TradeInRegisterQuery::default(),
        Some(&id),
        1,
    )
    .await?
    .rows
    .into_iter()
    .next()
    .map(Json)
    .ok_or_else(|| AppError::not_found("Trade-in not found."))
}

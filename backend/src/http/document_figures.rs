//! Lane BE-A (12 Dec 2026): figures for the invoice and quote registers, the
//! dashboard and the new invoice dialog. Read-only; every route is private.
use axum::extract::{Path, Query, RawQuery, State};
use axum::http::header;
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::invoice_drafts::{DraftActor, count_open_invoice_drafts};
use crate::domain::ledger::{RegisterPageFilter, document_register_aggregate};
use crate::domain::sales_figures::{InvoiceSources, SalesKpis, invoice_sources, sales_kpis};
use crate::domain::sales_work::{
    QuoteKpis, SalesWorkStageCounts, quote_kpis, sales_work_stage_counts,
};
use crate::error::AppError;
use crate::http::business::{DocumentPageQuery, register_query_parts};
use crate::money::money_string;

pub fn staff_routes() -> Router<AppState> {
    Router::new()
        .route("/api/documents/page/totals", get(page_totals))
        .route("/api/documents/register-counts", get(register_counts))
        .route("/api/documents/sales-kpis", get(kpis))
        .route("/api/sales-work/quote-kpis", get(quote_figures))
        .route("/api/sales-work/stage-counts", get(stage_counts))
        .route("/api/parties/{id}/invoice-sources", get(sources))
        .layer(middleware::from_fn(private_headers))
}

async fn private_headers(request: axum::extract::Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        "private, no-store".parse().expect("static header"),
    );
    headers.insert(
        "referrer-policy",
        "no-referrer".parse().expect("static header"),
    );
    headers.insert(
        "x-content-type-options",
        "nosniff".parse().expect("static header"),
    );
    response
}

fn staff(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

#[derive(Debug, Serialize)]
pub struct PageTotals {
    pub count: i64,
    pub total: String,
    pub balance: String,
}

/// `GET /api/documents/page/totals`: the page's own query parameters, over
/// every matching row. Reversed documents are counted but add nothing.
async fn page_totals(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<DocumentPageQuery>,
    RawQuery(raw_query): RawQuery,
) -> Result<Json<PageTotals>, AppError> {
    let pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let parts = register_query_parts(&pool, &user, &query, raw_query.as_deref()).await?;
    let aggregate = document_register_aggregate(
        &pool,
        &RegisterPageFilter {
            scope: &query.scope,
            cashier_only: user.role == Role::Cashier,
            search: query.search.as_deref(),
            date_from: query.date_from,
            date_to: query.date_to,
            oldest_first: false,
            offset: 0,
            limit: 1,
            payment_states: &parts.payment_states,
            sort: None,
            custom: &parts.custom,
        },
    )
    .await?;
    Ok(Json(PageTotals {
        count: aggregate.count,
        total: money_string(aggregate.total),
        balance: money_string(aggregate.balance),
    }))
}

#[derive(Debug, Serialize)]
pub struct RegisterCounts {
    pub all: i64,
    pub drafts: i64,
    pub sent: i64,
    pub overdue: i64,
    pub paid: i64,
    pub upcoming: i64,
}

#[derive(Debug, Deserialize)]
pub struct RegisterCountsQuery {
    pub search: Option<String>,
    pub date_from: Option<chrono::NaiveDate>,
    pub date_to: Option<chrono::NaiveDate>,
}

/// `GET /api/documents/register-counts`: the invoice register tabs. Each
/// count is the length of the list its tab shows: `all` the sale page,
/// `sent` `payment_state=open`, `overdue`, `paid`, `upcoming`
/// `payment_state=due_soon`, `drafts` the caller's draft list.
async fn register_counts(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<RegisterCountsQuery>,
    RawQuery(raw_query): RawQuery,
) -> Result<Json<RegisterCounts>, AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    let page_query = DocumentPageQuery {
        scope: "sale".into(),
        search: query.search.clone(),
        date_from: query.date_from,
        date_to: query.date_to,
        oldest_first: None,
        offset: None,
        limit: None,
        payment_state: None,
        sort: None,
    };
    let parts = register_query_parts(&pool, &user, &page_query, raw_query.as_deref()).await?;
    let aggregate = document_register_aggregate(
        &pool,
        &RegisterPageFilter {
            scope: "sale",
            cashier_only: user.role == Role::Cashier,
            search: query.search.as_deref(),
            date_from: query.date_from,
            date_to: query.date_to,
            oldest_first: false,
            offset: 0,
            limit: 1,
            payment_states: &[],
            sort: None,
            custom: &parts.custom,
        },
    )
    .await?;
    let drafts = count_open_invoice_drafts(
        &pool,
        DraftActor {
            user_id: &user.id,
            sees_all: user.role != Role::Cashier,
        },
        query.search.as_deref(),
    )
    .await?;
    Ok(Json(RegisterCounts {
        all: aggregate.count,
        drafts,
        sent: aggregate.open,
        overdue: aggregate.overdue,
        paid: aggregate.paid,
        upcoming: aggregate.due_soon,
    }))
}

async fn kpis(State(state): State<AppState>, user: AuthUser) -> Result<Json<SalesKpis>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(sales_kpis(&pool).await?))
}

#[derive(Debug, Deserialize)]
pub struct QuoteKpisQuery {
    pub days: Option<i64>,
}

async fn quote_figures(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<QuoteKpisQuery>,
) -> Result<Json<QuoteKpis>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(quote_kpis(&pool, query.days.unwrap_or(90)).await?))
}

#[derive(Debug, Deserialize)]
pub struct StageCountsQuery {
    pub kind: Option<String>,
    pub search: Option<String>,
}

async fn stage_counts(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<StageCountsQuery>,
) -> Result<Json<SalesWorkStageCounts>, AppError> {
    staff(&user)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        sales_work_stage_counts(&pool, query.search.as_deref(), query.kind.as_deref()).await?,
    ))
}

async fn sources(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<InvoiceSources>, AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(invoice_sources(&pool, &id).await?))
}

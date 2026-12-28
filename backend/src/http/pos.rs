use axum::Json;
use axum::extract::{Query, State};
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::cash::{
    CashSessionView, list_open_sessions, list_sessions, list_sessions_for_user,
};
use crate::domain::catalog::{
    Product, SellService, SellStock, SellVariant, Service, Variant, list_products,
    list_sell_services, list_sell_stock_for_document, list_sell_variants, list_services,
    list_variants,
};
use crate::domain::party::{Party, SellCustomer, list_parties, list_sell_customers};
use crate::domain::period::{OpenPeriod, list_open_periods};
use crate::domain::settings::get_settings;
use crate::domain::warranty::{WarrantyPolicy, list_policies};
use crate::error::AppError;
use crate::http::parties::redact_credit_for_role;
use crate::http::settings::SettingsResponse;

/// How many of a shop's connections one bootstrap load may hold at once. A
/// shop pool has `TENANT_POOL_MAX` (3) and waits `POOL_ACQUIRE_TIMEOUT` (2 s)
/// for one. Firing every read together queued the later ones behind the
/// first three, so on a large shop the load could time out on its own reads
/// and leave no connection for another till's sale meanwhile. Two lanes keep
/// one connection free.
const BOOTSTRAP_LANES: u32 = 2;
const _: () = assert!(BOOTSTRAP_LANES < crate::tenancy::TENANT_POOL_MAX);

#[derive(Debug, Serialize)]
pub struct PosBootstrap {
    pub settings: SettingsResponse,
    pub open_periods: Vec<OpenPeriod>,
    pub parties: Vec<Party>,
    pub variants: Vec<Variant>,
    pub services: Vec<Service>,
    pub cash_sessions: Vec<CashSessionView>,
    pub warranty_policies: Vec<WarrantyPolicy>,
    pub products: Vec<Product>,
}

pub async fn bootstrap(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<PosBootstrap>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let pool = &__tenant_pool;
    let cash_sessions = if user.role == Role::Cashier {
        list_sessions_for_user(pool, &user.id).await?
    } else {
        list_sessions(pool).await?
    };
    // Two lanes, so this load holds at most two of the shop's connections
    // (see `BOOTSTRAP_LANES`): the whole-catalog lists in one, the rest in turn
    // in the other.
    let catalog = async {
        let variants = list_variants(pool, None).await?;
        let products = list_products(pool).await?;
        Ok::<_, AppError>((variants, products))
    };
    let rest = async {
        let settings = get_settings(pool).await?;
        let open_periods = list_open_periods(pool).await?;
        let parties = list_parties(pool).await?;
        let services = list_services(pool).await?;
        let warranty_policies = list_policies(pool).await?;
        Ok::<_, AppError>((settings, open_periods, parties, services, warranty_policies))
    };
    let ((variants, products), (settings, open_periods, parties, services, warranty_policies)) =
        tokio::try_join!(catalog, rest)?;
    // Same cashier redaction as `/api/parties`: credit limits are books-only.
    let parties = parties
        .into_iter()
        .map(|party| redact_credit_for_role(party, user.role))
        .collect();
    Ok(Json(PosBootstrap {
        settings: settings.into(),
        open_periods,
        parties,
        variants,
        services,
        cash_sessions,
        warranty_policies,
        products,
    }))
}

#[derive(Debug, Serialize)]
pub struct SellBootstrap {
    pub open_periods: Vec<OpenPeriod>,
    pub customers: Vec<SellCustomer>,
    pub variants: Vec<SellVariant>,
    pub services: Vec<SellService>,
    pub cash_sessions: Vec<CashSessionView>,
}

pub async fn sell_bootstrap(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<SellBootstrap>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let pool = &__tenant_pool;
    // The till's item list is the large read; the rest run in turn beside it,
    // so this load holds at most two of the shop's connections.
    let rest = async {
        let open_periods = list_open_periods(pool).await?;
        let customers = list_sell_customers(pool).await?;
        let services = list_sell_services(pool).await?;
        let cash_sessions = list_open_sessions(pool).await?;
        Ok::<_, AppError>((open_periods, customers, services, cash_sessions))
    };
    let (variants, (open_periods, customers, services, cash_sessions)) =
        tokio::try_join!(list_sell_variants(pool), rest)?;
    Ok(Json(SellBootstrap {
        open_periods,
        customers,
        variants,
        services,
        cash_sessions,
    }))
}

/// The till's item list alone (the `variants` of the sell bootstrap), so Sell
/// can refresh it after a catalog change without the rest of the bootstrap.
pub async fn sell_variants(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<SellVariant>>, AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(list_sell_variants(&pool).await?))
}

/// The till's customers alone (the `customers` of the sell bootstrap), so a
/// posting refreshes them without reading every customer and supplier in full.
pub async fn sell_customers(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<SellCustomer>>, AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(list_sell_customers(&pool).await?))
}

#[derive(Debug, Deserialize)]
pub struct SellStockQuery {
    pub document_id: String,
}

/// The till's units now for the items one posted sale moved, so Sell can
/// update its counts after its own sale without reading every item again.
pub async fn sell_stock(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<SellStockQuery>,
) -> Result<Json<Vec<SellStock>>, AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let document_id = query.document_id.trim();
    if document_id.is_empty() || document_id.len() > 64 {
        return Err(AppError::validation("document_id is invalid"));
    }
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        list_sell_stock_for_document(&pool, document_id).await?,
    ))
}

pub async fn transaction_date_readiness(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<crate::domain::transaction_date::DateReadiness>, AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        crate::domain::transaction_date::readiness(&pool, &user.id).await?,
    ))
}

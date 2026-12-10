use axum::Json;
use axum::extract::State;
use serde::Serialize;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::cash::{
    CashSessionView, list_open_sessions, list_sessions, list_sessions_for_user,
};
use crate::domain::catalog::{
    Product, SellService, SellVariant, Service, Variant, list_products, list_sell_services,
    list_sell_variants, list_services, list_variants,
};
use crate::domain::party::{Party, SellCustomer, list_parties, list_sell_customers};
use crate::domain::period::{OpenPeriod, list_open_periods};
use crate::domain::settings::get_settings;
use crate::domain::warranty::{WarrantyPolicy, list_policies};
use crate::error::AppError;
use crate::http::parties::redact_credit_for_role;
use crate::http::settings::SettingsResponse;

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
    let (settings, open_periods, parties, variants, services, warranty_policies, products) = tokio::try_join!(
        get_settings(pool),
        list_open_periods(pool),
        list_parties(pool),
        list_variants(pool, None),
        list_services(pool),
        list_policies(pool),
        list_products(pool),
    )?;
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
    let (open_periods, customers, variants, services, cash_sessions) = tokio::try_join!(
        list_open_periods(pool),
        list_sell_customers(pool),
        list_sell_variants(pool),
        list_sell_services(pool),
        list_open_sessions(pool),
    )?;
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

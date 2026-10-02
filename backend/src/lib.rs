#![allow(clippy::too_many_arguments)]

mod auth;
mod config;
mod db;
mod domain;
mod error;
mod http;
mod ids;
mod money;
mod seed;

#[cfg(test)]
mod live_tests;
#[cfg(test)]
mod live_tests_business;
#[cfg(test)]
mod live_tests_catalog_media;
#[cfg(test)]
mod live_tests_catalog_units;
#[cfg(test)]
mod live_tests_conversion_posting;
#[cfg(test)]
mod live_tests_daily_money;
#[cfg(test)]
mod live_tests_device_paging;
#[cfg(test)]
mod live_tests_document_paging;
#[cfg(test)]
mod live_tests_fulfillment;
#[cfg(test)]
mod live_tests_lots_expiry;
#[cfg(test)]
mod live_tests_operational_reports;
#[cfg(test)]
mod live_tests_party_import;
#[cfg(test)]
mod live_tests_party_lifecycle;
#[cfg(test)]
mod live_tests_phase4_posting_transfers;
#[cfg(test)]
mod live_tests_pricing;
#[cfg(test)]
mod live_tests_readiness;
#[cfg(test)]
mod live_tests_receiving;
#[cfg(test)]
mod live_tests_reorder;
#[cfg(test)]
mod live_tests_reservations;
#[cfg(test)]
mod live_tests_review;
#[cfg(test)]
mod live_tests_sales_work;
#[cfg(test)]
mod live_tests_sales_work_paging;
#[cfg(test)]
mod live_tests_stocktakes;
#[cfg(test)]
mod live_tests_validation;
#[cfg(test)]
mod live_tests_warranty_claim_paging;
#[cfg(test)]
pub mod test_support;

use std::time::Duration;

use axum::Router;

pub use domain::cost::{device_specific_cost, moving_weighted_average};
pub use domain::posting::journal_is_immutable;
pub use domain::reservations;
pub use money::{Money, QUANTITY_SCALE, parse_money, parse_quantity, quantity_string};

pub use config::{
    DotenvError, NumericAmount, load_dotenv, load_dotenv_from_path, parse_bind_addr, parse_numeric,
};
pub use db::{DatabaseState, connect_database, migrate};
pub use seed::seed;

#[derive(Clone, Debug)]
pub struct AppState {
    pub database: DatabaseState,
    pub allowed_origins: Vec<String>,
    pub cookie_secure: bool,
    pub session_ttl: Duration,
}

impl AppState {
    pub fn for_tests(database: DatabaseState) -> Self {
        Self {
            database,
            allowed_origins: config::default_allowed_origins(),
            cookie_secure: false,
            session_ttl: Duration::from_secs(12 * 60 * 60),
        }
    }

    pub fn from_env(database: DatabaseState) -> Self {
        Self {
            database,
            allowed_origins: config::parse_allowed_origins(
                std::env::var("ALLOWED_ORIGINS").ok().as_deref(),
            ),
            cookie_secure: config::parse_cookie_secure(
                std::env::var("COOKIE_SECURE").ok().as_deref(),
            ),
            session_ttl: config::parse_session_ttl(
                std::env::var("SESSION_TTL_SECS").ok().as_deref(),
            ),
        }
    }
}

pub fn app(state: AppState) -> Router {
    http::router(state)
}

pub async fn bootstrap_owner(
    pool: &sqlx::PgPool,
    username: &str,
    password: &str,
) -> Result<String, String> {
    domain::users::create_owner(pool, username, password)
        .await
        .map(|user| user.username)
        .map_err(|error| error.message)
}

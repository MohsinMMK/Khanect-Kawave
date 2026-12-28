#![allow(clippy::too_many_arguments)]

mod ai;
mod auth;
mod config;
mod db;
pub mod document_delivery;
pub mod document_runtime;
mod domain;
pub mod email;
mod error;
mod http;
mod ids;
mod integrations;
mod live;
pub mod local_business_upgrade;
mod locale;
pub mod logs;
mod money;
mod outbound;
mod phone;
mod product_lookup;
mod seed;
pub mod tenancy;

#[cfg(test)]
mod live_tests;
#[cfg(test)]
mod live_tests_agents;
#[cfg(test)]
mod live_tests_ai;
#[cfg(test)]
mod live_tests_ai_answers;
#[cfg(test)]
mod live_tests_business;
#[cfg(test)]
mod live_tests_business_access;
#[cfg(test)]
mod live_tests_cafe_menu;
#[cfg(test)]
mod live_tests_calendar;
#[cfg(test)]
mod live_tests_capabilities;
#[cfg(test)]
mod live_tests_catalog_lookup;
#[cfg(test)]
mod live_tests_catalog_media;
#[cfg(test)]
mod live_tests_catalog_registers;
#[cfg(test)]
mod live_tests_catalog_units;
#[cfg(test)]
mod live_tests_console;
#[cfg(test)]
mod live_tests_conversion_posting;
#[cfg(test)]
mod live_tests_credentials;
#[cfg(test)]
mod live_tests_credit_apply;
#[cfg(test)]
mod live_tests_custom_properties;
#[cfg(test)]
mod live_tests_customer_register;
#[cfg(test)]
mod live_tests_daily_money;
#[cfg(test)]
mod live_tests_database_views;
#[cfg(test)]
mod live_tests_device_buyback;
#[cfg(test)]
mod live_tests_device_paging;
#[cfg(test)]
mod live_tests_document_figures;
#[cfg(test)]
mod live_tests_document_paging;
#[cfg(test)]
mod live_tests_document_settings;
#[cfg(test)]
mod live_tests_fulfillment;
#[cfg(test)]
mod live_tests_google;
#[cfg(test)]
mod live_tests_integrations;
#[cfg(test)]
mod live_tests_invoice_corrections;
#[cfg(test)]
mod live_tests_invoice_drafts;
#[cfg(test)]
mod live_tests_invoice_followup;
#[cfg(test)]
mod live_tests_invoice_terms_discounts;
#[cfg(test)]
mod live_tests_item_options;
#[cfg(test)]
mod live_tests_label_printers;
#[cfg(test)]
mod live_tests_large_shop;
#[cfg(test)]
mod live_tests_ledger_money;
#[cfg(test)]
mod live_tests_lifecycle;
#[cfg(test)]
mod live_tests_lots_expiry;
#[cfg(test)]
mod live_tests_money_registers;
#[cfg(test)]
mod live_tests_onboarding_marks;
#[cfg(test)]
mod live_tests_operational_reports;
#[cfg(test)]
mod live_tests_party_import;
#[cfg(test)]
mod live_tests_party_lifecycle;
#[cfg(test)]
mod live_tests_period_rollover;
#[cfg(test)]
mod live_tests_phase4_posting_transfers;
#[cfg(test)]
mod live_tests_pos_held_carts;
#[cfg(test)]
mod live_tests_pos_quick_keys;
#[cfg(test)]
mod live_tests_pricing;
#[cfg(test)]
mod live_tests_purchase_order_paging;
#[cfg(test)]
mod live_tests_random_shop_day;
#[cfg(test)]
mod live_tests_readiness;
#[cfg(test)]
mod live_tests_receiving;
#[cfg(test)]
mod live_tests_recipes;
#[cfg(test)]
mod live_tests_record_stamps;
#[cfg(test)]
mod live_tests_reference_cost;
#[cfg(test)]
mod live_tests_reorder;
#[cfg(test)]
mod live_tests_reservations;
#[cfg(test)]
mod live_tests_review;
#[cfg(test)]
mod live_tests_sale_charges;
#[cfg(test)]
mod live_tests_sales_channels;
#[cfg(test)]
mod live_tests_sales_work;
#[cfg(test)]
mod live_tests_sales_work_paging;
#[cfg(test)]
mod live_tests_settings_data;
#[cfg(test)]
mod live_tests_staff_permissions;
#[cfg(test)]
mod live_tests_stock_docs;
#[cfg(test)]
mod live_tests_stocktakes;
#[cfg(test)]
mod live_tests_tables_kitchen;
#[cfg(test)]
mod live_tests_tenancy;
#[cfg(test)]
mod live_tests_upgrade;
#[cfg(test)]
mod live_tests_validation;
#[cfg(test)]
mod live_tests_warranty_claim_paging;
#[cfg(test)]
mod live_tests_warranty_lifecycle;
#[cfg(test)]
mod live_tests_warranty_snapshot_paging;
#[cfg(test)]
mod live_tests_z_report;
#[cfg(test)]
mod property_tests;
#[cfg(test)]
mod test_random;
#[cfg(test)]
pub mod test_support;

use std::time::Duration;

use axum::Router;

pub use auth::console::operators as console_operators;
pub use auth::lifecycle;
pub use auth::rate_limit::{sweep_expired_cooldowns, sweep_expired_login_throttle};
pub use auth::session::{sweep_ended_control_sessions, sweep_ended_legacy_sessions};
pub use auth::shop_access;
pub use domain::cost::{device_specific_cost, moving_weighted_average};
pub use domain::period::open_next_period;
pub use domain::reservations;
pub use domain::warranty::expire_ended_warranties;
pub use money::{Money, QUANTITY_SCALE, parse_money, parse_quantity, quantity_string};

pub use config::{
    DotenvError, NumericAmount, load_dotenv, load_dotenv_from_path, parse_bind_addr, parse_numeric,
    trust_loopback_proxy_value_recognised,
};
pub use db::{
    CONTROL_SCHEMA, DatabaseState, DbUrlError, connect_database, connect_pool_with_max,
    ensure_control_schema, migrate, migrate_business, migrate_business_on,
};
pub use seed::{seed, seed_on_connection};

#[derive(Clone)]
pub struct AppState {
    pub database: DatabaseState,
    pub control: DatabaseState,
    pub tenants: std::sync::Arc<tenancy::TenantRegistry>,
    pub database_url: Option<String>,
    /// `database_url` parsed once. Parsing reads the environment and may
    /// read `~/.pgpass`, so request paths clone these instead.
    pub connect_options: Option<sqlx::postgres::PgConnectOptions>,
    pub allowed_origins: Vec<String>,
    pub cookie_secure: bool,
    pub session_ttl: Duration,
    pub lifecycle: auth::lifecycle::LifecycleConfig,
    /// Opt-in (`KHANECT_TRUST_LOOPBACK_PROXY`): when the TCP peer is loopback,
    /// the client IP is the right-most `X-Forwarded-For` entry.
    pub trust_loopback_proxy: bool,
    /// The last read of the Console sign-up and access settings.
    pub console_settings: std::sync::Arc<auth::console::settings::SettingsCache>,
    /// Outside sources for Scan to fill; empty means shop records only.
    pub(crate) product_lookup: std::sync::Arc<product_lookup::ProductLookup>,
    /// Open screens waiting to hear that their shop's orders changed.
    pub(crate) live: std::sync::Arc<live::LiveHub>,
    /// AI answers: Kawave's key, the key that seals shop keys and addresses.
    pub(crate) ai: std::sync::Arc<ai::AiConfig>,
    /// The AI answers being written now.
    pub(crate) answers: std::sync::Arc<ai::run::Answers>,
    /// Connected apps: their keys seen lately, limits and the sealing key.
    pub(crate) integrations: std::sync::Arc<integrations::Integrations>,
}

impl std::fmt::Debug for AppState {
    /// Redacted: connection URLs and pool internals (sqlx pool Debug prints
    /// connect options including credentials) never reach logs. Presence of
    /// a URL is reported without content.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AppState")
            .field("database", &self.database.kind())
            .field("control", &self.control.kind())
            .field("tenants", &self.tenants)
            .field(
                "database_url",
                &self.database_url.as_ref().map(|_| "[redacted]"),
            )
            .field("allowed_origins", &self.allowed_origins)
            .field("cookie_secure", &self.cookie_secure)
            .field("session_ttl", &self.session_ttl)
            .field("lifecycle", &self.lifecycle)
            .field("trust_loopback_proxy", &self.trust_loopback_proxy)
            .field("product_lookup", &self.product_lookup)
            .field("ai", &self.ai)
            .finish_non_exhaustive()
    }
}

impl AppState {
    pub fn for_tests(database: DatabaseState) -> Self {
        Self {
            control: database.clone(),
            tenants: tenancy::TenantRegistry::new(),
            database_url: None,
            connect_options: None,
            database,
            allowed_origins: config::default_allowed_origins(),
            cookie_secure: false,
            session_ttl: Duration::from_secs(12 * 60 * 60),
            lifecycle: auth::lifecycle::LifecycleConfig::disabled(),
            trust_loopback_proxy: false,
            console_settings: auth::console::settings::SettingsCache::new(),
            product_lookup: std::sync::Arc::new(product_lookup::ProductLookup::disabled()),
            live: live::LiveHub::new(),
            ai: std::sync::Arc::new(ai::AiConfig::disabled()),
            answers: std::sync::Arc::default(),
            integrations: integrations::Integrations::disabled(),
        }
    }

    /// Test constructor with a real URL: the control pool is pinned to
    /// `kawave_control` exactly like production, so managed-session tests
    /// exercise the true control path. Callers must pass an owned
    /// disposable-database URL, never a shared one.
    pub fn for_tests_with_url(database: DatabaseState, url: &str) -> Self {
        let control = tenancy::connect_control_pool(url)
            .map(DatabaseState::Configured)
            .unwrap_or(DatabaseState::Unreachable);
        Self {
            control,
            tenants: tenancy::TenantRegistry::new(),
            database_url: Some(url.to_string()),
            connect_options: url.parse().ok(),
            database,
            allowed_origins: config::default_allowed_origins(),
            cookie_secure: false,
            session_ttl: Duration::from_secs(12 * 60 * 60),
            lifecycle: auth::lifecycle::LifecycleConfig::disabled(),
            trust_loopback_proxy: false,
            console_settings: auth::console::settings::SettingsCache::new(),
            product_lookup: std::sync::Arc::new(product_lookup::ProductLookup::disabled()),
            live: live::LiveHub::new(),
            ai: std::sync::Arc::new(ai::AiConfig::disabled()),
            answers: std::sync::Arc::default(),
            integrations: integrations::Integrations::disabled(),
        }
    }

    pub fn from_env(database: DatabaseState) -> Self {
        let control = std::env::var("DATABASE_URL")
            .ok()
            .and_then(|url| tenancy::connect_control_pool(&url).ok())
            .map(DatabaseState::Configured)
            .unwrap_or_else(|| match &database {
                // Same URL backs both pools: mirror reachability so control
                // failures stay explicit instead of silently unpinned.
                DatabaseState::Configured(_) => DatabaseState::Unreachable,
                other => other.clone(),
            });
        let database_url = std::env::var("DATABASE_URL").ok();
        let product_lookup = match &control {
            DatabaseState::Configured(pool) => {
                product_lookup::ProductLookup::from_env().keeping_answers_in(pool.clone())
            }
            _ => product_lookup::ProductLookup::from_env(),
        };
        Self {
            control,
            tenants: tenancy::TenantRegistry::new(),
            connect_options: database_url.as_deref().and_then(|url| url.parse().ok()),
            database_url,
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
            lifecycle: auth::lifecycle::LifecycleConfig::from_env(),
            trust_loopback_proxy: config::parse_trust_loopback_proxy(
                std::env::var("KHANECT_TRUST_LOOPBACK_PROXY")
                    .ok()
                    .as_deref(),
            ),
            console_settings: auth::console::settings::SettingsCache::new(),
            product_lookup: std::sync::Arc::new(product_lookup),
            live: live::LiveHub::new(),
            ai: std::sync::Arc::new(ai::AiConfig::from_env()),
            answers: std::sync::Arc::default(),
            integrations: integrations::Integrations::from_env(),
        }
    }

    /// Ends every live update stream, so a restart never waits for one.
    pub fn end_live_streams(&self) {
        self.live.end_all();
    }

    /// Seal two-factor secrets saved before `KHANECT_TWO_FACTOR_KEY` was set.
    /// A failure is logged and tried again at the next start.
    pub async fn seal_two_factor_secrets(&self) {
        use crate::auth::two_factor::{FactorOwner, seal_saved_secrets};
        if let Some(error) = &self.lifecycle.two_factor_key_error {
            tracing::warn!("two-factor secrets are not sealed: {error}");
        }
        let Some(key) = self.lifecycle.two_factor_key else {
            return;
        };
        for (database, kind) in [
            (&self.control, FactorOwner::Managed("")),
            (&self.database, FactorOwner::Legacy("")),
        ] {
            let DatabaseState::Configured(pool) = database else {
                continue;
            };
            match seal_saved_secrets(pool, kind, key).await {
                Ok(0) => {}
                Ok(count) => tracing::info!("sealed {count} saved two-factor secrets"),
                Err(_) => tracing::error!("saved two-factor secrets could not be sealed"),
            }
        }
    }

    /// Startup, before any question is taken: say what AI is on, and give
    /// back the questions an earlier run left unanswered.
    pub async fn start_ai(&self) {
        self.ai.log();
        self.integrations.log();
        let DatabaseState::Configured(control) = &self.control else {
            return;
        };
        match ai::ledger::release_all(control).await {
            Ok(0) => {}
            Ok(released) => tracing::info!(released, "gave back unanswered AI questions"),
            Err(error) => {
                tracing::warn!(
                    code = error.code,
                    "unanswered AI questions were not given back"
                );
            }
        }
    }

    /// Prepare and send webhooks until the server stops.
    pub async fn send_webhooks(self) {
        integrations::sender::run(self).await;
    }

    /// The minute pass: give back questions nobody answers any more and
    /// queue the owner emails that are due.
    pub async fn sweep_ai(&self) {
        let DatabaseState::Configured(control) = &self.control else {
            return;
        };
        match ai::ledger::sweep(control).await {
            Ok(0) => {}
            Ok(released) => tracing::warn!(released, "gave back AI questions held too long"),
            Err(error) => tracing::warn!(code = error.code, "AI question sweep failed"),
        }
        if let Err(error) = ai::notices::send_due(self).await {
            tracing::warn!(code = error.code, "AI emails to owners failed");
        }
    }

    /// Logs the Scan to fill sources once at start, and any setting that
    /// turned one off.
    pub fn log_product_lookups(&self) {
        for warning in self.product_lookup.warnings() {
            tracing::warn!("{warning}");
        }
        let sources = self.product_lookup.source_ids();
        if sources.is_empty() {
            tracing::info!("Scan to fill reads shop records only");
        } else {
            tracing::info!(
                "Scan to fill asks shop records, then merges {}",
                sources.join(", ")
            );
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

/// Explicit renderer/runtime injection; standard app() is deterministic and
/// never reads ambient document configuration or starts a worker in tests.
pub fn app_with_document_runtime(
    state: AppState,
    runtime: &document_runtime::DocumentRuntime,
) -> Router {
    http::router_with_document_dependencies(state, runtime.dependencies())
}

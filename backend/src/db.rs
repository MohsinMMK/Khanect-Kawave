use std::time::Duration;

use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};

use crate::error::AppError;

const DATABASE_ACQUIRE_TIMEOUT: Duration = Duration::from_secs(2);
pub const DATABASE_PING_TIMEOUT: Duration = Duration::from_secs(2);
/// Owned postgres:18.6 leaves `max_connections` at 100. Lane A budget:
/// legacy pool owns 5 of the 20-connection ceiling, worst case 17 in use
/// (see `crate::tenancy::pool_budget_doc`).
const DATABASE_MAX_CONNECTIONS: u32 = 5;

/// Dedicated control-plane schema. All control tables and the control
/// migration ledger live here; sibling lanes share this contract.
pub const CONTROL_SCHEMA: &str = "kawave_control";
/// Schema the legacy application pool is pinned to. Explicit so tests can
/// assert the realm instead of trusting URL/role defaults.
pub const LEGACY_PUBLIC_SCHEMA: &str = "public";

/// URL parse failure for pool constructors that report it distinctly.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DbUrlError;

/// Build a lazy pool with an explicit ceiling from the same DATABASE_URL.
/// Used for control/tenant/test pools so the 20-connection budget is exact.
pub fn connect_pool_with_max(
    database_url: &str,
    max_connections: u32,
) -> Result<PgPool, DbUrlError> {
    let options: PgConnectOptions = database_url.parse().map_err(|_| DbUrlError)?;
    Ok(PgPoolOptions::new()
        .max_connections(max_connections)
        .min_connections(0)
        .acquire_timeout(DATABASE_ACQUIRE_TIMEOUT)
        .connect_lazy_with(options))
}

#[derive(Clone, Debug)]
pub enum DatabaseState {
    /// DATABASE_URL missing or blank.
    Missing,
    /// DATABASE_URL present but unusable (malformed). No pool is created.
    Unreachable,
    /// Lazy pool from a parseable URL. Readiness still pings before claiming ready.
    Configured(PgPool),
}

/// Create a lazy pool from `DATABASE_URL` when the URL parses.
/// Does not connect at startup, so readiness can recover after an initial outage.
/// Malformed URLs become `Unreachable` without panicking or logging the URL.
pub fn connect_database(database_url: Option<&str>) -> DatabaseState {
    let Some(url) = database_url
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return DatabaseState::Missing;
    };

    let scheme_ok = url
        .split_once(':')
        .map(|(scheme, _)| {
            scheme.eq_ignore_ascii_case("postgres") || scheme.eq_ignore_ascii_case("postgresql")
        })
        .unwrap_or(false);
    if !scheme_ok {
        return DatabaseState::Unreachable;
    }

    match url.parse::<PgConnectOptions>() {
        Ok(options) => {
            // Pin the legacy pool to `public`, overriding any URL `options`
            // or role-level default search_path (appended `-c` wins in
            // Postgres, and startup parameters override role defaults).
            // Without this, a hostile or stale search_path could resolve
            // legacy business queries against a managed schema.
            let options = options
                .options([("search_path", LEGACY_PUBLIC_SCHEMA)])
                .options(crate::config::request_pool_session_limits());
            let pool = PgPoolOptions::new()
                .max_connections(DATABASE_MAX_CONNECTIONS)
                .acquire_timeout(DATABASE_ACQUIRE_TIMEOUT)
                .connect_lazy_with(options);
            DatabaseState::Configured(pool)
        }
        Err(_) => DatabaseState::Unreachable,
    }
}

pub async fn ping_database(pool: &PgPool) -> Result<(), sqlx::Error> {
    match tokio::time::timeout(DATABASE_PING_TIMEOUT, sqlx::query("SELECT 1").execute(pool)).await {
        Ok(Ok(_)) => Ok(()),
        Ok(Err(error)) => Err(error),
        Err(_elapsed) => Err(sqlx::Error::PoolTimedOut),
    }
}

/// Legacy business migrations, then the legacy registration. Migrations run
/// on a temporary two-connection pool built from the legacy pool's options
/// with the request limits lifted (`statement_timeout` and
/// `idle_in_transaction_session_timeout` 0, appended so they win), because a
/// data-rewriting migration may legitimately run longer than a request. The
/// pool is closed before this returns.
pub async fn migrate(pool: &PgPool) -> Result<(), sqlx::Error> {
    let unbounded = (*pool.connect_options()).clone().options([
        ("statement_timeout", "0"),
        ("idle_in_transaction_session_timeout", "0"),
    ]);
    let migration_pool = PgPoolOptions::new()
        .max_connections(2)
        .min_connections(0)
        .acquire_timeout(DATABASE_ACQUIRE_TIMEOUT)
        .connect_lazy_with(unbounded);
    let migrated = migrate_business(&migration_pool).await;
    migration_pool.close().await;
    migrated?;
    crate::tenancy::register_legacy_business(pool)
        .await
        .map_err(|error| sqlx::Error::Protocol(error.message))?;
    Ok(())
}

/// Ensure the control plane exists using a TEMPORARY migration pool pinned to
/// `kawave_control`. The pool is closed before this function returns, so no
/// migration connection survives into the state pools opened afterwards.
/// Runs the control migrator (ledger `control_schema_migrations` inside
/// `kawave_control`) and the legacy registration. Idempotent.
pub async fn ensure_control_schema(database_url: &str) -> Result<(), sqlx::Error> {
    let options: PgConnectOptions = database_url
        .parse()
        .map_err(|error| sqlx::Error::Protocol(format!("unusable DATABASE_URL: {error}")))?;
    let pinned = options.options([("search_path", CONTROL_SCHEMA)]);
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .min_connections(0)
        .acquire_timeout(DATABASE_ACQUIRE_TIMEOUT)
        .connect_lazy_with(pinned);
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "CREATE SCHEMA IF NOT EXISTS {CONTROL_SCHEMA}"
    )))
    .execute(&pool)
    .await?;
    {
        let mut migrator = sqlx::migrate!("./control_migrations");
        migrator.dangerous_set_table_name("control_schema_migrations");
        migrator
            .run(&pool)
            .await
            .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
    }
    crate::tenancy::register_legacy_business(&pool)
        .await
        .map_err(|error| sqlx::Error::Protocol(error.message))?;
    pool.close().await;
    Ok(())
}

/// Business migrator: `migrations/` on the pool's pinned schema (legacy
/// public or one tenant schema). Never applies control migrations.
pub async fn migrate_business(pool: &PgPool) -> Result<(), sqlx::Error> {
    sqlx::migrate!("./migrations")
        .run(pool)
        .await
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))
}

/// Business migrator on one explicitly held connection (provisioning holds
/// a session advisory lock on this connection through migrate/seed, so no
/// concurrent worker can interleave schema work). Same migration set as
/// `migrate_business`; runs on the caller's connection via the migrator's
/// direct path. The connection is dropped (TCP close releases the session
/// lock) if the caller is cancelled — nothing pooled is ever poisoned.
pub async fn migrate_business_on(conn: &mut sqlx::PgConnection) -> Result<(), sqlx::Error> {
    sqlx::migrate!("./migrations")
        .run_direct(None, conn, false)
        .await
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))
}

pub fn require_pool(database: &DatabaseState) -> Result<&PgPool, AppError> {
    match database {
        DatabaseState::Configured(pool) => Ok(pool),
        _ => Err(AppError::unavailable()),
    }
}

impl DatabaseState {
    /// Redacted state name for Debug output. Never renders pool internals
    /// (sqlx pool Debug includes connect options with credentials).
    pub fn kind(&self) -> &'static str {
        match self {
            DatabaseState::Missing => "Missing",
            DatabaseState::Unreachable => "Unreachable",
            DatabaseState::Configured(_) => "Configured(..)",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn connect_database_without_url_is_missing() {
        let state = connect_database(None);
        assert!(matches!(state, DatabaseState::Missing));
        let state = connect_database(Some("   "));
        assert!(matches!(state, DatabaseState::Missing));
    }

    #[tokio::test]
    async fn malformed_database_url_is_unreachable_without_panic() {
        for candidate in [
            "not-a-postgres-url",
            "http://127.0.0.1:5433/khanect",
            "postgres://127.0.0.1:99999/khanect",
            "postgres://127.0.0.1:5433/khanect?sslmode=bogus",
        ] {
            let state = connect_database(Some(candidate));
            assert!(
                matches!(state, DatabaseState::Unreachable),
                "malformed URL must be unreachable without panicking"
            );
        }
    }
}

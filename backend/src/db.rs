use std::time::Duration;

use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};

use crate::error::AppError;

const DATABASE_ACQUIRE_TIMEOUT: Duration = Duration::from_secs(2);
pub const DATABASE_PING_TIMEOUT: Duration = Duration::from_secs(2);
/// Owned postgres:18.6 leaves `max_connections` at 100. Keep the app pool well
/// under that, including `superuser_reserved_connections` (3).
const DATABASE_MAX_CONNECTIONS: u32 = 20;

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

pub async fn migrate(pool: &PgPool) -> Result<(), sqlx::Error> {
    sqlx::migrate!("./migrations")
        .run(pool)
        .await
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))
}

pub fn require_pool(database: &DatabaseState) -> Result<&PgPool, AppError> {
    match database {
        DatabaseState::Configured(pool) => Ok(pool),
        _ => Err(AppError::unavailable()),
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

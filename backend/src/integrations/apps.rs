//! The apps a shop's owner let in: API keys (`key`) and client ID and secret
//! (`client`). Read and changed through the shop's own connection, so one
//! shop can never name another's app.
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::json;
use sqlx::PgConnection;

use super::Scope;
use super::credentials::{Fresh, Kind, new_app_id};
use super::events::Event;
use crate::error::AppError;

/// Live apps in one shop: far above any real use, so a mistake cannot fill
/// the table.
const MOST_APPS: i64 = 50;
/// How long the earlier secret still works when the owner keeps both.
const OVERLAP: &str = "24 hours";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AppKind {
    Key,
    Client,
}

impl AppKind {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Key => "key",
            Self::Client => "client",
        }
    }

    pub(crate) fn parse(value: &str) -> Option<Self> {
        [Self::Key, Self::Client]
            .into_iter()
            .find(|kind| kind.as_str() == value)
    }

    const fn secret(self) -> Kind {
        match self {
            Self::Key => Kind::Key,
            Self::Client => Kind::ClientSecret,
        }
    }
}

/// An app as Settings shows it. Never any secret, only its last letters.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub(crate) struct AppRow {
    pub(crate) app_id: String,
    pub(crate) kind: String,
    pub(crate) name: String,
    pub(crate) scopes: Vec<String>,
    pub(crate) redirect_uris: Vec<String>,
    /// The newest secret's last four characters.
    pub(crate) last4: Option<String>,
    /// While the secret before it still works.
    pub(crate) previous_ends_at: Option<DateTime<Utc>>,
    pub(crate) expires_at: Option<DateTime<Utc>>,
    pub(crate) last_used_at: Option<DateTime<Utc>>,
    pub(crate) created_by_name: String,
    pub(crate) created_at: DateTime<Utc>,
}

pub(crate) struct NewApp {
    pub(crate) kind: AppKind,
    pub(crate) name: String,
    /// Already checked by `checked_scopes`.
    pub(crate) scopes: Vec<String>,
    pub(crate) redirect_uris: Vec<String>,
    pub(crate) expires_in_days: Option<i32>,
}

pub(crate) fn checked_name(name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if !(1..=60).contains(&name.chars().count()) || name.chars().any(char::is_control) {
        return Err(AppError::validation("The name must be 1 to 60 characters."));
    }
    Ok(name.to_string())
}

fn checked_days(days: Option<i32>) -> Result<Option<i32>, AppError> {
    match days {
        Some(days) if !(1..=3650).contains(&days) => {
            Err(AppError::validation("Choose when the key ends."))
        }
        days => Ok(days),
    }
}

pub(crate) fn gone() -> AppError {
    AppError::not_found("This app was not found. It may have been removed.")
}

const APP_COLUMNS: &str = "a.app_id, a.kind, a.name, a.scopes, a.redirect_uris,
    (SELECT s.last4 FROM kawave_control.integration_secrets s
      WHERE s.app_id = a.app_id AND s.ends_at IS NULL ORDER BY s.created_at DESC LIMIT 1) AS last4,
    (SELECT max(s.ends_at) FROM kawave_control.integration_secrets s
      WHERE s.app_id = a.app_id AND s.ends_at > clock_timestamp()) AS previous_ends_at,
    a.expires_at, a.last_used_at, a.created_by_name, a.created_at";

pub(crate) async fn list(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<Vec<AppRow>, AppError> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {APP_COLUMNS} FROM kawave_control.integration_apps a
          WHERE a.business_id = $1 AND a.revoked_at IS NULL
          ORDER BY a.created_at DESC, a.app_id"
    )))
    .bind(business_id)
    .fetch_all(conn)
    .await?)
}

pub(crate) async fn read(
    conn: &mut PgConnection,
    business_id: &str,
    app_id: &str,
) -> Result<AppRow, AppError> {
    sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {APP_COLUMNS} FROM kawave_control.integration_apps a
          WHERE a.business_id = $1 AND a.app_id = $2 AND a.revoked_at IS NULL"
    )))
    .bind(business_id)
    .bind(app_id)
    .fetch_optional(conn)
    .await?
    .ok_or_else(gone)
}

async fn keep_secret(
    conn: &mut PgConnection,
    app_id: &str,
    kind: AppKind,
) -> Result<Fresh, AppError> {
    let fresh = Fresh::new(kind.secret());
    sqlx::query(
        "INSERT INTO kawave_control.integration_secrets (secret_hash, app_id, last4)
         VALUES ($1, $2, $3)",
    )
    .bind(fresh.hash())
    .bind(app_id)
    .bind(fresh.last4())
    .execute(conn)
    .await?;
    Ok(fresh)
}

/// Let a new app in. Its secret is in the answer and nowhere else.
pub(crate) async fn create(
    conn: &mut PgConnection,
    business_id: &str,
    user_id: &str,
    new: &NewApp,
) -> Result<(AppRow, Fresh), AppError> {
    let name = checked_name(&new.name)?;
    let days = checked_days(new.expires_in_days)?;
    // Two at once queue here, so the limit holds.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('integration-apps:' || $1))")
        .bind(business_id)
        .execute(&mut *conn)
        .await?;
    let live: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.integration_apps
          WHERE business_id = $1 AND revoked_at IS NULL",
    )
    .bind(business_id)
    .fetch_one(&mut *conn)
    .await?;
    if live >= MOST_APPS {
        return Err(AppError::conflict(
            "This shop has 50 apps, the most there can be. Remove one you no longer use.",
        ));
    }
    let app_id = new_app_id();
    sqlx::query(concat!(
        "INSERT INTO kawave_control.integration_apps
             (app_id, business_id, kind, name, scopes, redirect_uris, expires_at,
              created_by_user_id, created_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp() + make_interval(days => $7), $8,
                 COALESCE((SELECT ",
        crate::staff_name_sql!("u."),
        " FROM users u WHERE u.id = $8), ''))"
    ))
    .bind(&app_id)
    .bind(business_id)
    .bind(new.kind.as_str())
    .bind(&name)
    .bind(&new.scopes)
    .bind(&new.redirect_uris)
    .bind(days)
    .bind(user_id)
    .execute(&mut *conn)
    .await?;
    let secret = keep_secret(conn, &app_id, new.kind).await?;
    crate::ai::settings::audit(
        conn,
        user_id,
        "integration_app.create",
        "integration_app",
        &app_id,
        json!({ "kind": new.kind.as_str(), "name": name, "scopes": new.scopes }),
    )
    .await?;
    Ok((read(conn, business_id, &app_id).await?, secret))
}

/// Where a browser sign-in may return to: exact addresses, https or this
/// computer, for an app with a client ID only.
pub(crate) fn checked_redirects(
    kind: AppKind,
    addresses: &[String],
) -> Result<Vec<String>, AppError> {
    let addresses: Vec<String> = addresses
        .iter()
        .map(|address| address.trim().to_string())
        .filter(|address| !address.is_empty())
        .collect();
    if kind == AppKind::Key && !addresses.is_empty() {
        return Err(AppError::validation(
            "An API key has no return address. Choose a client ID and secret.",
        ));
    }
    if addresses.len() > 10 {
        return Err(AppError::validation("Add 10 return addresses or fewer."));
    }
    let allowed = |address: &String| {
        address.len() <= 500
            && url::Url::parse(address).is_ok_and(|url| {
                let this_computer =
                    matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
                (url.scheme() == "https" || (url.scheme() == "http" && this_computer))
                    && url.host_str().is_some()
                    && url.fragment().is_none()
                    && url.username().is_empty()
                    && url.password().is_none()
            })
    };
    if !addresses.iter().all(allowed) {
        return Err(AppError::validation(
            "A return address must start with https:// and have no # in it.",
        ));
    }
    Ok(addresses)
}

/// Whether a change lets the app do or go anywhere it could not before.
pub(crate) fn gives_more(before: &AppRow, scopes: &[String], redirect_uris: &[String]) -> bool {
    let had = |scope: &String| {
        Scope::parse(scope).is_some_and(|needed| {
            let mut held = before.scopes.iter().filter_map(|held| Scope::parse(held));
            held.any(|held| held.opens(needed))
        })
    };
    !scopes.iter().all(had)
        || redirect_uris
            .iter()
            .any(|address| !before.redirect_uris.contains(address))
}

/// The app as it is now, held until the transaction ends.
pub(crate) async fn lock(
    conn: &mut PgConnection,
    business_id: &str,
    app_id: &str,
) -> Result<AppRow, AppError> {
    sqlx::query(
        "SELECT 1 FROM kawave_control.integration_apps
          WHERE business_id = $1 AND app_id = $2 AND revoked_at IS NULL FOR UPDATE",
    )
    .bind(business_id)
    .bind(app_id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(gone)?;
    read(conn, business_id, app_id).await
}

/// Rename an app or change what it may do and where it may return to.
pub(crate) async fn update(
    conn: &mut PgConnection,
    user_id: &str,
    business_id: &str,
    before: &AppRow,
    name: &str,
    scopes: &[String],
    redirect_uris: &[String],
) -> Result<AppRow, AppError> {
    let name = checked_name(name)?;
    let app_id = &before.app_id;
    sqlx::query(
        "UPDATE kawave_control.integration_apps
            SET name = $3, scopes = $4, redirect_uris = $5, updated_at = clock_timestamp()
          WHERE business_id = $1 AND app_id = $2 AND revoked_at IS NULL",
    )
    .bind(business_id)
    .bind(app_id)
    .bind(&name)
    .bind(scopes)
    .bind(redirect_uris)
    .execute(&mut *conn)
    .await?;
    // What a token may do never outlives the app's own access.
    let opened: Vec<&str> = Scope::ALL
        .into_iter()
        .filter(|needed| {
            let mut held = scopes.iter().filter_map(|scope| Scope::parse(scope));
            held.any(|held| held.opens(*needed))
        })
        .map(Scope::as_str)
        .collect();
    sqlx::query(
        "UPDATE kawave_control.integration_tokens
            SET revoked_at = clock_timestamp()
          WHERE app_id = $1 AND revoked_at IS NULL AND NOT scopes <@ $2",
    )
    .bind(app_id)
    .bind(&opened)
    .execute(&mut *conn)
    .await?;
    // Nor does what still waits to be sent to it.
    let closed: Vec<&str> = Event::ALL
        .into_iter()
        .filter(|event| !opened.contains(&event.needs().as_str()))
        .map(Event::as_str)
        .collect();
    sqlx::query(
        "UPDATE kawave_control.webhook_deliveries d
            SET status = 'failed', problem = 'no_access'
           FROM kawave_control.webhook_endpoints e, kawave_control.integration_events v
          WHERE e.app_id = $1 AND d.endpoint_id = e.endpoint_id AND d.status = 'waiting'
            AND v.event_id = d.event_id AND v.event_type = ANY ($2)",
    )
    .bind(app_id)
    .bind(&closed)
    .execute(&mut *conn)
    .await?;
    crate::ai::settings::audit(
        conn,
        user_id,
        "integration_app.update",
        "integration_app",
        app_id,
        json!({
            "before": { "name": before.name, "scopes": before.scopes },
            "after": { "name": name, "scopes": scopes },
        }),
    )
    .await?;
    read(conn, business_id, app_id).await
}

/// A new secret in place of the one now. The earlier one ends at once, or
/// tomorrow when the owner needs time to change it in the app.
pub(crate) async fn replace_secret(
    conn: &mut PgConnection,
    business_id: &str,
    user_id: &str,
    app_id: &str,
    keep_earlier: bool,
) -> Result<(AppRow, Fresh), AppError> {
    let kind: Option<String> = sqlx::query_scalar(
        "SELECT kind FROM kawave_control.integration_apps
          WHERE business_id = $1 AND app_id = $2 AND revoked_at IS NULL FOR UPDATE",
    )
    .bind(business_id)
    .bind(app_id)
    .fetch_optional(&mut *conn)
    .await?;
    let kind = kind.as_deref().and_then(AppKind::parse).ok_or_else(gone)?;
    if keep_earlier {
        // Only the newest gets the extra day; one already ending goes now.
        sqlx::query(
            "DELETE FROM kawave_control.integration_secrets
              WHERE app_id = $1 AND ends_at IS NOT NULL",
        )
        .bind(app_id)
        .execute(&mut *conn)
        .await?;
        sqlx::query(
            "UPDATE kawave_control.integration_secrets
                SET ends_at = clock_timestamp() + $2::text::interval WHERE app_id = $1",
        )
        .bind(app_id)
        .bind(OVERLAP)
        .execute(&mut *conn)
        .await?;
    } else {
        sqlx::query("DELETE FROM kawave_control.integration_secrets WHERE app_id = $1")
            .bind(app_id)
            .execute(&mut *conn)
            .await?;
        // A replaced secret may have leaked, and so may what it was used for.
        end_tokens(conn, app_id).await?;
    }
    let secret = keep_secret(conn, app_id, kind).await?;
    crate::ai::settings::audit(
        conn,
        user_id,
        "integration_app.new_secret",
        "integration_app",
        app_id,
        json!({ "keep_earlier": keep_earlier }),
    )
    .await?;
    Ok((read(conn, business_id, app_id).await?, secret))
}

async fn end_tokens(conn: &mut PgConnection, app_id: &str) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.integration_tokens SET revoked_at = clock_timestamp()
          WHERE app_id = $1 AND revoked_at IS NULL",
    )
    .bind(app_id)
    .execute(conn)
    .await?;
    Ok(())
}

/// Stop an app for good: its secrets, tokens and own webhooks go now.
pub(crate) async fn remove(
    conn: &mut PgConnection,
    business_id: &str,
    user_id: &str,
    app_id: &str,
) -> Result<(), AppError> {
    let name: Option<String> = sqlx::query_scalar(
        "UPDATE kawave_control.integration_apps
            SET revoked_at = clock_timestamp(), updated_at = clock_timestamp()
          WHERE business_id = $1 AND app_id = $2 AND revoked_at IS NULL RETURNING name",
    )
    .bind(business_id)
    .bind(app_id)
    .fetch_optional(&mut *conn)
    .await?;
    let name = name.ok_or_else(gone)?;
    for table in [
        "integration_secrets",
        "integration_tokens",
        "webhook_endpoints",
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DELETE FROM kawave_control.{table} WHERE app_id = $1"
        )))
        .bind(app_id)
        .execute(&mut *conn)
        .await?;
    }
    crate::ai::settings::audit(
        conn,
        user_id,
        "integration_app.remove",
        "integration_app",
        app_id,
        json!({ "name": name }),
    )
    .await
}

/// Closing a shop ends everything connected to it, in the same transaction.
pub(crate) async fn forget_closed_shop(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<(), AppError> {
    for table in [
        "webhook_endpoints",
        "integration_events",
        "incoming_hooks",
        "integration_apps",
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DELETE FROM kawave_control.{table} WHERE business_id = $1"
        )))
        .bind(business_id)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

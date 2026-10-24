//! Console sign-up and access settings (CON-8, `docs/specs/platform.md`,
//! Sign-up, announcements and team): whether new shops can sign up by email
//! or with Google, whether a new shop waits for approval, which countries
//! may start a shop, email domains that cannot sign up and a maintenance
//! window.
//!
//! The server environment (`KHANECT_REGISTRATION_ENABLED`, email and Google
//! configuration) still decides whether sign-up can happen at all; these
//! settings only close it further. They live in one
//! `kawave_control.console_settings` row. Request paths read them through a
//! short cache in `AppState`; a Console change clears it at once.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{Postgres, Transaction};

use crate::AppState;
use crate::auth::console::audit::{Entry, TableAction};
use crate::auth::console::session::ConsoleSession;
use crate::auth::console::shop_actions::{Begun, begin};
use crate::db::{DatabaseState, require_pool};
use crate::error::AppError;

/// How long a read of the settings is reused on request paths.
const CACHE_FOR: Duration = Duration::from_secs(10);

/// The most blocked email domains.
pub const BLOCKED_DOMAINS_LIMIT: usize = 500;

/// The longest maintenance window.
const MAINTENANCE_LIMIT_HOURS: i64 = 72;

/// The settings as stored. The defaults (no row, or a database without
/// the table) change nothing about the server's own behaviour.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct ConsoleSettings {
    pub signup_open: bool,
    pub google_signup_open: bool,
    pub approval_required: bool,
    /// `None`: shops from every country.
    pub allowed_countries: Option<Vec<String>>,
    pub blocked_email_domains: Vec<String>,
    pub maintenance_starts_at: Option<DateTime<Utc>>,
    pub maintenance_ends_at: Option<DateTime<Utc>>,
    pub version: i32,
    pub updated_at: Option<DateTime<Utc>>,
    /// The name of the operator who made the last change.
    pub updated_by_name: Option<String>,
}

impl Default for ConsoleSettings {
    fn default() -> Self {
        Self {
            signup_open: true,
            google_signup_open: true,
            approval_required: true,
            allowed_countries: None,
            blocked_email_domains: Vec::new(),
            maintenance_starts_at: None,
            maintenance_ends_at: None,
            version: 1,
            updated_at: None,
            updated_by_name: None,
        }
    }
}

impl ConsoleSettings {
    /// Shop staff can read but not change while `now` is in the window.
    pub fn in_maintenance(&self, now: DateTime<Utc>) -> bool {
        match (self.maintenance_starts_at, self.maintenance_ends_at) {
            (Some(starts), Some(ends)) => starts <= now && now < ends,
            _ => false,
        }
    }

    /// Whether `email`'s domain, or a domain it is under, is blocked.
    pub fn blocks_email(&self, email: &str) -> bool {
        let Some((_, domain)) = email.rsplit_once('@') else {
            return false;
        };
        let domain = domain.to_ascii_lowercase();
        self.blocked_email_domains.iter().any(|blocked| {
            domain == *blocked
                || domain
                    .strip_suffix(blocked.as_str())
                    .is_some_and(|rest| rest.ends_with('.'))
        })
    }

    /// Whether a shop in `country_code` may finish setup.
    pub fn allows_country(&self, country_code: &str) -> bool {
        self.allowed_countries
            .as_ref()
            .is_none_or(|codes| codes.iter().any(|code| code == country_code))
    }
}

/// The refusal for an email whose domain is blocked.
pub fn email_blocked() -> AppError {
    AppError::new(
        axum::http::StatusCode::UNPROCESSABLE_ENTITY,
        "email_domain_blocked",
        "Kawave can't be used with this email address. Use another one.",
    )
}

/// The refusal for a shop in a country that is not open yet.
pub fn country_closed() -> AppError {
    AppError::new(
        axum::http::StatusCode::UNPROCESSABLE_ENTITY,
        "country_not_open",
        "Kawave isn't open to shops in this country yet.",
    )
}

/// The refusal for a shop change during maintenance.
pub fn under_maintenance() -> AppError {
    AppError::new(
        axum::http::StatusCode::SERVICE_UNAVAILABLE,
        "maintenance",
        "Kawave is being updated. You can look at your records, but changes wait until it is done.",
    )
}

/// The last read of the settings and when it was made.
#[derive(Debug, Default)]
pub struct SettingsCache {
    slot: Mutex<Option<(Instant, Arc<ConsoleSettings>)>>,
}

impl SettingsCache {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    fn fresh(&self) -> Option<Arc<ConsoleSettings>> {
        let slot = self.slot.lock().ok()?;
        slot.as_ref()
            .filter(|(read_at, _)| read_at.elapsed() < CACHE_FOR)
            .map(|(_, settings)| settings.clone())
    }

    fn store(&self, settings: Arc<ConsoleSettings>) {
        if let Ok(mut slot) = self.slot.lock() {
            *slot = Some((Instant::now(), settings));
        }
    }

    /// Forget the last read, so the next request reads the row again.
    pub fn clear(&self) {
        if let Ok(mut slot) = self.slot.lock() {
            *slot = None;
        }
    }
}

const SETTINGS_SELECT: &str = "
    SELECT s.signup_open, s.google_signup_open, s.approval_required, s.allowed_countries,
           s.blocked_email_domains, s.maintenance_starts_at, s.maintenance_ends_at,
           s.version, s.updated_at,
           (SELECT o.display_name FROM kawave_control.console_operators o
             WHERE o.operator_id = s.updated_by) AS updated_by_name
    FROM kawave_control.console_settings s";

/// The settings for a request path, from the cache when it is fresh. A
/// server without a control database, or one that cannot read the row,
/// gets the defaults, which change nothing; such a read is not kept.
pub async fn current(state: &AppState) -> Arc<ConsoleSettings> {
    if let Some(settings) = state.console_settings.fresh() {
        return settings;
    }
    let DatabaseState::Configured(control) = &state.control else {
        return Arc::new(ConsoleSettings::default());
    };
    match sqlx::query_as::<_, ConsoleSettings>(SETTINGS_SELECT)
        .fetch_optional(control)
        .await
    {
        Ok(found) => {
            let settings = Arc::new(found.unwrap_or_default());
            state.console_settings.store(settings.clone());
            settings
        }
        Err(error) => {
            tracing::warn!(%error, "console settings could not be read; using the defaults");
            Arc::new(ConsoleSettings::default())
        }
    }
}

/// The settings read inside a transaction (any pool on the control
/// database): setup completion decides approval and the country with the
/// row as it is now, not a cached copy.
pub async fn read_tx(tx: &mut Transaction<'_, Postgres>) -> Result<ConsoleSettings, AppError> {
    Ok(sqlx::query_as::<_, ConsoleSettings>(SETTINGS_SELECT)
        .fetch_optional(&mut **tx)
        .await?
        .unwrap_or_default())
}

/// What the server environment allows, shown beside the settings so the
/// page can say when a switch has no effect.
#[derive(Debug, Clone, Serialize)]
pub struct ServerSignup {
    pub registration_enabled: bool,
    pub email_configured: bool,
    pub google_configured: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SettingsView {
    pub settings: ConsoleSettings,
    pub server: ServerSignup,
    /// Sign-up as people see it now: the server and these settings.
    pub signup_open: bool,
    pub google_signup_open: bool,
    pub in_maintenance: bool,
}

pub async fn view(state: &AppState) -> Result<SettingsView, AppError> {
    let control = require_pool(&state.control)?;
    let settings = sqlx::query_as::<_, ConsoleSettings>(SETTINGS_SELECT)
        .fetch_optional(control)
        .await?
        .unwrap_or_default();
    let status = crate::auth::lifecycle::lifecycle_status(&state.lifecycle);
    Ok(SettingsView {
        server: ServerSignup {
            registration_enabled: state.lifecycle.registration_enabled,
            email_configured: status.email_configured,
            google_configured: status.google_sign_in,
        },
        signup_open: status.signup_open && settings.signup_open,
        google_signup_open: status.google_signup_open && settings.google_signup_open,
        in_maintenance: settings.in_maintenance(Utc::now()),
        settings,
    })
}

/// The settings as the Console writes them, before checks.
#[derive(Debug, Clone)]
pub struct SettingsWrite {
    pub signup_open: bool,
    pub google_signup_open: bool,
    pub approval_required: bool,
    pub allowed_countries: Option<Vec<String>>,
    pub blocked_email_domains: Vec<String>,
    pub maintenance_starts_at: Option<DateTime<Utc>>,
    pub maintenance_ends_at: Option<DateTime<Utc>>,
}

/// A domain as stored: lowercase, no `@`, at least one dot, letters,
/// digits and hyphens between the dots.
pub fn parse_domain(raw: &str) -> Result<String, AppError> {
    let domain = raw.trim().trim_start_matches('@').to_ascii_lowercase();
    let sound = (3..=253).contains(&domain.len())
        && domain.contains('.')
        && domain.split('.').all(|label| {
            (1..=63).contains(&label.len())
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        });
    if sound {
        Ok(domain)
    } else {
        Err(AppError::validation(format!(
            "“{}” isn't an email domain like example.com.",
            raw.trim()
        )))
    }
}

/// The checked write: known countries (sorted, no repeats), sound domains
/// (sorted, no repeats) and a maintenance window that ends in the future,
/// after it starts and within 72 hours.
pub fn checked(write: &SettingsWrite, now: DateTime<Utc>) -> Result<SettingsWrite, AppError> {
    let allowed_countries = match &write.allowed_countries {
        None => None,
        Some(codes) => {
            if codes.is_empty() {
                return Err(AppError::validation(
                    "Choose at least one country, or let every country in.",
                ));
            }
            let mut checked = Vec::with_capacity(codes.len());
            for code in codes {
                let code = code.trim().to_ascii_uppercase();
                if crate::locale::country(&code).is_none() {
                    return Err(AppError::validation("Choose countries from the list."));
                }
                checked.push(code);
            }
            checked.sort();
            checked.dedup();
            Some(checked)
        }
    };
    if write.blocked_email_domains.len() > BLOCKED_DOMAINS_LIMIT {
        return Err(AppError::validation("Block up to 500 email domains."));
    }
    let mut domains = write
        .blocked_email_domains
        .iter()
        .map(|raw| parse_domain(raw))
        .collect::<Result<Vec<_>, _>>()?;
    domains.sort();
    domains.dedup();
    match (write.maintenance_starts_at, write.maintenance_ends_at) {
        (None, None) => {}
        (Some(starts), Some(ends)) => {
            if ends <= starts {
                return Err(AppError::validation(
                    "Maintenance has to end after it starts.",
                ));
            }
            if ends <= now {
                return Err(AppError::validation(
                    "Choose a maintenance end in the future.",
                ));
            }
            if ends - starts > chrono::Duration::hours(MAINTENANCE_LIMIT_HOURS) {
                return Err(AppError::validation(
                    "Keep maintenance to 72 hours or less.",
                ));
            }
        }
        _ => {
            return Err(AppError::validation("Give maintenance a start and an end."));
        }
    }
    Ok(SettingsWrite {
        allowed_countries,
        blocked_email_domains: domains,
        ..write.clone()
    })
}

/// Change the settings (super admin, code again, a reason and an
/// idempotency key). `expected_version` must match the stored row.
pub async fn update(
    state: &AppState,
    session: &ConsoleSession,
    write: &SettingsWrite,
    expected_version: i32,
    action: &TableAction,
) -> Result<Value, AppError> {
    let write = checked(write, Utc::now())?;
    let mut tx = match begin(
        state,
        session,
        "console_settings",
        &action.idempotency_key,
        "settings.update",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    sqlx::query(
        "INSERT INTO kawave_control.console_settings (singleton) VALUES (TRUE)
         ON CONFLICT (singleton) DO NOTHING",
    )
    .execute(&mut *tx)
    .await?;
    let before = sqlx::query_as::<_, ConsoleSettings>(
        "SELECT s.signup_open, s.google_signup_open, s.approval_required, s.allowed_countries,
                s.blocked_email_domains, s.maintenance_starts_at, s.maintenance_ends_at,
                s.version, s.updated_at, NULL::text AS updated_by_name
         FROM kawave_control.console_settings s FOR UPDATE",
    )
    .fetch_one(&mut *tx)
    .await?;
    if before.version != expected_version {
        return Err(AppError::version_conflict(before.version));
    }
    sqlx::query(
        "UPDATE kawave_control.console_settings
         SET signup_open = $1, google_signup_open = $2, approval_required = $3,
             allowed_countries = $4, blocked_email_domains = $5,
             maintenance_starts_at = $6, maintenance_ends_at = $7,
             version = version + 1, updated_at = clock_timestamp(), updated_by = $8",
    )
    .bind(write.signup_open)
    .bind(write.google_signup_open)
    .bind(write.approval_required)
    .bind(&write.allowed_countries)
    .bind(&write.blocked_email_domains)
    .bind(write.maintenance_starts_at)
    .bind(write.maintenance_ends_at)
    .bind(&session.operator.operator_id)
    .execute(&mut *tx)
    .await?;
    let after = sqlx::query_as::<_, ConsoleSettings>(SETTINGS_SELECT)
        .fetch_one(&mut *tx)
        .await?;
    let response = json!({ "version": after.version });
    Entry::by(session, "settings.update")
        .target("console_settings", "console_settings")
        .reason(&action.reason)
        .before(audit_value(&before))
        .after(audit_value(&after))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    state.console_settings.clear();
    Ok(response)
}

/// The settings as one audit row records them.
fn audit_value(settings: &ConsoleSettings) -> Value {
    json!({
        "signup_open": settings.signup_open,
        "google_signup_open": settings.google_signup_open,
        "approval_required": settings.approval_required,
        "allowed_countries": settings.allowed_countries,
        "blocked_email_domains": settings.blocked_email_domains,
        "maintenance_starts_at": settings.maintenance_starts_at,
        "maintenance_ends_at": settings.maintenance_ends_at,
        "version": settings.version,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write() -> SettingsWrite {
        SettingsWrite {
            signup_open: true,
            google_signup_open: true,
            approval_required: true,
            allowed_countries: None,
            blocked_email_domains: Vec::new(),
            maintenance_starts_at: None,
            maintenance_ends_at: None,
        }
    }

    #[test]
    fn blocked_domains_cover_their_subdomains_only() {
        let settings = ConsoleSettings {
            blocked_email_domains: vec!["spam.test".into()],
            ..ConsoleSettings::default()
        };
        assert!(settings.blocks_email("a@spam.test"));
        assert!(settings.blocks_email("a@mail.spam.test"));
        assert!(settings.blocks_email("a@SPAM.test"));
        assert!(!settings.blocks_email("a@notspam.test"));
        assert!(!settings.blocks_email("a@spam.test.qa"));
        assert!(!ConsoleSettings::default().blocks_email("a@spam.test"));
    }

    #[test]
    fn countries_default_to_every_country() {
        assert!(ConsoleSettings::default().allows_country("QA"));
        let only_qatar = ConsoleSettings {
            allowed_countries: Some(vec!["QA".into()]),
            ..ConsoleSettings::default()
        };
        assert!(only_qatar.allows_country("QA"));
        assert!(!only_qatar.allows_country("AE"));
    }

    #[test]
    fn maintenance_is_the_open_window_only() {
        let now = Utc::now();
        let settings = ConsoleSettings {
            maintenance_starts_at: Some(now - chrono::Duration::minutes(5)),
            maintenance_ends_at: Some(now + chrono::Duration::minutes(5)),
            ..ConsoleSettings::default()
        };
        assert!(settings.in_maintenance(now));
        assert!(!settings.in_maintenance(now + chrono::Duration::minutes(5)));
        assert!(!settings.in_maintenance(now - chrono::Duration::minutes(6)));
        assert!(!ConsoleSettings::default().in_maintenance(now));
    }

    #[test]
    fn writes_are_checked_and_tidied() {
        let now = Utc::now();
        let tidy = checked(
            &SettingsWrite {
                allowed_countries: Some(vec!["qa".into(), "AE".into(), "QA".into()]),
                blocked_email_domains: vec!["@Spam.Test".into(), "spam.test".into()],
                ..write()
            },
            now,
        )
        .expect("valid");
        assert_eq!(tidy.allowed_countries, Some(vec!["AE".into(), "QA".into()]));
        assert_eq!(tidy.blocked_email_domains, vec!["spam.test".to_string()]);
        for bad in [
            SettingsWrite {
                allowed_countries: Some(vec![]),
                ..write()
            },
            SettingsWrite {
                allowed_countries: Some(vec!["ZZ".into()]),
                ..write()
            },
            SettingsWrite {
                blocked_email_domains: vec!["no dots".into()],
                ..write()
            },
            SettingsWrite {
                blocked_email_domains: vec!["-bad.test".into()],
                ..write()
            },
            SettingsWrite {
                maintenance_starts_at: Some(now),
                ..write()
            },
            SettingsWrite {
                maintenance_starts_at: Some(now - chrono::Duration::hours(2)),
                maintenance_ends_at: Some(now - chrono::Duration::hours(1)),
                ..write()
            },
            SettingsWrite {
                maintenance_starts_at: Some(now),
                maintenance_ends_at: Some(now + chrono::Duration::hours(73)),
                ..write()
            },
        ] {
            assert!(checked(&bad, now).is_err(), "{bad:?}");
        }
    }
}

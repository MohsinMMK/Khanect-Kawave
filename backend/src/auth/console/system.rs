//! The Console Email and System pages (CON-7, `docs/specs/platform.md`,
//! Approved Console contract).
//!
//! Email reads the outbox and the shared send quota in the control plane:
//! routing facts only (purpose, recipient, status, attempts, error label),
//! never a subject, body or link. System reads the running release's
//! manifest, the control ledger, the backup job's status file
//! (`KHANECT_BACKUP_STATUS_FILE`) and the reviewed list of expiring
//! credentials below. Nothing here reads a shop's schema.

use std::path::{Path, PathBuf};

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::AppState;
use crate::auth::console::audit::Entry;
use crate::auth::console::mail;
use crate::auth::console::session::ConsoleSession;
use crate::auth::console::shop_actions::{Begun, begin, mail_off};
use crate::auth::lifecycle::{LIFECYCLE_QUOTA_SERVICE, lifecycle_quota};
use crate::db::require_pool;
use crate::email::EmailMode;
use crate::email::staff_notifications::{DAILY_BUDGET, SHOP_SHARE};
use crate::error::AppError;

/// Where the backup job writes its status file.
pub const BACKUP_STATUS_ENV: &str = "KHANECT_BACKUP_STATUS_FILE";
/// A backup older than this is late; the job runs once a day.
const BACKUP_LATE_HOURS: i64 = 36;
const BACKUP_FILE_MAX_BYTES: u64 = 16 * 1024;
const MANIFEST_MAX_BYTES: u64 = 4 * 1024 * 1024;
/// The window the delivery counts cover.
const EMAIL_DAYS: i32 = 7;
/// The most failed messages and shops the Email page lists.
const EMAIL_ROWS: i64 = 50;
/// A credential this close to its end shows on the Overview.
pub const CREDENTIAL_NOTICE_DAYS: i64 = 60;
const CREDENTIAL_URGENT_DAYS: i64 = 7;

/// Credentials that stop working on a known day, reviewed by hand. Add a
/// row when a new one is set up; change the date when one is replaced.
const EXPIRING_CREDENTIALS: &[(&str, (i32, u32, u32))] = &[
    // The automatic deployer's read-only GitHub token (status OPS-2,
    // operations "Replace the token").
    ("deploy_token", (2027, 10, 12)),
];

macro_rules! open_or_replay {
    ($begun:expr) => {
        match $begun.await? {
            Begun::Replayed(earlier) => return Ok(earlier),
            Begun::Open(tx) => tx,
        }
    };
}

fn mail_mode(state: &AppState) -> &'static str {
    if state.lifecycle.resolve_console_mail().is_none() {
        return "off";
    }
    match state.lifecycle.email.mode {
        EmailMode::Resend => "resend",
        EmailMode::Local => "local",
        EmailMode::Disabled => "off",
    }
}

// ---------------------------------------------------------------------------
// Email

#[derive(Debug, Clone, Serialize)]
pub struct Budget {
    pub used: i64,
    pub limit: i64,
}

/// One kind of email over the last `EMAIL_DAYS` days.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct PurposeCounts {
    pub purpose: String,
    pub sent: i64,
    pub waiting: i64,
    pub failed: i64,
}

/// One shop's staff notices in the last 24 hours.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct ShopStaffUse {
    pub business_id: String,
    pub shop_name: String,
    pub used: i64,
}

/// An email that could not be sent. `business_id` is the shop it was about,
/// or the recipient's first shop, so the Console can open the person there
/// and send a fresh link.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct FailedEmail {
    pub id: String,
    pub purpose: String,
    pub recipient: String,
    pub status: String,
    pub attempts: i32,
    pub last_error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub business_id: Option<String>,
    pub shop_name: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EmailView {
    /// `resend`, `local` or `off`.
    pub mail: &'static str,
    /// Every email sent in the last 24 hours, of the shared daily quota.
    pub quota: Budget,
    /// Staff notices queued in the last 24 hours, of their own budget.
    pub staff: Budget,
    pub shop_share: i64,
    pub pending: i64,
    pub oldest_pending_at: Option<DateTime<Utc>>,
    pub by_purpose: Vec<PurposeCounts>,
    pub staff_shops: Vec<ShopStaffUse>,
    pub failed: Vec<FailedEmail>,
}

pub async fn email(state: &AppState) -> Result<EmailView, AppError> {
    let control = require_pool(&state.control)?;
    let (quota_used, staff_used, pending, oldest_pending_at): (
        i64,
        i64,
        i64,
        Option<DateTime<Utc>>,
    ) = sqlx::query_as(
        "SELECT
           (SELECT count(*) FROM kawave_control.email_send_events
             WHERE service = $1 AND sent_at > clock_timestamp() - interval '24 hours'),
           (SELECT count(*) FROM kawave_control.email_outbox
             WHERE purpose LIKE 'staff\\_%' AND created_at > now() - interval '24 hours'),
           (SELECT count(*) FROM kawave_control.email_outbox
             WHERE status IN ('pending', 'leased')),
           (SELECT min(created_at) FROM kawave_control.email_outbox
             WHERE status IN ('pending', 'leased'))",
    )
    .bind(LIFECYCLE_QUOTA_SERVICE)
    .fetch_one(control)
    .await?;
    let by_purpose: Vec<PurposeCounts> = sqlx::query_as(
        "SELECT purpose,
                count(*) FILTER (WHERE status = 'sent') AS sent,
                count(*) FILTER (WHERE status IN ('pending', 'leased')) AS waiting,
                count(*) FILTER (WHERE status IN ('dead', 'expired')) AS failed
         FROM kawave_control.email_outbox
         WHERE created_at > clock_timestamp() - make_interval(days => $1)
         GROUP BY purpose ORDER BY count(*) DESC, purpose",
    )
    .bind(EMAIL_DAYS)
    .fetch_all(control)
    .await?;
    let staff_shops: Vec<ShopStaffUse> = sqlx::query_as(
        "SELECT e.business_id, COALESCE(b.display_name, e.business_id) AS shop_name,
                count(*) AS used
         FROM kawave_control.email_outbox e
         LEFT JOIN kawave_control.businesses b ON b.business_id = e.business_id
         WHERE e.business_id IS NOT NULL AND e.purpose LIKE 'staff\\_%'
           AND e.created_at > now() - interval '24 hours'
         GROUP BY e.business_id, b.display_name
         ORDER BY used DESC, shop_name LIMIT $1",
    )
    .bind(EMAIL_ROWS)
    .fetch_all(control)
    .await?;
    let failed: Vec<FailedEmail> = sqlx::query_as(
        "SELECT e.id, e.purpose, e.recipient, e.status, e.attempts, e.last_error, e.created_at,
                shop.business_id, shop.display_name AS shop_name
         FROM kawave_control.email_outbox e
         LEFT JOIN LATERAL (
             SELECT b.business_id, b.display_name FROM kawave_control.businesses b
             WHERE b.business_id = e.business_id
                OR (e.business_id IS NULL AND b.business_id = (
                     SELECT m.business_id FROM kawave_control.memberships m
                     JOIN kawave_control.identities i ON i.identity_id = m.identity_id
                     WHERE i.email_normalized = lower(e.recipient)
                     ORDER BY m.status = 'active' DESC, m.created_at LIMIT 1))
             LIMIT 1) shop ON TRUE
         WHERE e.status IN ('dead', 'expired')
           AND e.created_at > clock_timestamp() - make_interval(days => $1)
         ORDER BY e.created_at DESC, e.id LIMIT $2",
    )
    .bind(EMAIL_DAYS)
    .bind(EMAIL_ROWS)
    .fetch_all(control)
    .await?;
    Ok(EmailView {
        mail: mail_mode(state),
        quota: Budget {
            used: quota_used,
            limit: i64::from(lifecycle_quota().max_per_24h),
        },
        staff: Budget {
            used: staff_used,
            limit: DAILY_BUDGET,
        },
        shop_share: SHOP_SHARE,
        pending,
        oldest_pending_at,
        by_purpose,
        staff_shops,
        failed,
    })
}

/// Send a test email to the operator's own address. No reason or code: it
/// changes nothing, but it is recorded and uses one of the day's sends.
pub async fn send_test(
    state: &AppState,
    session: &ConsoleSession,
    idempotency_key: &str,
) -> Result<Value, AppError> {
    let Some(mail_ctx) = state.lifecycle.resolve_console_mail() else {
        return Err(mail_off());
    };
    let operator_id = session.operator.operator_id.clone();
    let mut tx = open_or_replay!(begin(
        state,
        session,
        &operator_id,
        idempotency_key,
        "email.test",
        false
    ));
    let recipient = session.operator.email.clone();
    mail::queue_test_tx(&mut tx, &mail_ctx, &recipient).await?;
    let response = json!({ "sent_to": recipient });
    Entry::by(session, "email.test")
        .target("operator", &operator_id)
        .response(response.clone())
        .idempotency_key(idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

// ---------------------------------------------------------------------------
// System

/// The release the API runs from: its folder name and source commit, read
/// from the release's `manifest.json`. `None` outside a packaged release.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Release {
    pub name: Option<String>,
    pub commit: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DataVersions {
    /// The newest control migration applied, and the newest this build has.
    pub control_applied: i64,
    pub control_latest: i64,
    /// The newest shop migration this build has. Shops are upgraded by the
    /// release process, which checks every shop's ledger.
    pub shop_latest: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Jobs {
    pub email_pending: i64,
    pub email_oldest_pending_at: Option<DateTime<Utc>>,
    /// The last day the Overview's daily totals were counted.
    pub totals_last_day: Option<NaiveDate>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Services {
    pub mail: &'static str,
    pub google_sign_in: bool,
    pub registration_open: bool,
    pub approver_email: bool,
    pub document_renderer: bool,
}

/// What the backup job last reported.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BackupStatus {
    /// `not_set`, `missing`, `unreadable`, `failed`, `late` or `ok`.
    pub state: &'static str,
    pub finished_at: Option<DateTime<Utc>>,
    pub size_bytes: Option<i64>,
}

impl BackupStatus {
    fn only(state: &'static str) -> Self {
        Self {
            state,
            finished_at: None,
            size_bytes: None,
        }
    }
}

/// The file the backup job writes after each run.
#[derive(Debug, Deserialize)]
struct BackupFile {
    finished_at: DateTime<Utc>,
    ok: bool,
    #[serde(default)]
    size_bytes: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ExpiringCredential {
    pub key: &'static str,
    pub expires_on: NaiveDate,
    pub days_left: i64,
    /// `ok`, `soon` (within 60 days), `urgent` (within 7) or `expired`.
    pub level: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct SystemView {
    pub release: Release,
    pub data: DataVersions,
    pub database_bytes: i64,
    pub jobs: Jobs,
    pub services: Services,
    pub backup: BackupStatus,
    pub credentials: Vec<ExpiringCredential>,
}

/// What the Overview shows from the System page.
#[derive(Debug, Clone, Serialize)]
pub struct SystemAttention {
    pub backup: &'static str,
    /// Credentials that end within `CREDENTIAL_NOTICE_DAYS` or already ended.
    pub credentials_due: i64,
}

pub fn expiring_credentials(today: NaiveDate) -> Vec<ExpiringCredential> {
    EXPIRING_CREDENTIALS
        .iter()
        .filter_map(|(key, (year, month, day))| {
            let expires_on = NaiveDate::from_ymd_opt(*year, *month, *day)?;
            let days_left = (expires_on - today).num_days();
            let level = if days_left <= 0 {
                "expired"
            } else if days_left <= CREDENTIAL_URGENT_DAYS {
                "urgent"
            } else if days_left <= CREDENTIAL_NOTICE_DAYS {
                "soon"
            } else {
                "ok"
            };
            Some(ExpiringCredential {
                key,
                expires_on,
                days_left,
                level,
            })
        })
        .collect()
}

fn parse_backup(bytes: &[u8], now: DateTime<Utc>) -> BackupStatus {
    let Ok(file) = serde_json::from_slice::<BackupFile>(bytes) else {
        return BackupStatus::only("unreadable");
    };
    let state = if !file.ok {
        "failed"
    } else if now - file.finished_at > chrono::Duration::hours(BACKUP_LATE_HOURS) {
        "late"
    } else {
        "ok"
    };
    BackupStatus {
        state,
        finished_at: Some(file.finished_at),
        size_bytes: file.size_bytes,
    }
}

async fn read_small(path: &Path, max: u64) -> std::io::Result<Option<Vec<u8>>> {
    let metadata = tokio::fs::metadata(path).await?;
    if !metadata.is_file() || metadata.len() > max {
        return Ok(None);
    }
    Ok(Some(tokio::fs::read(path).await?))
}

pub async fn backup_status(now: DateTime<Utc>) -> BackupStatus {
    let Some(path) = std::env::var_os(BACKUP_STATUS_ENV).filter(|value| !value.is_empty()) else {
        return BackupStatus::only("not_set");
    };
    match read_small(Path::new(&path), BACKUP_FILE_MAX_BYTES).await {
        Ok(Some(bytes)) => parse_backup(&bytes, now),
        Ok(None) => BackupStatus::only("unreadable"),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => BackupStatus::only("missing"),
        Err(_) => BackupStatus::only("unreadable"),
    }
}

/// A packaged release keeps the binaries in `<release>/bin` next to
/// `manifest.json`.
fn release_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let bin = exe.parent()?;
    (bin.file_name()? == "bin").then(|| bin.parent().map(Path::to_path_buf))?
}

fn release_commit(bytes: &[u8]) -> Option<String> {
    let manifest: Value = serde_json::from_slice(bytes).ok()?;
    let commit = manifest.get("source_commit")?.as_str()?;
    (commit.len() == 40 && commit.chars().all(|ch| ch.is_ascii_hexdigit()))
        .then(|| commit.to_string())
}

async fn release() -> Release {
    let Some(dir) = release_dir() else {
        return Release::default();
    };
    let Ok(Some(bytes)) = read_small(&dir.join("manifest.json"), MANIFEST_MAX_BYTES).await else {
        return Release::default();
    };
    let Some(commit) = release_commit(&bytes) else {
        return Release::default();
    };
    Release {
        name: dir
            .file_name()
            .and_then(|name| name.to_str())
            .map(str::to_string),
        commit: Some(commit),
    }
}

fn control_latest() -> i64 {
    sqlx::migrate!("./control_migrations")
        .iter()
        .filter(|migration| !migration.migration_type.is_down_migration())
        .map(|migration| migration.version)
        .max()
        .unwrap_or(0)
}

fn renderer_configured() -> bool {
    std::env::var("KHANECT_DOCUMENT_RENDERER_EXECUTABLE")
        .is_ok_and(|value| !value.trim().is_empty())
}

async fn jobs(control: &PgPool) -> Result<(Jobs, i64, i64), AppError> {
    let (pending, oldest, totals_last_day, control_applied, database_bytes): (
        i64,
        Option<DateTime<Utc>>,
        Option<NaiveDate>,
        Option<i64>,
        i64,
    ) = sqlx::query_as(
        "SELECT
           (SELECT count(*) FROM kawave_control.email_outbox
             WHERE status IN ('pending', 'leased')),
           (SELECT min(created_at) FROM kawave_control.email_outbox
             WHERE status IN ('pending', 'leased')),
           (SELECT max(day) FROM kawave_control.console_daily_totals),
           (SELECT max(version) FROM kawave_control.control_schema_migrations WHERE success),
           pg_database_size(current_database())",
    )
    .fetch_one(control)
    .await?;
    Ok((
        Jobs {
            email_pending: pending,
            email_oldest_pending_at: oldest,
            totals_last_day,
        },
        control_applied.unwrap_or(0),
        database_bytes,
    ))
}

pub async fn system(state: &AppState) -> Result<SystemView, AppError> {
    let control = require_pool(&state.control)?;
    let (jobs, control_applied, database_bytes) = jobs(control).await?;
    let now = Utc::now();
    Ok(SystemView {
        release: release().await,
        data: DataVersions {
            control_applied,
            control_latest: control_latest(),
            shop_latest: crate::local_business_upgrade::compiled_latest_version(),
        },
        database_bytes,
        jobs,
        services: Services {
            mail: mail_mode(state),
            google_sign_in: state.lifecycle.google.is_some(),
            registration_open: state.lifecycle.registration_enabled,
            approver_email: state.lifecycle.access_approver.is_some(),
            document_renderer: renderer_configured(),
        },
        backup: backup_status(now).await,
        credentials: expiring_credentials(now.date_naive()),
    })
}

pub async fn attention(now: DateTime<Utc>) -> SystemAttention {
    SystemAttention {
        backup: backup_status(now).await.state,
        credentials_due: expiring_credentials(now.date_naive())
            .iter()
            .filter(|credential| credential.level != "ok")
            .count() as i64,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn credentials_warn_from_sixty_days() {
        let on = |y, m, d| NaiveDate::from_ymd_opt(y, m, d).unwrap();
        let level = |today| expiring_credentials(today)[0].level;
        assert_eq!(level(on(2027, 8, 1)), "ok");
        assert_eq!(level(on(2027, 8, 13)), "soon");
        assert_eq!(level(on(2027, 10, 5)), "urgent");
        assert_eq!(level(on(2027, 10, 12)), "expired");
        assert_eq!(expiring_credentials(on(2027, 10, 2))[0].days_left, 10);
    }

    #[test]
    fn backup_file_reads_ok_failed_late_and_unreadable() {
        let now = Utc.with_ymd_and_hms(2026, 10, 24, 12, 0, 0).unwrap();
        let ok = parse_backup(
            br#"{"finished_at":"2026-10-24T04:10:00Z","ok":true,"size_bytes":2048}"#,
            now,
        );
        assert_eq!(ok.state, "ok");
        assert_eq!(ok.size_bytes, Some(2048));
        assert_eq!(
            parse_backup(br#"{"finished_at":"2026-10-24T04:10:00Z","ok":false}"#, now).state,
            "failed"
        );
        assert_eq!(
            parse_backup(br#"{"finished_at":"2026-10-22T04:10:00Z","ok":true}"#, now).state,
            "late"
        );
        assert_eq!(parse_backup(b"not json", now).state, "unreadable");
    }

    #[test]
    fn release_commit_must_be_a_full_hash() {
        let sha = "0c20f18aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        assert_eq!(
            release_commit(format!(r#"{{"source_commit":"{sha}","files":{{}}}}"#).as_bytes()),
            Some(sha.to_string())
        );
        assert_eq!(release_commit(br#"{"source_commit":"main"}"#), None);
        assert_eq!(release_commit(b"[]"), None);
    }

    #[test]
    fn this_build_knows_its_control_migrations() {
        assert!(control_latest() >= 18);
    }
}

//! Explicit operator-only upgrades of an existing ready managed business.
//! No dotenv discovery, control/public migrations, schema creation or seeding.
use std::io::Read;
use std::net::IpAddr;
use std::path::Path;
use std::time::Duration;

use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::postgres::PgConnectOptions;
use sqlx::{Connection, PgConnection};

static BUSINESS_MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

#[derive(Debug, thiserror::Error)]
pub enum UpgradeError {
    #[error("explicit local migration target is missing, protected or inconsistent")]
    TargetRejected,
    #[error("ready business registry binding is missing or invalid")]
    RegistryRejected,
    #[error("migration ledger is missing, dirty, incompatible or has changed checksums")]
    LedgerRejected,
    #[error("private backup file, dump header or SHA-256 verification failed")]
    BackupRejected,
    #[error("apply requires an explicit app-paused acknowledgement")]
    PauseRequired,
    #[error("local migration database operation failed or timed out")]
    DatabaseUnavailable,
    #[error("business migration failed; inspect the ledger before any retry")]
    MigrationFailed,
}

/// Connection options intentionally have no Debug implementation or URL getter.
pub struct LocalTarget {
    options: PgConnectOptions,
    database: String,
    latest_version: i64,
}
impl LocalTarget {
    pub fn new(
        url: &str,
        expected_database: &str,
        expected_port: u16,
        expected_latest_version: i64,
    ) -> Result<Self, UpgradeError> {
        let parsed = url::Url::parse(url).map_err(|_| UpgradeError::TargetRejected)?;
        let host = parsed.host_str().ok_or(UpgradeError::TargetRejected)?;
        let literal_host = host.trim_matches(['[', ']']);
        let address: IpAddr = literal_host
            .parse()
            .map_err(|_| UpgradeError::TargetRejected)?;
        if !matches!(parsed.scheme(), "postgres" | "postgresql")
            || !address.is_loopback()
            || parsed.port() != Some(expected_port)
            || matches!(expected_port, 5433 | 55200 | 55201 | 55220 | 55432)
            || expected_database.is_empty()
            || expected_latest_version != compiled_latest_version()
        {
            return Err(UpgradeError::TargetRejected);
        }
        let options: PgConnectOptions = url.parse().map_err(|_| UpgradeError::TargetRejected)?;
        if options.get_socket().is_some()
            || options.get_options().is_some()
            || options.get_host().trim_matches(['[', ']']) != literal_host
            || options.get_port() != expected_port
            || options.get_database() != Some(expected_database)
        {
            return Err(UpgradeError::TargetRejected);
        }
        Ok(Self {
            options,
            database: expected_database.to_owned(),
            latest_version: expected_latest_version,
        })
    }
}
pub fn compiled_latest_version() -> i64 {
    BUSINESS_MIGRATOR
        .iter()
        .filter(|migration| !migration.migration_type.is_down_migration())
        .map(|migration| migration.version)
        .max()
        .unwrap_or(0)
}

/// Private immutable proof; contents/path never enter CLI output. Header/hash
/// verification does not replace the operator's pg_restore/restore checks.
pub struct VerifiedBackup {
    sha256: String,
}
impl VerifiedBackup {
    pub fn from_file(path: &Path, expected_sha256: &str) -> Result<Self, UpgradeError> {
        if expected_sha256.len() != 64
            || !expected_sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
        {
            return Err(UpgradeError::BackupRejected);
        }
        let metadata = std::fs::symlink_metadata(path).map_err(|_| UpgradeError::BackupRejected)?;
        if !metadata.is_file() || metadata.is_symlink() || metadata.len() <= 5 {
            return Err(UpgradeError::BackupRejected);
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if metadata.permissions().mode() & 0o077 != 0 {
                return Err(UpgradeError::BackupRejected);
            }
        }
        let mut file = std::fs::File::open(path).map_err(|_| UpgradeError::BackupRejected)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::{MetadataExt, PermissionsExt};
            let opened = file.metadata().map_err(|_| UpgradeError::BackupRejected)?;
            if !opened.is_file()
                || opened.dev() != metadata.dev()
                || opened.ino() != metadata.ino()
                || opened.permissions().mode() & 0o077 != 0
            {
                return Err(UpgradeError::BackupRejected);
            }
        }
        let mut header = [0; 5];
        file.read_exact(&mut header)
            .map_err(|_| UpgradeError::BackupRejected)?;
        if &header != b"PGDMP" {
            return Err(UpgradeError::BackupRejected);
        }
        let mut hasher = Sha256::new();
        hasher.update(header);
        let mut buffer = [0; 65_536];
        loop {
            let count = file
                .read(&mut buffer)
                .map_err(|_| UpgradeError::BackupRejected)?;
            if count == 0 {
                break;
            }
            hasher.update(&buffer[..count]);
        }
        let sha256 = hex::encode(hasher.finalize());
        if sha256 != expected_sha256.to_ascii_lowercase() {
            return Err(UpgradeError::BackupRejected);
        }
        Ok(Self { sha256 })
    }
}
pub enum UpgradeMode {
    DryRun,
    Apply {
        backup: VerifiedBackup,
        app_paused: bool,
    },
}
#[derive(Debug, Serialize)]
pub struct UpgradeReport {
    pub business_id: String,
    pub schema: String,
    pub compiled_latest_version: i64,
    pub applied: bool,
    pub versions_before: Vec<i64>,
    pub pending_versions: Vec<i64>,
    pub versions_after: Vec<i64>,
    pub legacy_public_versions: Vec<i64>,
    pub legacy_public_pending_versions: Vec<i64>,
    pub control_versions: Vec<i64>,
    pub backup_sha256: Option<String>,
}
#[derive(sqlx::FromRow, Debug, PartialEq, Eq)]
struct LedgerRow {
    version: i64,
    success: bool,
    checksum: Vec<u8>,
}
fn pending_versions(rows: &[LedgerRow]) -> Result<Vec<i64>, UpgradeError> {
    let known: Vec<_> = BUSINESS_MIGRATOR
        .iter()
        .filter(|migration| !migration.migration_type.is_down_migration())
        .collect();
    if rows.is_empty() || rows.len() > known.len() {
        return Err(UpgradeError::LedgerRejected);
    }
    for (row, migration) in rows.iter().zip(&known) {
        if !row.success
            || row.version != migration.version
            || row.checksum.as_slice() != migration.checksum.as_ref()
        {
            return Err(UpgradeError::LedgerRejected);
        }
    }
    if known[rows.len()..].iter().any(|migration| migration.no_tx) {
        return Err(UpgradeError::LedgerRejected);
    }
    Ok(known[rows.len()..]
        .iter()
        .map(|migration| migration.version)
        .collect())
}
async fn ledger(connection: &mut PgConnection) -> Result<Vec<LedgerRow>, UpgradeError> {
    sqlx::query_as("SELECT version,success,checksum FROM _sqlx_migrations ORDER BY version")
        .fetch_all(connection)
        .await
        .map_err(|_| UpgradeError::LedgerRejected)
}

pub async fn run(
    target: &LocalTarget,
    business_id: &str,
    mode: UpgradeMode,
) -> Result<UpgradeReport, UpgradeError> {
    if let UpgradeMode::Apply {
        app_paused: false, ..
    } = &mode
    {
        return Err(UpgradeError::PauseRequired);
    }
    let id = uuid::Uuid::parse_str(business_id).map_err(|_| UpgradeError::RegistryRejected)?;
    if id.to_string() != business_id {
        return Err(UpgradeError::RegistryRejected);
    }
    // Timeout/cancellation drops dedicated connections, releasing both session
    // advisory locks and rolling back the control registry read/lock transaction.
    tokio::time::timeout(
        Duration::from_secs(120),
        run_inner(target, business_id, mode),
    )
    .await
    .map_err(|_| UpgradeError::DatabaseUnavailable)?
}
async fn run_inner(
    target: &LocalTarget,
    business_id: &str,
    mode: UpgradeMode,
) -> Result<UpgradeReport, UpgradeError> {
    let control_options = target.options.clone().options([
        ("search_path", crate::db::CONTROL_SCHEMA),
        ("lock_timeout", "5000"),
        ("statement_timeout", "60000"),
    ]);
    let mut control = PgConnection::connect_with(&control_options)
        .await
        .map_err(|_| UpgradeError::DatabaseUnavailable)?;
    let actual_database: String = sqlx::query_scalar("SELECT current_database()")
        .fetch_one(&mut control)
        .await
        .map_err(|_| UpgradeError::DatabaseUnavailable)?;
    if actual_database != target.database {
        return Err(UpgradeError::TargetRejected);
    }
    let schema: Option<String> = sqlx::query_scalar(
        "SELECT schema_name FROM kawave_control.businesses WHERE business_id=$1 AND status='ready'",
    )
    .bind(business_id)
    .fetch_optional(&mut control)
    .await
    .map_err(|_| UpgradeError::RegistryRejected)?;
    let schema = schema.ok_or(UpgradeError::RegistryRejected)?;
    let expected_schema = crate::tenancy::schema_for_business_id(business_id)
        .map_err(|_| UpgradeError::RegistryRejected)?;
    if schema != expected_schema {
        return Err(UpgradeError::RegistryRejected);
    }
    crate::tenancy::validate_tenant_schema(&schema).map_err(|_| UpgradeError::RegistryRejected)?;
    let options = target.options.clone().options([
        ("search_path", schema.as_str()),
        ("lock_timeout", "5000"),
        ("statement_timeout", "60000"),
    ]);
    let mut business = PgConnection::connect_with(&options)
        .await
        .map_err(|_| UpgradeError::DatabaseUnavailable)?;
    crate::tenancy::acquire_provision_lock(&mut business, business_id, Duration::from_secs(5))
        .await
        .map_err(|_| UpgradeError::DatabaseUnavailable)?;
    // Same physical provision lock first, then fresh directory row protection.
    // A completed suspension/schema change cannot race the migration command.
    let mut registry = control
        .begin()
        .await
        .map_err(|_| UpgradeError::DatabaseUnavailable)?;
    let live_binding: Option<(String, String)> = sqlx::query_as(
        "SELECT schema_name,status FROM kawave_control.businesses WHERE business_id=$1 FOR SHARE",
    )
    .bind(business_id)
    .fetch_optional(&mut *registry)
    .await
    .map_err(|_| UpgradeError::RegistryRejected)?;
    if live_binding
        .as_ref()
        .is_none_or(|(live_schema, status)| live_schema != &schema || status != "ready")
    {
        return Err(UpgradeError::RegistryRejected);
    }
    let current_schema: Option<String> = sqlx::query_scalar("SELECT current_schema()")
        .fetch_one(&mut business)
        .await
        .map_err(|_| UpgradeError::RegistryRejected)?;
    if current_schema.as_deref() != Some(schema.as_str()) {
        return Err(UpgradeError::RegistryRejected);
    }
    let before = ledger(&mut business).await?;
    let pending = pending_versions(&before)?;
    let legacy_before: Vec<LedgerRow> = sqlx::query_as(
        "SELECT version,success,checksum FROM public._sqlx_migrations ORDER BY version",
    )
    .fetch_all(&mut *registry)
    .await
    .map_err(|_| UpgradeError::LedgerRejected)?;
    let legacy_public_pending_versions = pending_versions(&legacy_before)?;
    let control_before: Vec<LedgerRow> = sqlx::query_as(
        "SELECT version,success,checksum FROM kawave_control.control_schema_migrations ORDER BY version",
    )
    .fetch_all(&mut *registry)
    .await
    .map_err(|_| UpgradeError::LedgerRejected)?;
    if control_before.is_empty() || control_before.iter().any(|row| !row.success) {
        return Err(UpgradeError::LedgerRejected);
    }
    let applied = matches!(&mode, UpgradeMode::Apply { .. });
    if applied {
        // Existing SQLx business migrator keeps database advisory locking,
        // checksum/version validation and per-migration DDL transactions.
        crate::db::migrate_business_on(&mut business)
            .await
            .map_err(|_| UpgradeError::MigrationFailed)?;
    }
    let after = ledger(&mut business).await?;
    let remaining = pending_versions(&after)?;
    if (applied && !remaining.is_empty()) || (!applied && after != before) {
        return Err(UpgradeError::LedgerRejected);
    }
    let legacy_after: Vec<LedgerRow> = sqlx::query_as(
        "SELECT version,success,checksum FROM public._sqlx_migrations ORDER BY version",
    )
    .fetch_all(&mut *registry)
    .await
    .map_err(|_| UpgradeError::LedgerRejected)?;
    let control_after: Vec<LedgerRow> = sqlx::query_as(
        "SELECT version,success,checksum FROM kawave_control.control_schema_migrations ORDER BY version",
    )
    .fetch_all(&mut *registry)
    .await
    .map_err(|_| UpgradeError::LedgerRejected)?;
    if legacy_before != legacy_after || control_before != control_after {
        return Err(UpgradeError::LedgerRejected);
    }
    let report = UpgradeReport {
        business_id: business_id.to_owned(),
        schema,
        compiled_latest_version: target.latest_version,
        applied,
        versions_before: before.iter().map(|row| row.version).collect(),
        pending_versions: pending,
        versions_after: after.iter().map(|row| row.version).collect(),
        legacy_public_versions: legacy_after.iter().map(|row| row.version).collect(),
        legacy_public_pending_versions,
        control_versions: control_after.iter().map(|row| row.version).collect(),
        backup_sha256: match mode {
            UpgradeMode::DryRun => None,
            UpgradeMode::Apply { backup, .. } => Some(backup.sha256),
        },
    };
    registry
        .rollback()
        .await
        .map_err(|_| UpgradeError::DatabaseUnavailable)?;
    // Explicitly close both dedicated connections; no session lock enters pools.
    business
        .close()
        .await
        .map_err(|_| UpgradeError::DatabaseUnavailable)?;
    control
        .close()
        .await
        .map_err(|_| UpgradeError::DatabaseUnavailable)?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_target_rejects_remote_default_protected_and_schema_overrides() {
        let latest = compiled_latest_version();
        let valid = "postgres://fixture:dummy@127.0.0.1:55999/owned_fixture";
        assert!(LocalTarget::new(valid, "owned_fixture", 55999, latest).is_ok());
        for (url, database, port, version) in [
            (
                "postgres://fixture:dummy@198.51.100.2:55999/owned_fixture",
                "owned_fixture",
                55999,
                latest,
            ),
            (
                "postgres://fixture:dummy@localhost:55999/owned_fixture",
                "owned_fixture",
                55999,
                latest,
            ),
            (
                "postgres://fixture:dummy@127.0.0.1/owned_fixture",
                "owned_fixture",
                5432,
                latest,
            ),
            (
                "postgres://fixture:dummy@127.0.0.1:5433/owned_fixture",
                "owned_fixture",
                5433,
                latest,
            ),
            (
                "postgres://fixture:dummy@127.0.0.1:55200/owned_fixture",
                "owned_fixture",
                55200,
                latest,
            ),
            (
                "postgres://fixture:dummy@127.0.0.1:55999/owned_fixture?options=-csearch_path%3Dpublic",
                "owned_fixture",
                55999,
                latest,
            ),
            (valid, "another_database", 55999, latest),
            (valid, "owned_fixture", 55998, latest),
            (valid, "owned_fixture", 55999, latest + 1),
        ] {
            assert!(LocalTarget::new(url, database, port, version).is_err());
        }
    }
    fn applied_prefix(count: usize) -> Vec<LedgerRow> {
        BUSINESS_MIGRATOR
            .iter()
            .take(count)
            .map(|migration| LedgerRow {
                version: migration.version,
                success: true,
                checksum: migration.checksum.to_vec(),
            })
            .collect()
    }
    #[test]
    fn ledger_rejects_missing_dirty_gap_unknown_version_and_changed_checksum() {
        assert!(pending_versions(&[]).is_err());
        let valid = applied_prefix(2);
        assert!(pending_versions(&valid).is_ok());
        let mut dirty = applied_prefix(2);
        dirty[0].success = false;
        assert!(pending_versions(&dirty).is_err());
        let mut mismatch = applied_prefix(2);
        mismatch[1].checksum[0] ^= 1;
        assert!(pending_versions(&mismatch).is_err());
        let mut missing = applied_prefix(3);
        missing.remove(1);
        assert!(pending_versions(&missing).is_err());
        let mut unknown = applied_prefix(2);
        unknown[1].version = compiled_latest_version() + 1;
        assert!(pending_versions(&unknown).is_err());
    }
    fn backup_fixture() -> (std::path::PathBuf, String) {
        use std::io::Write;
        let path = std::env::temp_dir().join(format!(
            "kawave-upgrade-proof-{}.dump",
            uuid::Uuid::new_v4()
        ));
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let contents = b"PGDMP synthetic verifier fixture; never a real database backup";
        options.open(&path).unwrap().write_all(contents).unwrap();
        (path, hex::encode(Sha256::digest(contents)))
    }
    #[test]
    fn backup_verification_requires_private_custom_dump_and_matching_digest() {
        let (path, digest) = backup_fixture();
        assert!(VerifiedBackup::from_file(&path, &digest).is_ok());
        assert!(VerifiedBackup::from_file(&path, &"0".repeat(64)).is_err());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
            assert!(VerifiedBackup::from_file(&path, &digest).is_err());
        }
        std::fs::remove_file(path).unwrap();
    }
    #[tokio::test]
    async fn apply_without_pause_and_legacy_or_schema_targets_fail_before_connect() {
        let target = LocalTarget::new(
            "postgres://fixture:dummy@127.0.0.1:55999/owned_fixture",
            "owned_fixture",
            55999,
            compiled_latest_version(),
        )
        .unwrap();
        let mode = UpgradeMode::Apply {
            backup: VerifiedBackup {
                sha256: "fixture".into(),
            },
            app_paused: false,
        };
        assert!(matches!(
            run(&target, &uuid::Uuid::new_v4().to_string(), mode).await,
            Err(UpgradeError::PauseRequired)
        ));
        for invalid in [
            "public",
            "legacy-public",
            "biz_00000000000000000000000000000000",
            "../schema",
        ] {
            assert!(matches!(
                run(&target, invalid, UpgradeMode::DryRun).await,
                Err(UpgradeError::RegistryRejected)
            ));
        }
    }
    async fn ready_at_previous_version(
        control: &sqlx::PgPool,
        url: &str,
        business_id: &str,
        previous: i64,
    ) -> PgConnection {
        let schema = crate::tenancy::schema_for_business_id(business_id).unwrap();
        sqlx::query("INSERT INTO kawave_control.businesses(business_id,schema_name,display_name,status) VALUES($1,$2,'Existing fixture','ready')")
            .bind(business_id).bind(&schema).execute(control).await.unwrap();
        // Fixture-only creation of internally derived schemas. The CLI never
        // creates a schema or accepts caller-supplied schema SQL.
        sqlx::raw_sql(sqlx::AssertSqlSafe(format!("CREATE SCHEMA \"{schema}\"")))
            .execute(control)
            .await
            .unwrap();
        let base: PgConnectOptions = url.parse().unwrap();
        let mut connection = crate::tenancy::provision_connect(&base, &schema)
            .await
            .unwrap();
        BUSINESS_MIGRATOR
            .run_direct(Some(previous), &mut connection, false)
            .await
            .unwrap();
        sqlx::query("INSERT INTO parties(id,display_name,is_customer) VALUES('existing-party','Existing unchanged party',true)")
            .execute(&mut connection).await.unwrap();
        connection
    }
    async fn record_counts(connection: &mut PgConnection) -> (i64, i64, i64, i64, i64, i64) {
        sqlx::query_as("SELECT (SELECT count(*) FROM parties),(SELECT count(*) FROM users),(SELECT count(*) FROM documents),(SELECT count(*) FROM journals),(SELECT count(*) FROM stock_cost_events),(SELECT count(*) FROM accounts)")
            .fetch_one(connection).await.unwrap()
    }
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "coordinator slot; owned disposable DB; already-ready targeted business upgrade and unchanged other schemas"]
    async fn already_ready_tenant_upgrade_is_dry_then_targeted_and_preserves_other_schemas() {
        let _slot = crate::test_support::LIVE_DB.lock().await;
        let postgres = crate::test_support::OwnedTestPostgres::spawn();
        let control = postgres.migrated_pool().await;
        let versions: Vec<i64> = BUSINESS_MIGRATOR
            .iter()
            .map(|migration| migration.version)
            .collect();
        let latest = *versions.last().unwrap();
        let previous = versions[versions.len() - 2];
        let a = uuid::Uuid::new_v4().to_string();
        let b = uuid::Uuid::new_v4().to_string();
        let mut first = ready_at_previous_version(&control, &postgres.url, &a, previous).await;
        let mut second = ready_at_previous_version(&control, &postgres.url, &b, previous).await;
        let before_first = ledger(&mut first).await.unwrap();
        let before_second = ledger(&mut second).await.unwrap();
        let first_counts = record_counts(&mut first).await;
        let second_counts = record_counts(&mut second).await;
        let directory_before: Vec<serde_json::Value> = sqlx::query_scalar(
            "SELECT to_jsonb(b) FROM kawave_control.businesses b ORDER BY business_id",
        )
        .fetch_all(&control)
        .await
        .unwrap();
        let control_before: Vec<LedgerRow> = sqlx::query_as("SELECT version,success,checksum FROM kawave_control.control_schema_migrations ORDER BY version")
            .fetch_all(&control).await.unwrap();
        let public_before: Vec<LedgerRow> = sqlx::query_as(
            "SELECT version,success,checksum FROM public._sqlx_migrations ORDER BY version",
        )
        .fetch_all(&control)
        .await
        .unwrap();
        let parsed: PgConnectOptions = postgres.url.parse().unwrap();
        let target = LocalTarget::new(
            &postgres.url,
            parsed.get_database().unwrap(),
            parsed.get_port(),
            latest,
        )
        .unwrap();
        // The existing provision path intentionally returns Ready unchanged.
        let registry = crate::tenancy::TenantRegistry::new();
        assert_eq!(
            crate::tenancy::provision_business_with_id(
                &control,
                &parsed,
                &a,
                "Existing fixture",
                &registry
            )
            .await
            .unwrap(),
            crate::tenancy::ProvisionOutcome::Ready
        );
        assert_eq!(ledger(&mut first).await.unwrap(), before_first);
        let dry = run(&target, &a, UpgradeMode::DryRun).await.unwrap();
        assert!(!dry.applied);
        assert_eq!(dry.pending_versions, vec![latest]);
        assert_eq!(dry.versions_before, dry.versions_after);
        assert_eq!(ledger(&mut first).await.unwrap(), before_first);
        let (backup_path, digest) = backup_fixture();
        let backup = VerifiedBackup::from_file(&backup_path, &digest).unwrap();
        std::fs::remove_file(backup_path).unwrap();
        let applied = run(
            &target,
            &a,
            UpgradeMode::Apply {
                backup,
                app_paused: true,
            },
        )
        .await
        .unwrap();
        assert!(applied.applied);
        assert_eq!(applied.pending_versions, vec![latest]);
        assert_eq!(applied.versions_after, versions);
        assert!(
            run(&target, &a, UpgradeMode::DryRun)
                .await
                .unwrap()
                .pending_versions
                .is_empty()
        );
        assert_eq!(ledger(&mut second).await.unwrap(), before_second);
        assert_eq!(record_counts(&mut first).await, first_counts);
        assert_eq!(record_counts(&mut second).await, second_counts);
        let party_name: String =
            sqlx::query_scalar("SELECT display_name FROM parties WHERE id='existing-party'")
                .fetch_one(&mut first)
                .await
                .unwrap();
        assert_eq!(party_name, "Existing unchanged party");
        let directory_after: Vec<serde_json::Value> = sqlx::query_scalar(
            "SELECT to_jsonb(b) FROM kawave_control.businesses b ORDER BY business_id",
        )
        .fetch_all(&control)
        .await
        .unwrap();
        assert_eq!(directory_before, directory_after);
        let control_after: Vec<LedgerRow> = sqlx::query_as("SELECT version,success,checksum FROM kawave_control.control_schema_migrations ORDER BY version")
            .fetch_all(&control).await.unwrap();
        let public_after: Vec<LedgerRow> = sqlx::query_as(
            "SELECT version,success,checksum FROM public._sqlx_migrations ORDER BY version",
        )
        .fetch_all(&control)
        .await
        .unwrap();
        assert_eq!(control_before, control_after);
        assert_eq!(public_before, public_after);
        if latest == 71 {
            let column: i64 = sqlx::query_scalar("SELECT count(*) FROM information_schema.columns WHERE table_schema=$1 AND table_name='parties' AND column_name='entity_type'")
                .bind(&applied.schema).fetch_one(&control).await.unwrap();
            assert_eq!(column, 1);
            let column_other: i64 = sqlx::query_scalar("SELECT count(*) FROM information_schema.columns WHERE table_schema=$1 AND table_name='parties' AND column_name='entity_type'")
                .bind(crate::tenancy::schema_for_business_id(&b).unwrap()).fetch_one(&control).await.unwrap();
            assert_eq!(column_other, 0);
        }
        assert!(matches!(
            run(
                &target,
                &uuid::Uuid::new_v4().to_string(),
                UpgradeMode::DryRun
            )
            .await,
            Err(UpgradeError::RegistryRejected)
        ));
        let wrong_schema =
            crate::tenancy::schema_for_business_id(&uuid::Uuid::new_v4().to_string()).unwrap();
        sqlx::query("UPDATE kawave_control.businesses SET schema_name=$2 WHERE business_id=$1")
            .bind(&a)
            .bind(wrong_schema)
            .execute(&control)
            .await
            .unwrap();
        assert!(matches!(
            run(&target, &a, UpgradeMode::DryRun).await,
            Err(UpgradeError::RegistryRejected)
        ));
        sqlx::query("UPDATE kawave_control.businesses SET schema_name=$2 WHERE business_id=$1")
            .bind(&a)
            .bind(crate::tenancy::schema_for_business_id(&a).unwrap())
            .execute(&control)
            .await
            .unwrap();
        sqlx::query("UPDATE kawave_control.businesses SET status='suspended' WHERE business_id=$1")
            .bind(&a)
            .execute(&control)
            .await
            .unwrap();
        assert!(matches!(
            run(&target, &a, UpgradeMode::DryRun).await,
            Err(UpgradeError::RegistryRejected)
        ));
        first.close().await.unwrap();
        second.close().await.unwrap();
        control.close().await;
    }
}

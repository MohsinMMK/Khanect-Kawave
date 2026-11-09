use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use http_body_util::BodyExt;
use tower::ServiceExt;

use crate::db::{DatabaseState, connect_database, ensure_control_schema, migrate};
use crate::seed::seed;
use crate::{AppState, app};

pub static LIVE_DB: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Direct SQL reader fixtures must obey the same date admission as real writers.
/// Call only after creating an owner in an owned disposable database. This does
/// not disable guards or substitute a clock; the database chooses Qatar today.
pub async fn fixture_transaction(pool: &sqlx::PgPool) -> sqlx::Transaction<'_, sqlx::Postgres> {
    let mut transaction = pool.begin().await.expect("fixture transaction");
    let actor: String = sqlx::query_scalar(
        "SELECT id FROM users WHERE role='owner' AND is_active ORDER BY id LIMIT 1",
    )
    .fetch_one(&mut *transaction)
    .await
    .expect("economic fixture requires an existing active owner");
    crate::domain::transaction_date::admit_today(&mut transaction, &actor)
        .await
        .expect("economic fixture date admission");
    transaction
}

/// Gives the shop a whole-hour `Etc/GMT` zone in which business-local time is
/// near noon right now, so a test that reads business today once and asserts
/// date edges later cannot see the date turn at midnight. The zone is fixed
/// after the first posting, so call this before any. Owned test databases only.
pub async fn pin_business_clock_near_noon(pool: &sqlx::PgPool) {
    let updated = sqlx::query(
        "UPDATE shop_settings SET time_zone = (
            SELECT CASE WHEN hours = 0 THEN 'Etc/GMT'
                        WHEN hours > 0 THEN 'Etc/GMT-' || hours
                        ELSE 'Etc/GMT+' || -hours END
            FROM (SELECT (12 - extract(hour FROM now() AT TIME ZONE 'UTC')::int + 36) % 24 - 12
                         AS hours) utc_offset)
         WHERE id = 1",
    )
    .execute(pool)
    .await
    .expect("pin the business clock near noon");
    assert_eq!(updated.rows_affected(), 1, "shop settings row");
    let local_hour: i32 = sqlx::query_scalar(
        "SELECT extract(hour FROM now() AT TIME ZONE business_time_zone())::int",
    )
    .fetch_one(pool)
    .await
    .expect("business-local hour");
    assert!(
        (11..=13).contains(&local_hour),
        "business-local hour {local_hour} is near noon"
    );
}

pub const OWNED_TEST_POSTGRES_PREFIX: &str = "khanect-live-test-pg-";
pub const DEVELOPER_POSTGRES_CONTAINER: &str = "khanect-pos-foundation-postgres";
pub const TEST_ORIGIN: &str = "http://127.0.0.1:5173";

const DOCKER_RUN_TIMEOUT: Duration = Duration::from_secs(45);
const DOCKER_STOP_TIMEOUT: Duration = Duration::from_secs(15);
/// Per-attempt `docker rm` budget. Three attempts stay within the former 15s single-shot cap.
const DOCKER_RM_TIMEOUT: Duration = Duration::from_secs(5);
const CLEANUP_ATTEMPTS: u32 = 3;
const CLEANUP_RETRY_SLEEP: Duration = Duration::from_millis(50);
const HOST_PROTOCOL_TIMEOUT: Duration = Duration::from_millis(400);
const DOCKER_EXEC_TIMEOUT: Duration = Duration::from_secs(5);
const READINESS_DEADLINE: Duration = Duration::from_secs(25);
const READINESS_SLEEP: Duration = Duration::from_millis(200);
const POSTGRES_SSL_REQUEST_CODE: i32 = 80877103;
/// Tokio cancellation bound around `sqlx::migrate`. URL `connect_timeout` is not this.
const MIGRATE_ATTEMPT_TIMEOUT: Duration = Duration::from_secs(15);
const SEED_TIMEOUT: Duration = Duration::from_secs(10);
const POOL_CLOSE_TIMEOUT: Duration = Duration::from_secs(5);

const TRANSIENT_PROTOCOL_FINGERPRINTS: &[&str] = &[
    "SSLRequest",
    "error communicating with database",
    "Connection refused",
    "connection refused",
    "broken pipe",
    "connection reset",
    "Connection reset",
    "server closed the connection",
    "unexpected EOF",
    "could not connect",
    "error during TLS handshake",
    "tls handshake",
    "pool timed out",
    "PoolTimedOut",
    "timed out waiting",
];

pub fn is_owned_container_name(name: &str) -> bool {
    name.starts_with(OWNED_TEST_POSTGRES_PREFIX) && name != DEVELOPER_POSTGRES_CONTAINER
}

fn trace(message: impl AsRef<str>) {
    if std::env::var_os("KHANECT_LIVE_TEST_TRACE").is_none() {
        return;
    }
    let line = format!(
        "{} {}\n",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0),
        message.as_ref()
    );
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open("/tmp/khanect-live-test-trace.log")
    {
        let _ = file.write_all(line.as_bytes());
    }
}

struct TimedOutput {
    output: Output,
    timed_out: bool,
}

fn spawn_pipe_reader(
    which: &'static str,
    mut pipe: impl Read + Send + 'static,
) -> Result<std::thread::JoinHandle<Vec<u8>>, String> {
    #[cfg(test)]
    if matches!(
        READER_SPAWN_FAIL.with(|slot| *slot.borrow()),
        Some(fail) if fail == "any" || fail == which
    ) {
        return Err(format!("failed to spawn {which} reader: injected"));
    }
    std::thread::Builder::new()
        .name(format!("khanect-{which}-reader"))
        .spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
        .map_err(|error| format!("failed to spawn {which} reader: {error}"))
}

fn kill_reap_with_readers(
    mut child: std::process::Child,
    readers: impl IntoIterator<Item = std::thread::JoinHandle<Vec<u8>>>,
) {
    let _ = child.kill();
    let _ = child.wait();
    for handle in readers {
        let _ = handle.join();
    }
}

fn panic_payload_message(payload: &(dyn std::any::Any + Send)) -> String {
    payload
        .downcast_ref::<String>()
        .cloned()
        .or_else(|| {
            payload
                .downcast_ref::<&str>()
                .map(|value| (*value).to_string())
        })
        .unwrap_or_else(|| "unknown panic".into())
}

/// Best-effort diagnostic write. Unlike `eprintln!`, a failing writer cannot panic.
fn write_best_effort_line(writer: &mut impl Write, message: impl AsRef<str>) {
    let _ = writeln!(writer, "{}", message.as_ref());
}

fn best_effort_stderr(message: impl AsRef<str>) {
    write_best_effort_line(&mut std::io::stderr().lock(), message);
}

fn try_run_with_timeout(mut command: Command, timeout: Duration) -> Result<TimedOutput, String> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|error| format!("failed to spawn command: {error}"))?;
    let stdout_thread = match child
        .stdout
        .take()
        .ok_or_else(|| "failed to take piped stdout".to_string())
        .and_then(|pipe| spawn_pipe_reader("stdout", pipe))
    {
        Ok(handle) => handle,
        Err(error) => {
            kill_reap_with_readers(child, None);
            return Err(error);
        }
    };
    let stderr_thread = match child
        .stderr
        .take()
        .ok_or_else(|| "failed to take piped stderr".to_string())
        .and_then(|pipe| spawn_pipe_reader("stderr", pipe))
    {
        Ok(handle) => handle,
        Err(error) => {
            kill_reap_with_readers(child, Some(stdout_thread));
            return Err(error);
        }
    };
    let deadline = Instant::now() + timeout;
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() >= deadline => {
                timed_out = true;
                let _ = child.kill();
                break match child.wait() {
                    Ok(status) => status,
                    Err(error) => {
                        let _ = stdout_thread.join();
                        let _ = stderr_thread.join();
                        return Err(format!(
                            "failed to wait after killing timed-out command: {error}"
                        ));
                    }
                };
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(error) => {
                kill_reap_with_readers(child, [stdout_thread, stderr_thread]);
                return Err(format!("failed to wait for command: {error}"));
            }
        }
    };
    Ok(TimedOutput {
        output: Output {
            status,
            stdout: stdout_thread.join().unwrap_or_default(),
            stderr: stderr_thread.join().unwrap_or_default(),
        },
        timed_out,
    })
}

fn run_with_timeout(command: Command, timeout: Duration) -> TimedOutput {
    try_run_with_timeout(command, timeout).unwrap_or_else(|error| panic!("{error}"))
}

fn docker_command(args: &[&str]) -> Command {
    let mut command = Command::new("docker");
    command.args(args);
    command
}

fn remaining_until(deadline: Instant) -> Duration {
    deadline.saturating_duration_since(Instant::now())
}

fn clamp_to_remaining(remaining: Duration, cap: Duration) -> Duration {
    cap.min(remaining)
}

fn docker_owned_timed(name: &str, args: &[&str], timeout: Duration) -> TimedOutput {
    assert!(
        is_owned_container_name(name),
        "refusing docker {args:?} on non-owned name {name}"
    );
    run_with_timeout(docker_command(args), timeout)
}

fn docker_owned(name: &str, args: &[&str], timeout: Duration) -> Output {
    let timed = docker_owned_timed(name, args, timeout);
    if timed.timed_out {
        panic!(
            "docker {args:?} on {name} timed out after {}s",
            timeout.as_secs()
        );
    }
    timed.output
}

/// Read-only cleanup assertion for an exact container created by the calling test.
/// A Docker failure is not evidence that the container was removed.
pub fn assert_owned_container_removed(name: &str) {
    let filter = format!("name=^{name}$");
    let output = docker_owned(
        name,
        &["ps", "-a", "--filter", &filter, "--format", "{{.Names}}"],
        Duration::from_secs(10),
    );
    assert!(
        output.status.success(),
        "could not verify cleanup of {name}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(
        output.stdout.is_empty(),
        "owned container {name} survived its fixture scope: {}",
        String::from_utf8_lossy(&output.stdout)
    );
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct CleanupAttemptResult {
    timed_out: bool,
    success: bool,
    stdout: String,
    stderr: String,
}

impl CleanupAttemptResult {
    fn from_timed(timed: &TimedOutput) -> Self {
        Self {
            timed_out: timed.timed_out,
            success: timed.output.status.success(),
            stdout: String::from_utf8_lossy(&timed.output.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&timed.output.stderr).into_owned(),
        }
    }

    fn from_run(run: Result<TimedOutput, String>) -> Self {
        match run {
            Ok(timed) => Self::from_timed(&timed),
            Err(error) => Self {
                timed_out: false,
                success: false,
                stdout: String::new(),
                stderr: error,
            },
        }
    }
}

fn cleanup_attempt_succeeded(result: &CleanupAttemptResult) -> bool {
    !result.timed_out && result.success
}

fn cleanup_attempt_diagnostic(
    name: &str,
    attempt: u32,
    total: u32,
    timeout: Duration,
    result: &CleanupAttemptResult,
) -> String {
    if result.timed_out {
        format!(
            "docker rm -fv {name} attempt {attempt}/{total} timed out after {}s stdout={:?} stderr={:?}",
            timeout.as_secs(),
            result.stdout,
            result.stderr
        )
    } else {
        format!(
            "docker rm -fv {name} attempt {attempt}/{total} failed status=nonzero stdout={:?} stderr={:?}",
            result.stdout, result.stderr
        )
    }
}

struct CleanupReplay {
    succeeded: bool,
    attempts_used: u32,
    diagnostics: Vec<String>,
}

fn replay_cleanup_attempts(name: &str, attempts: &[CleanupAttemptResult]) -> CleanupReplay {
    let total = attempts.len() as u32;
    let mut diagnostics = Vec::new();
    for (index, result) in attempts.iter().enumerate() {
        let attempt = (index + 1) as u32;
        if cleanup_attempt_succeeded(result) {
            return CleanupReplay {
                succeeded: true,
                attempts_used: attempt,
                diagnostics,
            };
        }
        diagnostics.push(cleanup_attempt_diagnostic(
            name,
            attempt,
            total.max(CLEANUP_ATTEMPTS),
            DOCKER_RM_TIMEOUT,
            result,
        ));
    }
    CleanupReplay {
        succeeded: false,
        attempts_used: total,
        diagnostics,
    }
}

fn run_cleanup_if_armed(armed: bool, name: &str, cleanup: impl FnOnce(&str)) {
    if armed && is_owned_container_name(name) {
        cleanup(name);
    }
}

struct PendingOwnedContainer {
    name: String,
    armed: bool,
}

#[cfg(test)]
thread_local! {
    static CLEANUP_OVERRIDE: std::cell::RefCell<Option<fn(&str)>> =
        const { std::cell::RefCell::new(None) };
    static READER_SPAWN_FAIL: std::cell::RefCell<Option<&'static str>> =
        const { std::cell::RefCell::new(None) };
}

impl PendingOwnedContainer {
    fn new(name: String) -> Self {
        Self { name, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for PendingOwnedContainer {
    fn drop(&mut self) {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            #[cfg(test)]
            if let Some(cleanup) = CLEANUP_OVERRIDE.with(|slot| *slot.borrow()) {
                run_cleanup_if_armed(self.armed, &self.name, cleanup);
                return;
            }
            run_cleanup_if_armed(self.armed, &self.name, remove_owned_container);
        }));
        if let Err(payload) = result {
            best_effort_stderr(format!(
                "owned container cleanup panicked: {}",
                panic_payload_message(payload.as_ref())
            ));
        }
    }
}

fn remove_owned_container_with(
    name: &str,
    mut run_attempt: impl FnMut(&str) -> Result<TimedOutput, String>,
) {
    if !is_owned_container_name(name) {
        return;
    }
    for attempt in 1..=CLEANUP_ATTEMPTS {
        let result = CleanupAttemptResult::from_run(run_attempt(name));
        if cleanup_attempt_succeeded(&result) {
            return;
        }
        let diagnostic =
            cleanup_attempt_diagnostic(name, attempt, CLEANUP_ATTEMPTS, DOCKER_RM_TIMEOUT, &result);
        best_effort_stderr(&diagnostic);
        trace(&diagnostic);
        if attempt < CLEANUP_ATTEMPTS {
            std::thread::sleep(CLEANUP_RETRY_SLEEP);
        }
    }
}

fn remove_owned_container(name: &str) {
    remove_owned_container_with(name, |name| {
        try_run_with_timeout(docker_command(&["rm", "-f", "-v", name]), DOCKER_RM_TIMEOUT)
    });
}

fn parse_published_port(output: &str) -> u16 {
    let line = output
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("");
    let port = line
        .rsplit(':')
        .next()
        .and_then(|value| value.trim().parse::<u16>().ok())
        .unwrap_or_else(|| panic!("could not parse docker port output {output:?}"));
    assert!(
        port != 5432 && port != 5433,
        "refusing published test port {port} that collides with host/foundation postgres"
    );
    port
}

/// Ports owned by other runtimes. The local business upgrade also refuses the
/// 552xx/55432 ones, so a test database there fails `LocalTarget::new`.
const RESERVED_TEST_PORTS: [u16; 6] = [5432, 5433, 55200, 55201, 55220, 55432];

fn allocate_loopback_port() -> u16 {
    for _ in 0..32 {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
        let port = listener.local_addr().expect("local addr").port();
        drop(listener);
        if !RESERVED_TEST_PORTS.contains(&port) {
            return port;
        }
    }
    panic!("could not allocate a loopback test port outside {RESERVED_TEST_PORTS:?}");
}

/// Probe the host-mapped port with a Postgres SSLRequest.
/// `pg_isready` inside the container can succeed while docker-proxy still
/// returns 0x00 or black-holes the handshake — that hung the ignored suite.
pub fn postgres_host_protocol_ready(host: &str, port: u16, timeout: Duration) -> bool {
    let ip: IpAddr = match host.parse() {
        Ok(ip) => ip,
        Err(_) => IpAddr::V4(Ipv4Addr::LOCALHOST),
    };
    let addr = SocketAddr::new(ip, port);
    let mut stream = match TcpStream::connect_timeout(&addr, timeout) {
        Ok(stream) => stream,
        Err(_) => return false,
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let mut packet = Vec::with_capacity(8);
    packet.extend_from_slice(&8u32.to_be_bytes());
    packet.extend_from_slice(&(POSTGRES_SSL_REQUEST_CODE as u32).to_be_bytes());
    if stream.write_all(&packet).is_err() {
        return false;
    }
    let mut buf = [0u8; 1];
    match stream.read_exact(&mut buf) {
        Ok(()) => buf[0] == b'N' || buf[0] == b'S',
        Err(_) => false,
    }
}

fn host_port_from_url(url: &str) -> u16 {
    let after_at = url.split('@').nth(1).unwrap_or(url);
    let hostport = after_at.split('/').next().unwrap_or(after_at);
    let port = hostport
        .rsplit(':')
        .next()
        .and_then(|value| value.split('?').next())
        .and_then(|value| value.parse::<u16>().ok());
    port.expect("test database URL must include host port")
}

fn protocol_is_transient_transport(message: &str) -> bool {
    TRANSIENT_PROTOCOL_FINGERPRINTS
        .iter()
        .any(|fingerprint| message.contains(fingerprint))
}

fn transient_startup_error(error: &sqlx::Error) -> bool {
    match error {
        sqlx::Error::Protocol(message) => protocol_is_transient_transport(message),
        sqlx::Error::Io(_) | sqlx::Error::PoolTimedOut | sqlx::Error::Tls(_) => true,
        other => protocol_is_transient_transport(&other.to_string()),
    }
}

pub struct OwnedTestPostgres {
    pub name: String,
    pub url: String,
    /// This fixture's own database inside a lane's shared container, when the
    /// integration runner provides one; `None` for a container of its own.
    database: Option<String>,
}

/// Set by `scripts/ci-shards.py run-lanes`: the owned PostgreSQL container a
/// lane runs its tests against, one test at a time.
const SHARED_CONTAINER_ENV: &str = "KHANECT_TEST_POSTGRES_CONTAINER";
const SHARED_PORT_ENV: &str = "KHANECT_TEST_POSTGRES_PORT";
const SHARED_ADMIN_TIMEOUT: Duration = Duration::from_secs(30);
/// Template builds run the whole migration history once per test binary and lane.
const TEMPLATE_BUILD_TIMEOUT: Duration = Duration::from_secs(180);
const TEMPLATE_LOCK_KEY: i64 = 0x4b41_5741_5645_5450;

fn database_url(port: u16, database: &str) -> String {
    format!(
        "postgres://khanect:khanect@127.0.0.1:{port}/{database}?sslmode=disable&connect_timeout=3"
    )
}

fn shared_cluster() -> Option<(String, u16)> {
    let name = std::env::var(SHARED_CONTAINER_ENV).ok()?;
    let port = std::env::var(SHARED_PORT_ENV)
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or_else(|| panic!("{SHARED_CONTAINER_ENV} needs a numeric {SHARED_PORT_ENV}"));
    assert!(
        is_owned_container_name(&name),
        "refusing shared test PostgreSQL {name}: not an owned test container"
    );
    assert!(
        !RESERVED_TEST_PORTS.contains(&port) && port != 5173 && port != 8080,
        "refusing shared test PostgreSQL on reserved port {port}"
    );
    Some((name, port))
}

fn quoted_identifier(name: &str) -> String {
    assert!(
        !name.is_empty()
            && name
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_'),
        "test database names are generated lowercase identifiers: {name}"
    );
    format!("\"{name}\"")
}

fn wait_for_host_protocol(port: u16, name: &str) {
    let deadline = Instant::now() + READINESS_DEADLINE;
    while !remaining_until(deadline).is_zero() {
        if postgres_host_protocol_ready("127.0.0.1", port, HOST_PROTOCOL_TIMEOUT) {
            return;
        }
        std::thread::sleep(READINESS_SLEEP);
    }
    panic!("shared test PostgreSQL {name} never accepted host protocol on port {port}");
}

async fn admin_connection(port: u16) -> Result<sqlx::PgConnection, sqlx::Error> {
    use sqlx::Connection;
    sqlx::PgConnection::connect(&database_url(port, "postgres")).await
}

async fn admin_execute(admin: &mut sqlx::PgConnection, statement: String) -> Result<(), String> {
    sqlx::raw_sql(sqlx::AssertSqlSafe(statement.clone()))
        .execute(&mut *admin)
        .await
        .map(|_| ())
        .map_err(|error| format!("{statement}: {error}"))
}

/// Runs maintenance statements from synchronous fixture code (`spawn`, `Drop`)
/// on a thread of its own, so it works inside or outside a Tokio runtime.
fn admin_blocking(port: u16, statements: Vec<String>) -> Result<(), String> {
    std::thread::Builder::new()
        .name("khanect-test-admin".into())
        .spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|error| format!("test admin runtime: {error}"))?;
            runtime.block_on(async move {
                tokio::time::timeout(SHARED_ADMIN_TIMEOUT, async move {
                    use sqlx::Connection;
                    let mut admin = admin_connection(port)
                        .await
                        .map_err(|error| format!("test admin connection: {error}"))?;
                    for statement in statements {
                        admin_execute(&mut admin, statement).await?;
                    }
                    let _ = admin.close().await;
                    Ok(())
                })
                .await
                .map_err(|_| "test admin statements timed out".to_string())?
            })
        })
        .map_err(|error| format!("test admin thread: {error}"))?
        .join()
        .map_err(|_| "test admin thread panicked".to_string())?
}

/// One migrated template per compiled test binary: its migrations and seed are
/// embedded, so a rebuilt binary gets a fresh template.
fn template_database_name() -> String {
    use sha2::{Digest, Sha256};
    let executable = std::env::current_exe().expect("test executable path");
    let metadata = std::fs::metadata(&executable).expect("test executable metadata");
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    let digest = Sha256::digest(format!(
        "{}\0{}\0{modified}",
        executable.display(),
        metadata.len()
    ));
    format!("kawave_tmpl_{}", &hex::encode(digest)[..12])
}

/// The legacy path: control schema, business migrations, seed and the test
/// plan default on `url`, retrying transport errors while PostgreSQL settles.
async fn migrate_database(label: &str, url: &str, wait_until_accepting: impl Fn()) -> sqlx::PgPool {
    let mut last_error = None;
    for attempt in 1..=8 {
        wait_until_accepting();
        let database = connect_database(Some(url));
        let DatabaseState::Configured(pool) = database else {
            panic!("test database URL must parse");
        };
        trace(format!("migrate attempt {attempt} begin {}", label));
        // Control plane on a temporary pool (closed before state pools
        // open), then the legacy business path on the returned pool.
        let control_ready =
            tokio::time::timeout(MIGRATE_ATTEMPT_TIMEOUT, ensure_control_schema(url)).await;
        match control_ready {
            Ok(Ok(())) => {}
            Ok(Err(error)) if transient_startup_error(&error) => {
                trace(format!(
                    "control migrate attempt {attempt} on {} transient: {error}",
                    label
                ));
                last_error = Some(error);
                tokio::time::sleep(Duration::from_millis(150)).await;
                continue;
            }
            Ok(Err(error)) => panic!("control migrate: {error}"),
            Err(_elapsed) => {
                last_error = Some(sqlx::Error::Protocol(format!(
                    "control migrate attempt {attempt} on {} timed out",
                    label
                )));
                tokio::time::sleep(Duration::from_millis(150)).await;
                continue;
            }
        }
        match tokio::time::timeout(MIGRATE_ATTEMPT_TIMEOUT, migrate(&pool)).await {
            Ok(Ok(())) => match tokio::time::timeout(SEED_TIMEOUT, seed(&pool)).await {
                Ok(Ok(())) => {
                    unlimited_by_default(&pool).await;
                    trace(format!("migrate attempt {attempt} ok {}", label));
                    return pool;
                }
                Ok(Err(error)) => panic!("seed: {error}"),
                Err(_elapsed) => {
                    let diagnostic = format!(
                        "seed timed out after {}s on {} after migrate attempt {attempt}",
                        SEED_TIMEOUT.as_secs(),
                        label
                    );
                    trace(&diagnostic);
                    best_effort_stderr(&diagnostic);
                    tokio::time::timeout(POOL_CLOSE_TIMEOUT, pool.close())
                        .await
                        .ok();
                    panic!("{diagnostic}");
                }
            },
            Ok(Err(error)) if transient_startup_error(&error) => {
                trace(format!(
                    "migrate attempt {attempt} on {} transient: {error}",
                    label
                ));
                last_error = Some(error);
                tokio::time::timeout(POOL_CLOSE_TIMEOUT, pool.close())
                    .await
                    .ok();
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
            Ok(Err(error)) => panic!("migrate: {error}"),
            Err(_elapsed) => {
                let diagnostic = format!(
                    "migrate attempt {attempt} on {} timed out waiting for SQLx migrate after {}s (Tokio cancellation bound; URL connect_timeout is not sufficient)",
                    label,
                    MIGRATE_ATTEMPT_TIMEOUT.as_secs()
                );
                trace(&diagnostic);
                best_effort_stderr(&diagnostic);
                last_error = Some(sqlx::Error::Protocol(diagnostic));
                tokio::time::timeout(POOL_CLOSE_TIMEOUT, pool.close())
                    .await
                    .ok();
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
        }
    }
    panic!(
        "migrate: {}",
        last_error
            .map(|error| error.to_string())
            .unwrap_or_else(|| "unknown startup error".into())
    );
}

impl OwnedTestPostgres {
    /// A fresh, empty database. Inside the integration lanes it is a new
    /// database in the lane's shared container; elsewhere a container of its own.
    pub fn spawn() -> Self {
        let Some((name, port)) = shared_cluster() else {
            return Self::spawn_dedicated();
        };
        wait_for_host_protocol(port, &name);
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let database = format!("t_{}_{stamp}", std::process::id());
        admin_blocking(
            port,
            vec![format!("CREATE DATABASE {}", quoted_identifier(&database))],
        )
        .unwrap_or_else(|error| panic!("create test database on {name}: {error}"));
        trace(format!("spawn database {database} on {name}"));
        Self {
            name,
            url: database_url(port, &database),
            database: Some(database),
        }
    }

    /// A container of its own, for tests that stop and start PostgreSQL or
    /// check the container's removal. Most tests use [`Self::spawn`].
    pub fn spawn_dedicated() -> Self {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let name = format!("{OWNED_TEST_POSTGRES_PREFIX}{}-{stamp}", std::process::id());
        assert!(
            is_owned_container_name(&name),
            "generated name must be owned"
        );
        trace(format!("spawn {name}"));

        let mut pending = PendingOwnedContainer::new(name.clone());
        let mut last_err = String::from("no attempt");
        for attempt in 1..=8 {
            let port = allocate_loopback_port();
            let publish = format!("127.0.0.1:{port}:5432");
            let output = docker_owned(
                &pending.name,
                &[
                    "run",
                    "-d",
                    "--name",
                    &pending.name,
                    "--shm-size=128m",
                    "-e",
                    "POSTGRES_USER=khanect",
                    "-e",
                    "POSTGRES_PASSWORD=khanect",
                    "-e",
                    "POSTGRES_DB=khanect",
                    "-p",
                    &publish,
                    "postgres:18.6",
                ],
                DOCKER_RUN_TIMEOUT,
            );
            if !output.status.success() {
                last_err = format!(
                    "docker run attempt {attempt} port {port}: {} {}",
                    output.status,
                    String::from_utf8_lossy(&output.stderr)
                );
                remove_owned_container(&pending.name);
                continue;
            }
            let port_out = docker_owned(
                &pending.name,
                &["port", &pending.name, "5432"],
                Duration::from_secs(10),
            );
            if !port_out.status.success() {
                last_err = format!(
                    "docker port attempt {attempt}: {}",
                    String::from_utf8_lossy(&port_out.stderr)
                );
                remove_owned_container(&pending.name);
                continue;
            }
            let published = parse_published_port(&String::from_utf8_lossy(&port_out.stdout));
            if published != port {
                last_err = format!("published {published} != allocated {port}");
                remove_owned_container(&pending.name);
                continue;
            }
            let owned = Self {
                name: pending.name.clone(),
                url: database_url(port, "khanect"),
                database: None,
            };
            pending.disarm();
            owned.wait_until_accepting();
            return owned;
        }
        panic!("docker run {name} failed: {last_err}");
    }

    pub fn wait_until_accepting(&self) {
        let port = host_port_from_url(&self.url);
        if self.database.is_some() {
            // The lane runner owns the shared container and already waited for it.
            wait_for_host_protocol(port, &self.name);
            return;
        }
        let deadline = Instant::now() + READINESS_DEADLINE;
        let mut last_ready = false;
        let mut last_host = false;
        loop {
            let remaining = remaining_until(deadline);
            if remaining.is_zero() {
                break;
            }
            let exec_timeout = clamp_to_remaining(remaining, DOCKER_EXEC_TIMEOUT);
            let timed = docker_owned_timed(
                &self.name,
                &[
                    "exec",
                    &self.name,
                    "pg_isready",
                    "-U",
                    "khanect",
                    "-d",
                    "khanect",
                ],
                exec_timeout,
            );
            last_ready = !timed.timed_out && timed.output.status.success();
            let remaining = remaining_until(deadline);
            if remaining.is_zero() {
                break;
            }
            let probe_timeout = clamp_to_remaining(remaining, HOST_PROTOCOL_TIMEOUT);
            last_host = postgres_host_protocol_ready("127.0.0.1", port, probe_timeout);
            if last_ready && last_host {
                return;
            }
            let remaining = remaining_until(deadline);
            if remaining.is_zero() {
                break;
            }
            std::thread::sleep(clamp_to_remaining(remaining, READINESS_SLEEP));
        }
        panic!(
            "owned container {} never accepted host protocol on port {port} (pg_isready={last_ready}, host_probe={last_host})",
            self.name
        );
    }

    fn require_dedicated(&self, action: &str) {
        assert!(
            self.database.is_none(),
            "{action} needs a container of its own: use OwnedTestPostgres::spawn_dedicated()"
        );
    }

    pub fn stop(&self) {
        self.require_dedicated("stop");
        let output = docker_owned(
            &self.name,
            &["stop", "-t", "2", &self.name],
            DOCKER_STOP_TIMEOUT,
        );
        assert!(
            output.status.success(),
            "docker stop {} failed with status {:?}",
            self.name,
            output.status
        );
    }

    pub fn start(&self) {
        self.require_dedicated("start");
        let output = docker_owned(&self.name, &["start", &self.name], DOCKER_RUN_TIMEOUT);
        assert!(
            output.status.success(),
            "docker start {} failed with status {:?}",
            self.name,
            output.status
        );
        self.wait_until_accepting();
    }

    /// A migrated database whose new shops start on Unlimited, so plan
    /// limits stay out of tests about other rules. Plan tests make Starter
    /// the default again through the Console.
    pub async fn migrated_pool(&self) -> sqlx::PgPool {
        if let Some(database) = &self.database
            && let Some(pool) = self.clone_template(database).await
        {
            return pool;
        }
        migrate_database(&self.name, &self.url, || self.wait_until_accepting()).await
    }

    /// Replaces a still-empty test database with a copy of the lane's migrated
    /// template, built on first use. A database the test already touched keeps
    /// its contents and is migrated in place, exactly like a dedicated container.
    async fn clone_template(&self, database: &str) -> Option<sqlx::PgPool> {
        use sqlx::Connection;
        let port = host_port_from_url(&self.url);
        let mut own = sqlx::PgConnection::connect(&self.url)
            .await
            .unwrap_or_else(|error| panic!("connect {database}: {error}"));
        let (relations, sessions): (i64, i64) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                      WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
                        AND n.nspname NOT LIKE 'pg\\_toast%'),
                    (SELECT count(*) FROM pg_stat_activity
                      WHERE datname = current_database() AND pid <> pg_backend_pid())",
        )
        .fetch_one(&mut own)
        .await
        .unwrap_or_else(|error| panic!("inspect {database}: {error}"));
        let _ = own.close().await;
        if relations != 0 || sessions != 0 {
            trace(format!("{database} already in use; migrating in place"));
            return None;
        }
        let template = template_database_name();
        let mut admin = admin_connection(port)
            .await
            .unwrap_or_else(|error| panic!("test admin connection: {error}"));
        tokio::time::timeout(
            TEMPLATE_BUILD_TIMEOUT,
            ensure_template(&mut admin, port, &template),
        )
        .await
        .unwrap_or_else(|_| panic!("building the migrated template {template} timed out"));
        let quoted = quoted_identifier(database);
        for statement in [
            format!("DROP DATABASE {quoted}"),
            format!(
                "CREATE DATABASE {quoted} TEMPLATE {}",
                quoted_identifier(&template)
            ),
        ] {
            admin_execute(&mut admin, statement)
                .await
                .unwrap_or_else(|error| panic!("clone the migrated template: {error}"));
        }
        let _ = admin.close().await;
        trace(format!("cloned {template} into {database}"));
        let DatabaseState::Configured(pool) = connect_database(Some(self.url.as_str())) else {
            panic!("test database URL must parse");
        };
        Some(pool)
    }

    pub async fn router(&self) -> (axum::Router, sqlx::PgPool) {
        let pool = self.migrated_pool().await;
        let router = app(AppState::for_tests(DatabaseState::Configured(pool.clone())));
        (router, pool)
    }
}

/// Builds the migrated template under a cluster-wide advisory lock: migrate a
/// scratch database, then rename it, so a half-built template is never cloned.
async fn ensure_template(admin: &mut sqlx::PgConnection, port: u16, template: &str) {
    sqlx::query("SELECT pg_advisory_lock($1)")
        .bind(TEMPLATE_LOCK_KEY)
        .execute(&mut *admin)
        .await
        .expect("template lock");
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1)")
            .bind(template)
            .fetch_one(&mut *admin)
            .await
            .expect("template lookup");
    if !exists {
        let build = format!("{template}_build");
        for statement in [
            format!(
                "DROP DATABASE IF EXISTS {} WITH (FORCE)",
                quoted_identifier(&build)
            ),
            format!("CREATE DATABASE {}", quoted_identifier(&build)),
        ] {
            admin_execute(admin, statement)
                .await
                .unwrap_or_else(|error| panic!("prepare the template build: {error}"));
        }
        let url = database_url(port, &build);
        let pool = migrate_database(&build, &url, || wait_for_host_protocol(port, &build)).await;
        tokio::time::timeout(POOL_CLOSE_TIMEOUT, pool.close())
            .await
            .ok();
        sqlx::query(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity
              WHERE datname = $1 AND pid <> pg_backend_pid()",
        )
        .bind(&build)
        .execute(&mut *admin)
        .await
        .expect("close template build sessions");
        admin_execute(
            admin,
            format!(
                "ALTER DATABASE {} RENAME TO {}",
                quoted_identifier(&build),
                quoted_identifier(template)
            ),
        )
        .await
        .unwrap_or_else(|error| panic!("publish the migrated template: {error}"));
        trace(format!("built template {template}"));
    }
    sqlx::query("SELECT pg_advisory_unlock($1)")
        .bind(TEMPLATE_LOCK_KEY)
        .execute(&mut *admin)
        .await
        .expect("template unlock");
}

impl Drop for OwnedTestPostgres {
    fn drop(&mut self) {
        if !is_owned_container_name(&self.name) {
            return;
        }
        if let Some(database) = &self.database {
            // The lane's container outlives this test: remove its database and
            // anything it changed cluster-wide (roles, role settings).
            trace(format!("drop database {database} on {}", self.name));
            let result = admin_blocking(
                host_port_from_url(&self.url),
                vec![
                    format!(
                        "DROP DATABASE IF EXISTS {} WITH (FORCE)",
                        quoted_identifier(database)
                    ),
                    "DO $$ DECLARE role_name text; BEGIN
                       FOR role_name IN SELECT rolname FROM pg_roles
                         WHERE rolname NOT LIKE 'pg\\_%' AND rolname <> current_user LOOP
                         EXECUTE format('DROP ROLE %I', role_name);
                       END LOOP;
                     END $$"
                        .to_string(),
                    "ALTER ROLE CURRENT_USER RESET ALL".to_string(),
                ],
            );
            if let Err(error) = result {
                best_effort_stderr(format!("shared test database cleanup failed: {error}"));
            }
            return;
        }
        trace(format!("drop rm -fv {}", self.name));
        remove_owned_container(&self.name);
    }
}

pub async fn json_body(response: axum::response::Response) -> serde_json::Value {
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null)
}

pub async fn call(router: axum::Router, path: &str) -> axum::response::Response {
    router
        .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
        .await
        .unwrap()
}

pub struct SessionCookies {
    pub cookie_header: String,
    pub csrf: String,
}

pub fn cookies_from(response: &axum::response::Response) -> SessionCookies {
    let mut session = String::new();
    let mut csrf = String::new();
    for value in response.headers().get_all(header::SET_COOKIE) {
        let raw = value.to_str().unwrap_or("");
        if let Some(part) = raw.split(';').next() {
            if let Some(value) = part.strip_prefix("khanect_session=") {
                session = value.to_string();
            }
            if let Some(value) = part.strip_prefix("khanect_csrf=") {
                csrf = value.to_string();
            }
        }
    }
    SessionCookies {
        cookie_header: format!("khanect_session={session}; khanect_csrf={csrf}"),
        csrf,
    }
}

pub fn json_request(
    method: Method,
    path: &str,
    body: serde_json::Value,
    cookies: Option<&SessionCookies>,
    origin: bool,
) -> Request<Body> {
    let mut builder = Request::builder()
        .method(method)
        .uri(path)
        .header(header::CONTENT_TYPE, "application/json");
    if origin {
        builder = builder.header(header::ORIGIN, TEST_ORIGIN);
    }
    if let Some(cookies) = cookies {
        builder = builder
            .header(header::COOKIE, &cookies.cookie_header)
            .header("x-csrf-token", &cookies.csrf);
    }
    builder.body(Body::from(body.to_string())).unwrap()
}

pub async fn send(router: axum::Router, request: Request<Body>) -> axum::response::Response {
    router.oneshot(request).await.unwrap()
}

pub async fn get_authed(
    router: axum::Router,
    path: &str,
    cookies: &SessionCookies,
) -> axum::response::Response {
    router
        .oneshot(
            Request::builder()
                .uri(path)
                .header(header::COOKIE, &cookies.cookie_header)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap()
}

pub async fn wait_until_ready(router: &axum::Router) {
    for _ in 0..40 {
        let probe =
            tokio::time::timeout(Duration::from_secs(3), call(router.clone(), "/api/ready")).await;
        if let Ok(probe) = probe
            && probe.status() == StatusCode::OK
        {
            let body = json_body(probe).await;
            assert_eq!(body["ready"], true);
            assert_eq!(body["database"], "ok");
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("owned test PostgreSQL did not become ready");
}

/// New test shops start on Unlimited, so suites not about plans never meet a
/// limit; plan tests choose their own default.
async fn unlimited_by_default(pool: &sqlx::PgPool) {
    for statement in [
        "UPDATE kawave_control.console_plans SET is_default = false WHERE plan_id <> 'unlimited'",
        "UPDATE kawave_control.console_plans SET is_default = true WHERE plan_id = 'unlimited'",
    ] {
        sqlx::query(statement)
            .execute(pool)
            .await
            .expect("test plan default");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn host_protocol_probe_rejects_black_hole_listener() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let acceptor = std::thread::spawn(move || {
            if let Ok((stream, _)) = listener.accept() {
                std::thread::sleep(Duration::from_millis(800));
                drop(stream);
            }
        });
        let ready = postgres_host_protocol_ready("127.0.0.1", port, Duration::from_millis(250));
        assert!(
            !ready,
            "black-hole TCP accept must not count as Postgres-ready"
        );
        let _ = acceptor.join();
    }

    #[test]
    fn host_protocol_probe_accepts_ssl_refusal() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let acceptor = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 8];
                let _ = stream.read_exact(&mut buf);
                let _ = stream.write_all(b"N");
            }
        });
        let ready = postgres_host_protocol_ready("127.0.0.1", port, Duration::from_secs(1));
        assert!(ready, "byte N after SSLRequest is Postgres-ready");
        let _ = acceptor.join();
    }

    #[test]
    fn host_protocol_probe_rejects_zero_byte() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let acceptor = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 8];
                let _ = stream.read_exact(&mut buf);
                let _ = stream.write_all(&[0x00]);
            }
        });
        let ready = postgres_host_protocol_ready("127.0.0.1", port, Duration::from_secs(1));
        assert!(!ready, "0x00 SSLRequest reply is the hang/fail fingerprint");
        let _ = acceptor.join();
    }

    #[test]
    fn command_timeout_kills_runaway_process() {
        let started = Instant::now();
        let mut sleep = Command::new("sleep");
        sleep.arg("30");
        let timed = run_with_timeout(sleep, Duration::from_millis(400));
        assert!(timed.timed_out);
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn parse_published_port_reads_docker_port_line() {
        assert_eq!(parse_published_port("127.0.0.1:55432\n"), 55432);
    }

    #[test]
    #[should_panic]
    fn parse_published_port_rejects_foundation_port() {
        let _ = parse_published_port("127.0.0.1:5433\n");
    }

    #[test]
    fn readiness_deadline_stays_within_watchdog_budget() {
        assert!(READINESS_DEADLINE >= Duration::from_secs(20));
        assert!(READINESS_DEADLINE <= Duration::from_secs(30));
        assert!(HOST_PROTOCOL_TIMEOUT <= READINESS_DEADLINE);
        assert!(DOCKER_EXEC_TIMEOUT <= READINESS_DEADLINE);
        assert!(READINESS_SLEEP <= READINESS_DEADLINE);
    }

    #[test]
    fn clamp_to_remaining_never_exceeds_budget() {
        assert_eq!(
            clamp_to_remaining(Duration::from_millis(50), HOST_PROTOCOL_TIMEOUT),
            Duration::from_millis(50)
        );
        assert_eq!(
            clamp_to_remaining(Duration::from_secs(10), HOST_PROTOCOL_TIMEOUT),
            HOST_PROTOCOL_TIMEOUT
        );
        assert_eq!(
            clamp_to_remaining(Duration::ZERO, DOCKER_EXEC_TIMEOUT),
            Duration::ZERO
        );
        let deadline = Instant::now() + Duration::from_millis(30);
        std::thread::sleep(Duration::from_millis(40));
        assert!(remaining_until(deadline).is_zero());
    }

    #[test]
    fn setup_cleanup_guard_runs_only_while_armed_on_owned_names() {
        let mut cleaned = Vec::new();
        run_cleanup_if_armed(true, "khanect-live-test-pg-unit", |name| {
            cleaned.push(name.to_string());
        });
        run_cleanup_if_armed(false, "khanect-live-test-pg-unit", |name| {
            cleaned.push(name.to_string());
        });
        run_cleanup_if_armed(true, DEVELOPER_POSTGRES_CONTAINER, |name| {
            cleaned.push(name.to_string());
        });
        run_cleanup_if_armed(true, "postgres", |name| {
            cleaned.push(name.to_string());
        });
        assert_eq!(cleaned, vec!["khanect-live-test-pg-unit".to_string()]);
    }

    #[test]
    fn setup_cleanup_retries_timeout_and_nonzero_then_succeeds() {
        let name = "khanect-live-test-pg-unit-cleanup";
        let replay = replay_cleanup_attempts(
            name,
            &[
                CleanupAttemptResult {
                    timed_out: true,
                    success: false,
                    stdout: String::new(),
                    stderr: "timeout".into(),
                },
                CleanupAttemptResult {
                    timed_out: false,
                    success: false,
                    stdout: String::new(),
                    stderr: "busy".into(),
                },
                CleanupAttemptResult {
                    timed_out: false,
                    success: true,
                    stdout: String::new(),
                    stderr: String::new(),
                },
            ],
        );
        assert!(replay.succeeded);
        assert_eq!(replay.attempts_used, 3);
        assert_eq!(replay.diagnostics.len(), 2);
        assert!(replay.diagnostics[0].contains("timed out"));
        assert!(replay.diagnostics[1].contains("failed status=nonzero"));
        const {
            assert!(CLEANUP_ATTEMPTS >= 3);
            assert!(DOCKER_RM_TIMEOUT.as_secs() * CLEANUP_ATTEMPTS as u64 <= 15);
        }
    }

    #[test]
    fn setup_cleanup_reports_exhausted_retries() {
        let replay = replay_cleanup_attempts(
            "khanect-live-test-pg-unit-cleanup",
            &[
                CleanupAttemptResult {
                    timed_out: true,
                    success: false,
                    stdout: String::new(),
                    stderr: "hang".into(),
                },
                CleanupAttemptResult {
                    timed_out: false,
                    success: false,
                    stdout: String::new(),
                    stderr: "device busy".into(),
                },
            ],
        );
        assert!(!replay.succeeded);
        assert_eq!(replay.attempts_used, 2);
        assert_eq!(replay.diagnostics.len(), 2);
    }

    #[test]
    fn cleanup_spawn_error_during_unwind_keeps_original_panic_catchable() {
        use std::sync::atomic::{AtomicU32, Ordering};
        static ATTEMPTS: AtomicU32 = AtomicU32::new(0);
        static FOREIGN: AtomicU32 = AtomicU32::new(0);

        fn spawn_failing_cleanup(name: &str) {
            if !is_owned_container_name(name) {
                FOREIGN.fetch_add(1, Ordering::SeqCst);
                return;
            }
            remove_owned_container_with(name, |_| {
                ATTEMPTS.fetch_add(1, Ordering::SeqCst);
                Err("failed to spawn command: injected".into())
            });
        }

        struct OverrideGuard;
        impl Drop for OverrideGuard {
            fn drop(&mut self) {
                CLEANUP_OVERRIDE.with(|slot| *slot.borrow_mut() = None);
            }
        }

        ATTEMPTS.store(0, Ordering::SeqCst);
        FOREIGN.store(0, Ordering::SeqCst);
        CLEANUP_OVERRIDE.with(|slot| *slot.borrow_mut() = Some(spawn_failing_cleanup));
        let _reset = OverrideGuard;
        let owned = std::panic::catch_unwind(|| {
            let _guard = PendingOwnedContainer::new("khanect-live-test-pg-unit-drop".to_string());
            panic!("setup failed");
        });
        assert!(owned.is_err(), "original setup panic must stay catchable");
        assert_eq!(ATTEMPTS.load(Ordering::SeqCst), CLEANUP_ATTEMPTS);
        assert_eq!(FOREIGN.load(Ordering::SeqCst), 0);

        ATTEMPTS.store(0, Ordering::SeqCst);
        let foreign = std::panic::catch_unwind(|| {
            let _guard = PendingOwnedContainer::new("postgres".to_string());
            panic!("setup failed");
        });
        assert!(foreign.is_err());
        assert_eq!(ATTEMPTS.load(Ordering::SeqCst), 0);
        assert_eq!(FOREIGN.load(Ordering::SeqCst), 0);

        run_cleanup_if_armed(true, DEVELOPER_POSTGRES_CONTAINER, spawn_failing_cleanup);
        run_cleanup_if_armed(true, "postgres", spawn_failing_cleanup);
        remove_owned_container_with(DEVELOPER_POSTGRES_CONTAINER, |_| {
            ATTEMPTS.fetch_add(1, Ordering::SeqCst);
            Err("failed to spawn command: injected".into())
        });
        remove_owned_container_with("postgres", |_| {
            ATTEMPTS.fetch_add(1, Ordering::SeqCst);
            Err("failed to spawn command: injected".into())
        });
        assert_eq!(ATTEMPTS.load(Ordering::SeqCst), 0);
        assert_eq!(FOREIGN.load(Ordering::SeqCst), 0);
    }

    struct ReaderFailGuard;
    impl Drop for ReaderFailGuard {
        fn drop(&mut self) {
            READER_SPAWN_FAIL.with(|slot| *slot.borrow_mut() = None);
            CLEANUP_OVERRIDE.with(|slot| *slot.borrow_mut() = None);
        }
    }

    fn arm_reader_spawn_fail(which: &'static str) -> ReaderFailGuard {
        READER_SPAWN_FAIL.with(|slot| *slot.borrow_mut() = Some(which));
        ReaderFailGuard
    }

    #[test]
    fn stderr_reader_spawn_failure_kills_child_without_hang() {
        let _reset = arm_reader_spawn_fail("stderr");
        let started = Instant::now();
        let mut sleep = Command::new("sleep");
        sleep.arg("30");
        let error = match try_run_with_timeout(sleep, Duration::from_secs(5)) {
            Ok(_) => panic!("stderr reader spawn should fail"),
            Err(error) => error,
        };
        assert!(error.contains("failed to spawn stderr reader"), "{error}");
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn stdout_reader_spawn_failure_kills_child_without_hang() {
        let _reset = arm_reader_spawn_fail("stdout");
        let started = Instant::now();
        let mut sleep = Command::new("sleep");
        sleep.arg("30");
        let error = match try_run_with_timeout(sleep, Duration::from_secs(5)) {
            Ok(_) => panic!("stdout reader spawn should fail"),
            Err(error) => error,
        };
        assert!(error.contains("failed to spawn stdout reader"), "{error}");
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[test]
    #[should_panic(expected = "failed to spawn stdout reader: injected")]
    fn setup_path_still_panics_on_reader_spawn_failure() {
        let _reset = arm_reader_spawn_fail("stdout");
        let command = Command::new("true");
        let _ = run_with_timeout(command, Duration::from_secs(2));
    }

    #[test]
    fn cleanup_reader_spawn_error_during_unwind_keeps_original_panic_catchable() {
        use std::sync::atomic::{AtomicU32, Ordering};
        static ATTEMPTS: AtomicU32 = AtomicU32::new(0);
        static FOREIGN: AtomicU32 = AtomicU32::new(0);

        fn reader_failing_cleanup(name: &str) {
            if !is_owned_container_name(name) {
                FOREIGN.fetch_add(1, Ordering::SeqCst);
                return;
            }
            remove_owned_container_with(name, |_| {
                ATTEMPTS.fetch_add(1, Ordering::SeqCst);
                let mut command = Command::new("sleep");
                command.arg("30");
                try_run_with_timeout(command, Duration::from_secs(5))
            });
        }

        ATTEMPTS.store(0, Ordering::SeqCst);
        FOREIGN.store(0, Ordering::SeqCst);
        let _reset = arm_reader_spawn_fail("stderr");
        CLEANUP_OVERRIDE.with(|slot| *slot.borrow_mut() = Some(reader_failing_cleanup));
        let started = Instant::now();
        let owned = std::panic::catch_unwind(|| {
            let _guard = PendingOwnedContainer::new("khanect-live-test-pg-unit-drop".to_string());
            panic!("setup failed");
        });
        assert!(owned.is_err(), "original setup panic must stay catchable");
        assert_eq!(ATTEMPTS.load(Ordering::SeqCst), CLEANUP_ATTEMPTS);
        assert_eq!(FOREIGN.load(Ordering::SeqCst), 0);
        assert!(started.elapsed() < Duration::from_secs(5));

        ATTEMPTS.store(0, Ordering::SeqCst);
        let foreign = std::panic::catch_unwind(|| {
            let _guard = PendingOwnedContainer::new("postgres".to_string());
            panic!("setup failed");
        });
        assert!(foreign.is_err());
        assert_eq!(ATTEMPTS.load(Ordering::SeqCst), 0);
        assert_eq!(FOREIGN.load(Ordering::SeqCst), 0);

        run_cleanup_if_armed(true, DEVELOPER_POSTGRES_CONTAINER, reader_failing_cleanup);
        run_cleanup_if_armed(true, "postgres", reader_failing_cleanup);
        remove_owned_container_with(DEVELOPER_POSTGRES_CONTAINER, |_| {
            ATTEMPTS.fetch_add(1, Ordering::SeqCst);
            Err("failed to spawn stderr reader: injected".into())
        });
        remove_owned_container_with("postgres", |_| {
            ATTEMPTS.fetch_add(1, Ordering::SeqCst);
            Err("failed to spawn stderr reader: injected".into())
        });
        assert_eq!(ATTEMPTS.load(Ordering::SeqCst), 0);
        assert_eq!(FOREIGN.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn migrate_retry_classifier_retries_only_transport_protocol() {
        assert!(transient_startup_error(&sqlx::Error::Protocol(
            "SSLRequest failed while waiting for response".into()
        )));
        assert!(transient_startup_error(&sqlx::Error::Protocol(
            "while executing migrations: error communicating with database".into()
        )));
        assert!(transient_startup_error(&sqlx::Error::Protocol(
            "Connection refused (os error 61)".into()
        )));
        assert!(transient_startup_error(&sqlx::Error::Protocol(
            "broken pipe".into()
        )));
        assert!(transient_startup_error(&sqlx::Error::Io(
            std::io::Error::new(std::io::ErrorKind::ConnectionRefused, "refused")
        )));
        assert!(transient_startup_error(&sqlx::Error::PoolTimedOut));
        assert!(!transient_startup_error(&sqlx::Error::Protocol(
            "migration 7 was previously applied but has been modified".into()
        )));
        assert!(!transient_startup_error(&sqlx::Error::Protocol(
            "checksum mismatch for migration 0007".into()
        )));
        assert!(!transient_startup_error(&sqlx::Error::Protocol(
            "while executing migration 7: syntax error at or near SELECT".into()
        )));
        assert!(!transient_startup_error(&sqlx::Error::Protocol(
            "while executing migrations: relation \"party\" does not exist".into()
        )));
        assert!(!transient_startup_error(&sqlx::Error::Protocol(
            "migration 7 is partially applied; fix and remove row from `_sqlx_migrations` table"
                .into()
        )));
    }

    struct FailingWriter;

    impl Write for FailingWriter {
        fn write(&mut self, _buf: &[u8]) -> std::io::Result<usize> {
            Err(std::io::Error::from(std::io::ErrorKind::BrokenPipe))
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Err(std::io::Error::from(std::io::ErrorKind::BrokenPipe))
        }
    }

    #[test]
    fn failing_diagnostic_writer_does_not_panic_inside_or_outside_catch_unwind() {
        write_best_effort_line(&mut FailingWriter, "cleanup failed");

        let result = std::panic::catch_unwind(|| {
            write_best_effort_line(&mut FailingWriter, "owned container cleanup panicked: boom");
            panic!("setup failed");
        });
        assert!(result.is_err(), "original panic must stay catchable");

        write_best_effort_line(
            &mut FailingWriter,
            format!(
                "owned container cleanup panicked: {}",
                panic_payload_message(result.unwrap_err().as_ref())
            ),
        );
    }

    #[test]
    fn migrate_and_close_timeouts_are_test_only_tokio_bounds() {
        assert!(MIGRATE_ATTEMPT_TIMEOUT >= Duration::from_secs(8));
        assert!(MIGRATE_ATTEMPT_TIMEOUT <= Duration::from_secs(20));
        assert!(SEED_TIMEOUT <= MIGRATE_ATTEMPT_TIMEOUT);
        assert!(POOL_CLOSE_TIMEOUT <= Duration::from_secs(5));
        assert_ne!(
            MIGRATE_ATTEMPT_TIMEOUT,
            Duration::from_secs(3),
            "URL connect_timeout=3 is not the Tokio migrate cancellation bound"
        );
    }

    #[tokio::test]
    async fn hanging_future_is_cancelled_by_tokio_timeout_not_url_connect_timeout() {
        let started = Instant::now();
        let timed_out =
            tokio::time::timeout(Duration::from_millis(80), std::future::pending::<()>())
                .await
                .is_err();
        assert!(timed_out, "Tokio timeout must cancel a hanging future");
        assert!(started.elapsed() < Duration::from_secs(2));
        assert!(transient_startup_error(&sqlx::Error::Protocol(
            "migrate attempt 1 on khanect-live-test-pg-unit timed out waiting for SQLx migrate after 15s (Tokio cancellation bound; URL connect_timeout is not sufficient)"
                .into()
        )));
    }
}

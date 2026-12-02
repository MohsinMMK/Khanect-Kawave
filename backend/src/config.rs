use std::fmt;
use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;

use rust_decimal::Decimal;

/// NUMERIC-compatible amount type for later catalog/sales work.
/// Enabled via SQLx `rust_decimal` (PostgreSQL NUMERIC encode/decode).
pub type NumericAmount = Decimal;

/// Sanitized `.env` failure. Never includes file contents, keys, or values.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DotenvError {
    /// File exists but cannot be read (permissions, not a file, I/O).
    Unreadable,
    /// File cannot be parsed. Raw dotenv parse errors may contain secret lines.
    Malformed,
}

impl fmt::Display for DotenvError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unreadable => write!(f, ".env is unreadable"),
            Self::Malformed => write!(f, ".env is malformed"),
        }
    }
}

impl std::error::Error for DotenvError {}

fn dotenv_error_from_dotenvy(error: dotenvy::Error) -> DotenvError {
    match error {
        dotenvy::Error::Io(_) => DotenvError::Unreadable,
        _ => DotenvError::Malformed,
    }
}

/// Load `backend/.env` when present. Call before starting the Tokio runtime,
/// tracing, and env parsing
/// so `RUST_LOG`, `BIND_ADDR`, and `DATABASE_URL` from a copied `.env` take effect.
/// Missing `.env` is OK. Unreadable or malformed files fail with a sanitized error
/// (no line content, keys, or values). Existing process env still takes precedence.
pub fn load_dotenv() -> Result<(), DotenvError> {
    match dotenvy::dotenv() {
        Ok(_) => Ok(()),
        Err(error) if error.not_found() => Ok(()),
        Err(error) => Err(dotenv_error_from_dotenvy(error)),
    }
}

/// Load a specific env file into the process environment. Used by tests.
/// Does not override variables already set in the process.
pub fn load_dotenv_from_path(path: impl AsRef<Path>) -> Result<(), DotenvError> {
    match dotenvy::from_path(path) {
        Ok(_) => Ok(()),
        Err(error) => Err(dotenv_error_from_dotenvy(error)),
    }
}

pub fn parse_bind_addr(value: Option<&str>) -> Result<SocketAddr, String> {
    let addr = value
        .and_then(|raw| raw.parse().ok())
        .unwrap_or_else(|| SocketAddr::from(([127, 0, 0, 1], 8080)));
    if !addr.ip().is_loopback() {
        return Err("BIND_ADDR must be a loopback address".to_string());
    }
    Ok(addr)
}

pub fn parse_numeric(amount: &str) -> Result<NumericAmount, rust_decimal::Error> {
    amount.parse()
}

pub fn default_allowed_origins() -> Vec<String> {
    vec![
        "http://127.0.0.1:5173".to_string(),
        "http://localhost:5173".to_string(),
        "http://127.0.0.1:8080".to_string(),
        "http://localhost:8080".to_string(),
    ]
}

pub fn parse_allowed_origins(value: Option<&str>) -> Vec<String> {
    match value.map(str::trim).filter(|raw| !raw.is_empty()) {
        None => default_allowed_origins(),
        Some(raw) => raw
            .split(',')
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .map(ToOwned::to_owned)
            .collect(),
    }
}

pub fn parse_cookie_secure(value: Option<&str>) -> bool {
    matches!(value.map(str::trim), Some("1" | "true" | "TRUE" | "yes"))
}

/// Opt-in lifecycle registration gate. New env name for C2; default false.
/// Never inferred from email settings: delivery configuration alone does
/// not open public signup.
pub fn parse_registration_enabled(value: Option<&str>) -> bool {
    matches!(value.map(str::trim), Some("1" | "true" | "TRUE" | "yes"))
}

/// Opt-in trusted loopback reverse proxy (Caddy on the same host). Default
/// off: without it the client IP is always the TCP peer.
pub fn parse_trust_loopback_proxy(value: Option<&str>) -> bool {
    matches!(value.map(str::trim), Some("1" | "true" | "TRUE" | "yes"))
}

/// Whether a `KHANECT_TRUST_LOOPBACK_PROXY` value is one the parser knows: unset,
/// empty, a documented on value, or a plain off value (`0`, `false`, `FALSE`, `no`).
/// Anything else, such as `True` or `on`, is treated as off; startup warns about it.
pub fn trust_loopback_proxy_value_recognised(value: Option<&str>) -> bool {
    match value.map(str::trim) {
        None | Some("" | "0" | "false" | "FALSE" | "no") => true,
        other => parse_trust_loopback_proxy(other),
    }
}

pub fn parse_session_ttl(value: Option<&str>) -> Duration {
    value
        .and_then(|raw| raw.parse::<u64>().ok())
        .filter(|secs| *secs > 0)
        .map(Duration::from_secs)
        .unwrap_or_else(|| Duration::from_secs(12 * 60 * 60))
}

pub const MAX_BODY_BYTES: usize = 256 * 1024;
pub const MAX_BRAND_JSON_BYTES: usize = 730_000;
pub const MAX_VARIANT_IMAGE_JSON_BYTES: usize = 1_400_000;
/// Customer or supplier import: 500 rows with every contact field filled.
pub const MAX_PARTY_IMPORT_JSON_BYTES: usize = 1_310_720;
/// Business logo upload: 256 KiB of bytes as base64 (349,528) plus JSON framing.
pub const MAX_LOGO_JSON_BYTES: usize = 360_000;
pub const LOGIN_MAX_FAILURES: i32 = 8;
pub const LOGIN_WINDOW_SECS: i64 = 15 * 60;

/// Longest one statement may run on a request pool (control, legacy and
/// each shop's pool), set at connect time as PostgreSQL `statement_timeout`.
/// A runaway query is cancelled (`57014`, answered `503`) instead of holding
/// one of the few pooled connections. Narrower limits still apply inside a
/// transaction (`SET LOCAL`, for example the operational reports). Startup
/// migrations, provisioning and the local business upgrade use their own
/// connections without this limit.
pub const REQUEST_STATEMENT_TIMEOUT: Duration = Duration::from_secs(30);

/// Longest a request-pool connection may sit idle inside an open
/// transaction (`idle_in_transaction_session_timeout`). PostgreSQL ends the
/// session and rolls back, so a stuck handler cannot keep row locks or a
/// pooled connection. Work that waits on purpose inside a transaction sets
/// its own `SET LOCAL` value (document delivery uses 30s, the shop records
/// download claim `crate::auth::console::support::EXPORT_CLAIM_IDLE_TIMEOUT`).
pub const REQUEST_IDLE_IN_TRANSACTION_TIMEOUT: Duration = Duration::from_secs(60);

/// Connect-time settings for a request pool: the two limits above as
/// PostgreSQL startup parameters in milliseconds, and `jit` off.
///
/// PostgreSQL compiles a query to machine code when its estimated cost is
/// high, which register pages over a whole shop often are. Compiling took
/// 0.4 to 1 second on the large fictional shop, far longer than the query
/// itself, and is paid again on every call, so request pools never use it.
pub fn request_pool_session_limits() -> [(&'static str, String); 3] {
    [
        ("jit", "off".to_string()),
        (
            "statement_timeout",
            REQUEST_STATEMENT_TIMEOUT.as_millis().to_string(),
        ),
        (
            "idle_in_transaction_session_timeout",
            REQUEST_IDLE_IN_TRANSACTION_TIMEOUT.as_millis().to_string(),
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn trust_loopback_proxy_reads_only_documented_on_values() {
        for on in ["1", "true", "TRUE", "yes", " true "] {
            assert!(parse_trust_loopback_proxy(Some(on)), "{on}");
            assert!(trust_loopback_proxy_value_recognised(Some(on)), "{on}");
        }
        for off in [
            None,
            Some(""),
            Some("0"),
            Some("false"),
            Some("FALSE"),
            Some("no"),
        ] {
            assert!(!parse_trust_loopback_proxy(off), "{off:?}");
            assert!(trust_loopback_proxy_value_recognised(off), "{off:?}");
        }
        for unknown in ["True", "on", "Yes", "2"] {
            assert!(!parse_trust_loopback_proxy(Some(unknown)), "{unknown}");
            assert!(
                !trust_loopback_proxy_value_recognised(Some(unknown)),
                "{unknown}"
            );
        }
    }

    #[test]
    fn parse_bind_addr_defaults_to_loopback_8080() {
        assert_eq!(
            parse_bind_addr(None).unwrap(),
            SocketAddr::from(([127, 0, 0, 1], 8080))
        );
        assert_eq!(
            parse_bind_addr(Some("not-a-socket")).unwrap(),
            SocketAddr::from(([127, 0, 0, 1], 8080))
        );
    }

    #[test]
    fn parse_bind_addr_rejects_ipv4_and_ipv6_wildcards() {
        assert!(parse_bind_addr(Some("0.0.0.0:8080")).is_err());
        assert!(parse_bind_addr(Some("[::]:8080")).is_err());
        assert!(parse_bind_addr(Some("192.168.1.10:8080")).is_err());
        assert_eq!(
            parse_bind_addr(Some("127.0.0.1:8080")).unwrap(),
            SocketAddr::from(([127, 0, 0, 1], 8080))
        );
        assert!(
            parse_bind_addr(Some("[::1]:8080"))
                .unwrap()
                .ip()
                .is_loopback()
        );
    }

    #[test]
    fn numeric_amount_parses_decimal_strings() {
        let amount = parse_numeric("12.50").expect("valid decimal");
        assert_eq!(amount.to_string(), "12.50");
    }

    #[tokio::test]
    async fn copied_env_file_loads_bind_database_and_log_keys() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("khanect-dotenv-{stamp}.env"));
        fs::write(
            &path,
            "BIND_ADDR=127.0.0.1:18080\nDATABASE_URL=postgres://khanect:khanect@127.0.0.1:5433/khanect\nRUST_LOG=debug\n",
        )
        .unwrap();
        let parsed: HashMap<String, String> = dotenvy::from_path_iter(&path)
            .unwrap()
            .map(|item| item.unwrap())
            .collect();
        fs::remove_file(&path).unwrap();

        assert_eq!(
            parsed.get("BIND_ADDR").map(String::as_str),
            Some("127.0.0.1:18080")
        );
        assert_eq!(
            parsed.get("DATABASE_URL").map(String::as_str),
            Some("postgres://khanect:khanect@127.0.0.1:5433/khanect")
        );
        assert_eq!(parsed.get("RUST_LOG").map(String::as_str), Some("debug"));
        assert_eq!(
            parse_bind_addr(parsed.get("BIND_ADDR").map(String::as_str)).unwrap(),
            SocketAddr::from(([127, 0, 0, 1], 18080))
        );
    }

    #[test]
    fn load_dotenv_from_path_does_not_override_existing_env() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("khanect-dotenv-prec-{stamp}.env"));
        let original_path = std::env::var("PATH").expect("Cargo tests require PATH");
        fs::write(&path, "PATH=from-file\n").unwrap();
        load_dotenv_from_path(&path).unwrap();
        let value = std::env::var("PATH");
        fs::remove_file(&path).unwrap();
        assert_eq!(value.unwrap(), original_path);
    }

    #[test]
    fn malformed_env_error_is_sanitized() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("khanect-dotenv-bad-{stamp}.env"));
        let secret = "super-secret-credential-value";
        fs::write(
            &path,
            format!("DATABASE_URL=\"postgres://khanect:{secret}@127.0.0.1:5433/khanect\n"),
        )
        .unwrap();
        let error = load_dotenv_from_path(&path).expect_err("malformed .env must fail");
        fs::remove_file(&path).unwrap();
        assert_eq!(error, DotenvError::Malformed);
        let rendered = error.to_string();
        let debug = format!("{error:?}");
        assert_eq!(rendered, ".env is malformed");
        assert!(!rendered.contains(secret));
        assert!(!rendered.contains("DATABASE_URL"));
        assert!(!debug.contains(secret));
        assert!(!debug.contains("postgres://"));
    }

    #[test]
    fn unreadable_env_error_is_sanitized() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("khanect-dotenv-dir-{stamp}"));
        fs::create_dir(&dir).unwrap();
        let secret_file = dir.join("hidden.env");
        fs::write(
            &secret_file,
            "DATABASE_URL=postgres://khanect:hidden-secret@127.0.0.1:5433/khanect\n",
        )
        .unwrap();
        let error = load_dotenv_from_path(&dir).expect_err("directory is not a readable .env");
        fs::remove_file(&secret_file).unwrap();
        fs::remove_dir(&dir).unwrap();
        assert_eq!(error, DotenvError::Unreadable);
        let rendered = error.to_string();
        assert_eq!(rendered, ".env is unreadable");
        assert!(!rendered.contains("hidden-secret"));
        assert!(!rendered.contains("DATABASE_URL"));
    }

    #[test]
    fn unreadable_env_permission_denied_is_sanitized() {
        use std::os::unix::fs::PermissionsExt;

        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("khanect-dotenv-perm-{stamp}.env"));
        fs::write(
            &path,
            "DATABASE_URL=postgres://khanect:hidden-secret@127.0.0.1:5433/khanect\n",
        )
        .unwrap();
        let mut permissions = fs::metadata(&path).unwrap().permissions();
        permissions.set_mode(0o000);
        fs::set_permissions(&path, permissions).unwrap();
        let error = load_dotenv_from_path(&path).expect_err("unreadable .env must fail");
        let mut restore = fs::metadata(&path).unwrap().permissions();
        restore.set_mode(0o600);
        fs::set_permissions(&path, restore).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!(error, DotenvError::Unreadable);
        assert_eq!(error.to_string(), ".env is unreadable");
        assert!(!error.to_string().contains("hidden-secret"));
    }

    #[test]
    fn allowed_origins_default_are_loopback() {
        let origins = default_allowed_origins();
        assert!(
            origins
                .iter()
                .all(|o| o.contains("127.0.0.1") || o.contains("localhost"))
        );
    }
}

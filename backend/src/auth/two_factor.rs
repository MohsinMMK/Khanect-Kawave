//! Two-factor sign-in with an authenticator app (`docs/specs/platform.md`,
//! Two-factor sign-in). Time-based one-time codes per RFC 6238: SHA-1,
//! 30-second steps, 6 digits, one step of clock drift either way. A code's
//! step is stored once used, so the same code cannot sign in twice. Ten
//! single-use recovery codes are shown once at enable and kept only as
//! SHA-256 hashes. Five wrong codes in a row lock the factor for 15 minutes;
//! wrong codes are counted outside the caller's transaction so a rolled-back
//! request still counts.
//!
//! Legacy username accounts keep their factor in `user_two_factor`
//! (business migration 0091); managed identities in
//! `kawave_control.identity_two_factor` (control migration 0012), so one
//! factor covers every shop the person belongs to. With
//! `KHANECT_TWO_FACTOR_KEY` set, secrets are saved sealed (AES-256-GCM, bound
//! to their owner); ones saved before that are sealed at the next start.

use aws_lc_rs::hmac;
use rand::TryRng;
use rand::rngs::SysRng;
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Transaction};

use axum::http::StatusCode;

use crate::auth::console::factor::{open_secret, seal_secret};
use crate::error::AppError;

const STEP_SECONDS: i64 = 30;
const CODE_DIGITS: u32 = 6;
const DRIFT_STEPS: i64 = 1;
pub(crate) const SECRET_BYTES: usize = 20;
const RECOVERY_CODE_COUNT: usize = 10;
const RECOVERY_CODE_CHARS: usize = 10;
pub(crate) const MAX_FAILED_ATTEMPTS: i32 = 5;
pub(crate) const LOCK_MINUTES: i32 = 15;
const ISSUER: &str = "Khanect Kawave";
const BASE32_ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/// The key that seals saved secrets: base64 of 32 bytes. Unset: new secrets
/// are saved as they are, and a sealed one cannot be read.
pub const KEY_ENV: &str = "KHANECT_TWO_FACTOR_KEY";
/// The key, when set (`LifecycleConfig::two_factor_key`).
pub type SealKey = Option<[u8; 32]>;
/// Marks a sealed secret; base32 never holds a colon.
const SEALED_PREFIX: &str = "v1:";

/// Whose factor this is. Keys are session-derived, never client-supplied.
#[derive(Clone, Copy, Debug)]
pub enum FactorOwner<'a> {
    /// `users.id` in the legacy public schema.
    Legacy(&'a str),
    /// `kawave_control.identities.identity_id`.
    Managed(&'a str),
}

impl FactorOwner<'_> {
    // Table and column names are fixed literals; only the key is bound.
    fn table(&self) -> &'static str {
        match self {
            Self::Legacy(_) => "user_two_factor",
            Self::Managed(_) => "kawave_control.identity_two_factor",
        }
    }

    fn column(&self) -> &'static str {
        match self {
            Self::Legacy(_) => "user_id",
            Self::Managed(_) => "identity_id",
        }
    }

    fn key(&self) -> &str {
        match self {
            Self::Legacy(key) | Self::Managed(key) => key,
        }
    }

    /// The same kind of owner with another key.
    fn with_key<'b>(&self, key: &'b str) -> FactorOwner<'b> {
        match self {
            Self::Legacy(_) => FactorOwner::Legacy(key),
            Self::Managed(_) => FactorOwner::Managed(key),
        }
    }

    /// What a sealed secret is bound to, so one copied to another person's
    /// row does not open.
    fn bound_to(&self) -> String {
        match self {
            Self::Legacy(key) => format!("user:{key}"),
            Self::Managed(key) => format!("identity:{key}"),
        }
    }

    /// `secret` as it is saved: sealed when there is a key.
    fn sealed_form(self, key: SealKey, secret: &str) -> Result<String, AppError> {
        match key {
            None => Ok(secret.to_string()),
            Some(key) => {
                let sealed = seal_secret(&key, &self.bound_to(), secret)?;
                Ok(format!("{SEALED_PREFIX}{sealed}"))
            }
        }
    }

    /// The secret behind a saved value, sealed or not.
    fn read_saved(self, key: SealKey, saved: String) -> Result<String, AppError> {
        let Some(sealed) = saved.strip_prefix(SEALED_PREFIX) else {
            return Ok(saved);
        };
        let Some(key) = key else {
            tracing::error!("a two-factor secret is sealed but {KEY_ENV} is not set");
            return Err(AppError::internal());
        };
        open_secret(&key, &self.bound_to(), sealed)
    }
}

#[derive(Debug, Serialize)]
pub struct TwoFactorStatus {
    pub enabled: bool,
    /// Unused recovery codes left; 0 when two-factor is off.
    pub recovery_codes_left: i32,
}

#[derive(Debug, Serialize)]
pub struct TwoFactorSetup {
    /// Base32 secret for manual entry in an authenticator app.
    pub secret: String,
    /// `otpauth://` link the setup dialog shows as a QR code.
    pub otpauth_uri: String,
}

#[derive(Debug, Serialize)]
pub struct TwoFactorEnabled {
    /// Shown once; only their hashes are stored.
    pub recovery_codes: Vec<String>,
}

pub fn two_factor_required() -> AppError {
    AppError::new(
        StatusCode::UNAUTHORIZED,
        "two_factor_required",
        "Enter the 6-digit code from your authenticator app.",
    )
}

pub fn two_factor_invalid() -> AppError {
    AppError::new(
        StatusCode::UNAUTHORIZED,
        "two_factor_invalid",
        "That code did not work. Check your authenticator app and try again.",
    )
}

pub fn two_factor_locked() -> AppError {
    AppError::new(
        StatusCode::TOO_MANY_REQUESTS,
        "two_factor_locked",
        "Too many wrong codes. Wait 15 minutes and try again.",
    )
}

fn already_enabled() -> AppError {
    AppError::new(
        StatusCode::CONFLICT,
        "two_factor_enabled",
        "Two-factor sign-in is already on.",
    )
}

pub(crate) fn not_enabled() -> AppError {
    AppError::new(
        StatusCode::CONFLICT,
        "two_factor_not_enabled",
        "Two-factor sign-in is not on.",
    )
}

pub(crate) fn setup_missing() -> AppError {
    AppError::new(
        StatusCode::CONFLICT,
        "two_factor_setup_missing",
        "Start two-factor setup again.",
    )
}

pub(crate) fn random_bytes<const N: usize>() -> [u8; N] {
    let mut bytes = [0u8; N];
    SysRng.try_fill_bytes(&mut bytes).expect("os rng");
    bytes
}

/// RFC 4648 base32 without padding.
pub(crate) fn base32_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(5) * 8);
    let mut buffer: u32 = 0;
    let mut bits = 0u32;
    for &byte in bytes {
        buffer = (buffer << 8) | u32::from(byte);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(BASE32_ALPHABET[((buffer >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(BASE32_ALPHABET[((buffer << (5 - bits)) & 31) as usize] as char);
    }
    out
}

fn base32_decode(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() * 5 / 8);
    let mut buffer: u32 = 0;
    let mut bits = 0u32;
    for ch in text.bytes() {
        let value = BASE32_ALPHABET.iter().position(|&c| c == ch)? as u32;
        buffer = (buffer << 5) | value;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push(((buffer >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

/// HOTP (RFC 4226) value for one counter.
fn hotp(key: &[u8], counter: u64) -> u32 {
    let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, key);
    let tag = hmac::sign(&key, &counter.to_be_bytes());
    let digest = tag.as_ref();
    let offset = (digest[digest.len() - 1] & 0x0f) as usize;
    let binary = (u32::from(digest[offset] & 0x7f) << 24)
        | (u32::from(digest[offset + 1]) << 16)
        | (u32::from(digest[offset + 2]) << 8)
        | u32::from(digest[offset + 3]);
    binary % 10u32.pow(CODE_DIGITS)
}

/// The step a 6-digit code matches within the drift window, if any.
pub(crate) fn matching_step(secret: &str, code: &str, now_unix: i64) -> Option<i64> {
    let key = base32_decode(secret)?;
    let wanted: u32 = code.parse().ok()?;
    let current = now_unix.div_euclid(STEP_SECONDS);
    // Every step is computed so timing does not reveal which one matched.
    let mut found = None;
    for step in (current - DRIFT_STEPS)..=(current + DRIFT_STEPS) {
        if step >= 0 && hotp(&key, step as u64) == wanted && found.is_none() {
            found = Some(step);
        }
    }
    found
}

/// The app code `steps_ahead` steps from now, for live tests that sign in.
#[cfg(test)]
pub(crate) fn app_code_for_tests(secret: &str, steps_ahead: i64) -> String {
    let key = base32_decode(secret).expect("test secret");
    let step = now_unix().div_euclid(STEP_SECONDS) + steps_ahead;
    format!("{:06}", hotp(&key, step as u64))
}

/// A typed code: six digits are an app code, anything else a recovery code.
pub(crate) enum TypedCode {
    App(String),
    Recovery(String),
}

pub(crate) fn parse_code(raw: &str) -> Option<TypedCode> {
    let compact: String = raw
        .chars()
        .filter(|ch| !ch.is_whitespace() && *ch != '-')
        .collect::<String>()
        .to_ascii_uppercase();
    if compact.len() == CODE_DIGITS as usize && compact.bytes().all(|b| b.is_ascii_digit()) {
        return Some(TypedCode::App(compact));
    }
    if compact.len() == RECOVERY_CODE_CHARS && compact.bytes().all(|b| BASE32_ALPHABET.contains(&b))
    {
        return Some(TypedCode::Recovery(compact));
    }
    None
}

pub(crate) fn recovery_hash(compact: &str) -> String {
    hex::encode(Sha256::digest(compact.as_bytes()))
}

/// Ten fresh recovery codes, shown as `XXXXX-XXXXX`.
pub(crate) fn new_recovery_codes() -> (Vec<String>, Vec<String>) {
    let mut shown = Vec::with_capacity(RECOVERY_CODE_COUNT);
    let mut hashes = Vec::with_capacity(RECOVERY_CODE_COUNT);
    for _ in 0..RECOVERY_CODE_COUNT {
        let compact: String = base32_encode(&random_bytes::<7>())
            .chars()
            .take(RECOVERY_CODE_CHARS)
            .collect();
        hashes.push(recovery_hash(&compact));
        shown.push(format!("{}-{}", &compact[..5], &compact[5..]));
    }
    (shown, hashes)
}

fn percent_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~@".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn otpauth_uri(secret: &str, account: &str) -> String {
    otpauth_uri_for(ISSUER, secret, account)
}

/// The `otpauth://` link for an issuer; the Console names its own so its
/// entry stands apart from a shop account in the same app.
pub(crate) fn otpauth_uri_for(issuer: &str, secret: &str, account: &str) -> String {
    format!(
        "otpauth://totp/{}:{}?secret={secret}&issuer={}&algorithm=SHA1&digits={CODE_DIGITS}&period={STEP_SECONDS}",
        percent_encode(issuer),
        percent_encode(account),
        percent_encode(issuer),
    )
}

pub(crate) fn now_unix() -> i64 {
    chrono::Utc::now().timestamp()
}

pub async fn status(pool: &PgPool, owner: FactorOwner<'_>) -> Result<TwoFactorStatus, AppError> {
    let sql = format!(
        "SELECT cardinality(recovery_hashes) FROM {} WHERE {} = $1 AND enabled_at IS NOT NULL",
        owner.table(),
        owner.column()
    );
    let left: Option<i32> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(owner.key())
        .fetch_optional(pool)
        .await?;
    Ok(TwoFactorStatus {
        enabled: left.is_some(),
        recovery_codes_left: left.unwrap_or(0),
    })
}

/// Starts (or restarts) setup with a fresh secret. Refused while on.
pub async fn begin_setup(
    tx: &mut Transaction<'_, Postgres>,
    owner: FactorOwner<'_>,
    key: SealKey,
    account_label: &str,
) -> Result<TwoFactorSetup, AppError> {
    let secret = base32_encode(&random_bytes::<SECRET_BYTES>());
    let sql = format!(
        "INSERT INTO {table} ({column}, secret) VALUES ($1, $2)
         ON CONFLICT ({column}) DO UPDATE
             SET secret = EXCLUDED.secret, last_step = NULL, recovery_hashes = '{{}}',
                 failed_attempts = 0, locked_until = NULL, created_at = now()
             WHERE {table}.enabled_at IS NULL
         RETURNING 1",
        table = owner.table(),
        column = owner.column()
    );
    let written: Option<i32> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(owner.key())
        .bind(owner.sealed_form(key, &secret)?)
        .fetch_optional(&mut **tx)
        .await?;
    if written.is_none() {
        return Err(already_enabled());
    }
    Ok(TwoFactorSetup {
        otpauth_uri: otpauth_uri(&secret, account_label),
        secret,
    })
}

/// Turns two-factor on once a code proves the app holds the setup secret.
pub async fn enable(
    tx: &mut Transaction<'_, Postgres>,
    owner: FactorOwner<'_>,
    key: SealKey,
    code: &str,
) -> Result<TwoFactorEnabled, AppError> {
    let sql = format!(
        "SELECT secret, enabled_at IS NOT NULL FROM {} WHERE {} = $1 FOR UPDATE",
        owner.table(),
        owner.column()
    );
    let row: Option<(String, bool)> = sqlx::query_as(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(owner.key())
        .fetch_optional(&mut **tx)
        .await?;
    let secret = match row {
        None => return Err(setup_missing()),
        Some((_, true)) => return Err(already_enabled()),
        Some((saved, false)) => owner.read_saved(key, saved)?,
    };
    let Some(TypedCode::App(digits)) = parse_code(code) else {
        return Err(two_factor_invalid());
    };
    let step = matching_step(&secret, &digits, now_unix()).ok_or_else(two_factor_invalid)?;
    let (shown, hashes) = new_recovery_codes();
    let sql = format!(
        "UPDATE {} SET enabled_at = now(), last_step = $2, recovery_hashes = $3 WHERE {} = $1",
        owner.table(),
        owner.column()
    );
    sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(owner.key())
        .bind(step)
        .bind(&hashes)
        .execute(&mut **tx)
        .await?;
    Ok(TwoFactorEnabled {
        recovery_codes: shown,
    })
}

/// Turns two-factor off; needs a current app code or a recovery code.
/// `pool` counts a wrong code outside `tx`, which the caller rolls back.
pub async fn disable(
    pool: &PgPool,
    tx: &mut Transaction<'_, Postgres>,
    owner: FactorOwner<'_>,
    key: SealKey,
    code: &str,
) -> Result<(), AppError> {
    let checked = consume_code(tx, owner, key, code).await?;
    accept(pool, owner, checked).await?;
    let sql = format!(
        "DELETE FROM {} WHERE {} = $1",
        owner.table(),
        owner.column()
    );
    sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(owner.key())
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Replaces the recovery codes; needs a current app code or a recovery code.
/// `pool` counts a wrong code outside `tx`, which the caller rolls back.
pub async fn regenerate_recovery_codes(
    pool: &PgPool,
    tx: &mut Transaction<'_, Postgres>,
    owner: FactorOwner<'_>,
    key: SealKey,
    code: &str,
) -> Result<TwoFactorEnabled, AppError> {
    let checked = consume_code(tx, owner, key, code).await?;
    accept(pool, owner, checked).await?;
    let (shown, hashes) = new_recovery_codes();
    let sql = format!(
        "UPDATE {} SET recovery_hashes = $2 WHERE {} = $1",
        owner.table(),
        owner.column()
    );
    sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(owner.key())
        .bind(&hashes)
        .execute(&mut **tx)
        .await?;
    Ok(TwoFactorEnabled {
        recovery_codes: shown,
    })
}

/// Sign-in gate, called after the password matched and before any session
/// is issued. Off: passes. On without a code: `two_factor_required`. A
/// wrong or reused code: `two_factor_invalid`, and the fifth in a row locks
/// the factor (`two_factor_locked`). The caller's login throttle already
/// counted the attempt and is cleared only on full success.
pub async fn check_sign_in(
    pool: &PgPool,
    owner: FactorOwner<'_>,
    key: SealKey,
    code: Option<&str>,
) -> Result<(), AppError> {
    let sql = format!(
        "SELECT 1 FROM {} WHERE {} = $1 AND enabled_at IS NOT NULL",
        owner.table(),
        owner.column()
    );
    let enabled: Option<i32> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(owner.key())
        .fetch_optional(pool)
        .await?;
    if enabled.is_none() {
        return Ok(());
    }
    let code = code.map(str::trim).filter(|code| !code.is_empty());
    let Some(code) = code else {
        return Err(two_factor_required());
    };
    let checked = {
        let mut conn = pool.acquire().await?;
        consume_code(&mut conn, owner, key, code).await?
    };
    match checked {
        Checked::Off => Ok(()),
        other => accept(pool, owner, other).await,
    }
}

/// Seal every secret saved before the key was set; run at startup. Returns
/// how many it sealed; the key in `kind` is not read. A row changed meanwhile is left for the next start.
pub async fn seal_saved_secrets(
    pool: &PgPool,
    kind: FactorOwner<'_>,
    key: [u8; 32],
) -> Result<u64, AppError> {
    let read = format!(
        "SELECT {column}, secret FROM {} WHERE secret NOT LIKE 'v1:%'",
        kind.table(),
        column = kind.column()
    );
    let rows: Vec<(String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(read.as_str()))
        .fetch_all(pool)
        .await?;
    let write = format!(
        "UPDATE {} SET secret = $3 WHERE {} = $1 AND secret = $2",
        kind.table(),
        kind.column()
    );
    let mut sealed = 0;
    for (id, secret) in rows {
        sealed += sqlx::query(sqlx::AssertSqlSafe(write.as_str()))
            .bind(&id)
            .bind(&secret)
            .bind(kind.with_key(&id).sealed_form(Some(key), &secret)?)
            .execute(pool)
            .await?
            .rows_affected();
    }
    Ok(sealed)
}

/// What one typed code did.
enum Checked {
    Off,
    Locked,
    Wrong,
    Used,
}

/// Maps a check to the request's answer and counts a wrong code on `pool`,
/// committed on its own. The caller's transaction holds no lock on the row
/// here: the check reads it and only a matching code updates it.
async fn accept(pool: &PgPool, owner: FactorOwner<'_>, checked: Checked) -> Result<(), AppError> {
    match checked {
        Checked::Used => Ok(()),
        Checked::Off => Err(not_enabled()),
        Checked::Locked => Err(two_factor_locked()),
        Checked::Wrong => {
            let sql = format!(
                "UPDATE {} SET
                     failed_attempts = CASE WHEN failed_attempts + 1 >= $2 THEN 0
                                            ELSE failed_attempts + 1 END,
                     locked_until = CASE WHEN failed_attempts + 1 >= $2
                                         THEN now() + make_interval(mins => $3)
                                         ELSE locked_until END
                 WHERE {} = $1 AND enabled_at IS NOT NULL
                 RETURNING locked_until > now()",
                owner.table(),
                owner.column()
            );
            let locked: Option<Option<bool>> =
                sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
                    .bind(owner.key())
                    .bind(MAX_FAILED_ATTEMPTS)
                    .bind(LOCK_MINUTES)
                    .fetch_optional(pool)
                    .await?;
            if locked.flatten() == Some(true) {
                Err(two_factor_locked())
            } else {
                Err(two_factor_invalid())
            }
        }
    }
}

/// Uses one code atomically: an app code records its step (a code at or
/// before the last used step is refused), a recovery code is removed, and
/// a good code clears the wrong-code count. Nothing is tried while locked.
async fn consume_code(
    conn: &mut sqlx::PgConnection,
    owner: FactorOwner<'_>,
    key: SealKey,
    code: &str,
) -> Result<Checked, AppError> {
    let sql = format!(
        "SELECT secret, COALESCE(locked_until > now(), FALSE)
         FROM {} WHERE {} = $1 AND enabled_at IS NOT NULL",
        owner.table(),
        owner.column()
    );
    let row: Option<(String, bool)> = sqlx::query_as(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(owner.key())
        .fetch_optional(&mut *conn)
        .await?;
    let secret = match row {
        None => return Ok(Checked::Off),
        Some((_, true)) => return Ok(Checked::Locked),
        Some((saved, false)) => owner.read_saved(key, saved)?,
    };
    let used = match parse_code(code) {
        Some(TypedCode::App(digits)) => {
            let Some(step) = matching_step(&secret, &digits, now_unix()) else {
                return Ok(Checked::Wrong);
            };
            let sql = format!(
                "UPDATE {} SET last_step = $2, failed_attempts = 0, locked_until = NULL
                 WHERE {} = $1 AND enabled_at IS NOT NULL
                   AND (last_step IS NULL OR last_step < $2)
                   AND (locked_until IS NULL OR locked_until <= now())
                 RETURNING 1",
                owner.table(),
                owner.column()
            );
            sqlx::query_scalar::<_, i32>(sqlx::AssertSqlSafe(sql.as_str()))
                .bind(owner.key())
                .bind(step)
                .fetch_optional(&mut *conn)
                .await?
        }
        Some(TypedCode::Recovery(compact)) => {
            let sql = format!(
                "UPDATE {} SET recovery_hashes = array_remove(recovery_hashes, $2),
                         failed_attempts = 0, locked_until = NULL
                 WHERE {} = $1 AND enabled_at IS NOT NULL AND $2 = ANY(recovery_hashes)
                   AND (locked_until IS NULL OR locked_until <= now())
                 RETURNING 1",
                owner.table(),
                owner.column()
            );
            sqlx::query_scalar::<_, i32>(sqlx::AssertSqlSafe(sql.as_str()))
                .bind(owner.key())
                .bind(recovery_hash(&compact))
                .fetch_optional(&mut *conn)
                .await?
        }
        None => None,
    };
    Ok(if used.is_some() {
        Checked::Used
    } else {
        Checked::Wrong
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// RFC 6238 appendix B, SHA-1 seed "12345678901234567890".
    const RFC_SECRET: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

    #[test]
    fn base32_round_trips_and_matches_rfc_secret() {
        assert_eq!(base32_encode(b"12345678901234567890"), RFC_SECRET);
        assert_eq!(
            base32_decode(RFC_SECRET).as_deref(),
            Some(&b"12345678901234567890"[..])
        );
        assert_eq!(base32_encode(&random_bytes::<SECRET_BYTES>()).len(), 32);
    }

    #[test]
    fn totp_matches_rfc_6238_vectors() {
        // 8-digit vectors truncated to 6 digits.
        for (time, expected) in [
            (59, "287082"),
            (1_111_111_109, "081804"),
            (1_234_567_890, "005924"),
            (2_000_000_000, "279037"),
        ] {
            let step = time / STEP_SECONDS;
            assert_eq!(matching_step(RFC_SECRET, expected, time), Some(step));
        }
    }

    #[test]
    fn totp_accepts_one_step_of_drift_only() {
        let time = 1_111_111_109;
        let key = base32_decode(RFC_SECRET).unwrap();
        let step = time / STEP_SECONDS;
        let next = format!("{:06}", hotp(&key, (step + 1) as u64));
        let far = format!("{:06}", hotp(&key, (step + 3) as u64));
        assert_eq!(matching_step(RFC_SECRET, &next, time), Some(step + 1));
        assert_eq!(matching_step(RFC_SECRET, &far, time), None);
    }

    #[test]
    fn codes_parse_by_shape() {
        assert!(matches!(parse_code(" 123 456 "), Some(TypedCode::App(_))));
        assert!(matches!(
            parse_code("abcde-fgh23"),
            Some(TypedCode::Recovery(code)) if code == "ABCDEFGH23"
        ));
        assert!(parse_code("12345").is_none());
        assert!(parse_code("ABCDE-FGH11").is_none());
    }

    #[test]
    fn recovery_codes_are_unique_and_hash_their_compact_form() {
        let (shown, hashes) = new_recovery_codes();
        assert_eq!(shown.len(), RECOVERY_CODE_COUNT);
        let unique: std::collections::HashSet<_> = shown.iter().collect();
        assert_eq!(unique.len(), RECOVERY_CODE_COUNT);
        let Some(TypedCode::Recovery(compact)) = parse_code(&shown[0]) else {
            panic!("recovery code shape");
        };
        assert_eq!(recovery_hash(&compact), hashes[0]);
    }

    #[test]
    fn otpauth_uri_escapes_the_account() {
        let uri = otpauth_uri(RFC_SECRET, "Sara Ali <sara@example.qa>");
        assert!(
            uri.starts_with("otpauth://totp/Khanect%20Kawave:Sara%20Ali%20%3Csara@example.qa%3E?")
        );
        assert!(uri.contains("secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"));
    }
}

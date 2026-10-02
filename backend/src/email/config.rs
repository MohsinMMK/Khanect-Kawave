//! Frozen env config. Names frozen by plan; do not rename.
//!
//! - `KHANECT_EMAIL_MODE`: `disabled` | `local` | `resend`
//! - `KHANECT_PUBLIC_APP_URL`: trusted frontend origin for fragment links
//! - `KHANECT_EMAIL_FROM`: sender, e.g. `Notify <notify@mail.example>`
//! - `KHANECT_RESEND_API_KEY`: Resend key, resend mode only
//! - `KHANECT_EMAIL_OUTBOX_KEY`: base64 32 bytes, AEAD message envelopes
//! - `KHANECT_EMAIL_SPOOL_DIR`: local `.eml` capture dir, local mode only
//! - `COOKIE_SECURE`: parsed by the caller/runtime (existing name)
//!
//! Disabled initializes without any secret config but never sends.
//! Enabled modes fail closed on missing/invalid config.

use std::path::PathBuf;

use super::sanitize::{
    app_url_is_loopback, canonical_origin, validate_from_header, validate_trusted_app_url,
};

/// Sanitized config failure. Never embeds secret values.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConfigError(pub &'static str);

impl std::fmt::Display for ConfigError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

impl std::error::Error for ConfigError {}

pub fn config_error(msg: &'static str) -> ConfigError {
    ConfigError(msg)
}

/// Secret wrapper. Debug/Display redacted, no plaintext logs.
#[derive(Clone)]
pub struct SecretString(String);

impl SecretString {
    pub fn new(raw: String) -> Self {
        Self(raw)
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for SecretString {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretString([redacted])")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EmailMode {
    Disabled,
    Local,
    Resend,
}

impl EmailMode {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "disabled" => Some(Self::Disabled),
            "local" => Some(Self::Local),
            "resend" => Some(Self::Resend),
            _ => None,
        }
    }
}

pub struct EmailConfig {
    pub mode: EmailMode,
    pub public_app_url: String,
    pub from: String,
    pub resend_api_key: Option<SecretString>,
    /// Sealing key. `None` unless configured; required by enabled modes.
    pub outbox_key: Option<[u8; 32]>,
    pub spool_dir: Option<PathBuf>,
    /// Caller's real `COOKIE_SECURE` flag. Local capture needs false.
    pub cookie_secure: bool,
}

impl Clone for EmailConfig {
    fn clone(&self) -> Self {
        Self {
            mode: self.mode,
            public_app_url: self.public_app_url.clone(),
            from: self.from.clone(),
            resend_api_key: self.resend_api_key.clone(),
            outbox_key: self.outbox_key,
            spool_dir: self.spool_dir.clone(),
            cookie_secure: self.cookie_secure,
        }
    }
}

impl std::fmt::Debug for EmailConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("EmailConfig")
            .field("mode", &self.mode)
            .field("public_app_url", &redacted_app_url(&self.public_app_url))
            .field("from", &self.from)
            .field(
                "resend_api_key",
                &self.resend_api_key.as_ref().map(|_| "[redacted]"),
            )
            .field(
                "outbox_key",
                &self.outbox_key.as_ref().map(|_| "[redacted 32 bytes]"),
            )
            .field("spool_dir", &self.spool_dir)
            .field("cookie_secure", &self.cookie_secure)
            .finish()
    }
}

impl EmailConfig {
    /// Read frozen env names plus the real `COOKIE_SECURE` flag.
    /// Missing mode means disabled. Disabled never requires secrets.
    /// Returns error on malformed values, never with secrets.
    pub fn from_env() -> Result<Self, ConfigError> {
        let cookie_secure =
            crate::config::parse_cookie_secure(std::env::var("COOKIE_SECURE").ok().as_deref());
        Self::from_map(&|key| std::env::var(key).ok(), cookie_secure)
    }

    pub fn from_map(
        lookup: &dyn Fn(&str) -> Option<String>,
        cookie_secure: bool,
    ) -> Result<Self, ConfigError> {
        let mode_raw = lookup("KHANECT_EMAIL_MODE").unwrap_or("disabled".to_string());
        let mode = EmailMode::parse(&mode_raw).ok_or(ConfigError("invalid KHANECT_EMAIL_MODE"))?;
        let public_app_url = lookup("KHANECT_PUBLIC_APP_URL").unwrap_or_default();
        let from = lookup("KHANECT_EMAIL_FROM").unwrap_or_default();
        let resend_api_key = lookup("KHANECT_RESEND_API_KEY")
            .map(|raw| raw.trim().to_string())
            .filter(|clean| !clean.is_empty())
            .map(SecretString::new);
        let outbox_key = match lookup("KHANECT_EMAIL_OUTBOX_KEY") {
            None => None,
            Some(raw) if raw.trim().is_empty() => None,
            Some(raw) => Some(decode_outbox_key(&raw)?),
        };
        let spool_dir = lookup("KHANECT_EMAIL_SPOOL_DIR")
            .map(|raw| raw.trim().to_string())
            .filter(|clean| !clean.is_empty())
            .map(PathBuf::from);
        Ok(Self {
            mode,
            public_app_url,
            from,
            resend_api_key,
            outbox_key,
            spool_dir,
            cookie_secure,
        })
    }

    /// Init gate. Disabled always initializes (no secrets needed).
    /// Enabled modes fail closed on missing/invalid config.
    pub fn validate(&self) -> Result<(), ConfigError> {
        if self.mode == EmailMode::Disabled {
            return Ok(());
        }
        validate_trusted_app_url(&self.public_app_url).map_err(|_| {
            ConfigError("invalid KHANECT_PUBLIC_APP_URL (loopback http or https only)")
        })?;
        validate_from_header(&self.from).map_err(|_| ConfigError("invalid KHANECT_EMAIL_FROM"))?;
        if self.outbox_key.is_none() {
            return Err(ConfigError("missing KHANECT_EMAIL_OUTBOX_KEY"));
        }
        match self.mode {
            EmailMode::Disabled => Ok(()),
            EmailMode::Local => {
                if self.cookie_secure {
                    return Err(ConfigError("local capture needs COOKIE_SECURE=false"));
                }
                if !app_url_is_loopback(&self.public_app_url) {
                    return Err(ConfigError("local capture needs loopback PUBLIC_APP_URL"));
                }
                match &self.spool_dir {
                    Some(dir) if !dir.as_os_str().is_empty() => Ok(()),
                    _ => Err(ConfigError("missing KHANECT_EMAIL_SPOOL_DIR")),
                }
            }
            EmailMode::Resend => {
                if self
                    .resend_api_key
                    .as_ref()
                    .is_none_or(|key| key.expose().trim().is_empty())
                {
                    return Err(ConfigError("missing KHANECT_RESEND_API_KEY"));
                }
                Ok(())
            }
        }
    }

    /// Sealing key or fail-closed error for enqueue/drain wiring.
    pub fn require_key(&self) -> Result<[u8; 32], ConfigError> {
        self.outbox_key
            .ok_or(ConfigError("missing KHANECT_EMAIL_OUTBOX_KEY"))
    }

    /// True only for a validated enabled mode; never claim sent otherwise.
    pub fn can_send(&self) -> bool {
        self.mode != EmailMode::Disabled && self.validate().is_ok()
    }
}

/// Canonical origin for display, or a fixed placeholder. Never prints
/// the configured value: while invalid it may carry userinfo, paths or
/// secrets (validation rejects those before any use).
pub fn redacted_app_url(raw: &str) -> String {
    canonical_origin(raw).unwrap_or_else(|_| "[invalid app url]".to_string())
}

fn decode_outbox_key(raw: &str) -> Result<[u8; 32], ConfigError> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw.trim())
        .map_err(|_| ConfigError("invalid KHANECT_EMAIL_OUTBOX_KEY (base64)"))?;
    if bytes.len() != 32 {
        return Err(ConfigError(
            "invalid KHANECT_EMAIL_OUTBOX_KEY (need 32 bytes)",
        ));
    }
    let mut key = [0u8; 32];
    key.copy_from_slice(&bytes);
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn cfg(pairs: &[(&str, &str)], cookie_secure: bool) -> Result<EmailConfig, ConfigError> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
            .collect();
        EmailConfig::from_map(&|key| map.get(key).cloned(), cookie_secure)
    }

    fn valid_key() -> String {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD.encode([7u8; 32])
    }

    #[test]
    fn disabled_initializes_without_secrets_and_never_sends() {
        // No key, no from, no URL: init succeeds, send stays impossible.
        let config = cfg(&[], false).unwrap();
        assert_eq!(config.mode, EmailMode::Disabled);
        assert!(config.validate().is_ok());
        assert!(!config.can_send());
        assert!(config.require_key().is_err());
    }

    #[test]
    fn bad_mode_rejected_without_secrets() {
        let err = cfg(&[("KHANECT_EMAIL_MODE", "smtp")], false).unwrap_err();
        assert_eq!(err.0, "invalid KHANECT_EMAIL_MODE");
        assert!(!format!("{err:?}").contains("smtp-key"));
    }

    #[test]
    fn short_outbox_key_rejected() {
        let err = cfg(
            &[
                ("KHANECT_EMAIL_MODE", "resend"),
                ("KHANECT_EMAIL_OUTBOX_KEY", "aGk="),
            ],
            false,
        )
        .unwrap_err();
        assert!(err.0.contains("32 bytes"));
    }

    #[test]
    fn secret_debug_redacted() {
        let secret = SecretString::new("re_test_key_value".to_string());
        assert!(!format!("{secret:?}").contains("re_test"));
        let key = valid_key();
        let config = cfg(
            &[
                ("KHANECT_EMAIL_MODE", "resend"),
                ("KHANECT_PUBLIC_APP_URL", "https://app.example"),
                ("KHANECT_EMAIL_FROM", "notify@app.example"),
                ("KHANECT_RESEND_API_KEY", "re_test_key_value"),
                ("KHANECT_EMAIL_OUTBOX_KEY", &key),
            ],
            false,
        )
        .unwrap();
        let rendered = format!("{config:?}");
        assert!(!rendered.contains("re_test_key_value"));
        // Raw key bytes must not appear (base64 or debug form).
        assert!(!rendered.contains(&key));
    }

    #[test]
    fn resend_without_key_fails_closed() {
        let key = valid_key();
        let config = cfg(
            &[
                ("KHANECT_EMAIL_MODE", "resend"),
                ("KHANECT_PUBLIC_APP_URL", "https://app.example"),
                ("KHANECT_EMAIL_FROM", "notify@app.example"),
                ("KHANECT_EMAIL_OUTBOX_KEY", &key),
            ],
            false,
        )
        .unwrap();
        assert!(config.validate().is_err());
        assert!(!config.can_send());
    }

    #[test]
    fn resend_valid_passes() {
        let key = valid_key();
        let config = cfg(
            &[
                ("KHANECT_EMAIL_MODE", "resend"),
                ("KHANECT_PUBLIC_APP_URL", "https://app.example"),
                ("KHANECT_EMAIL_FROM", "notify@app.example"),
                ("KHANECT_RESEND_API_KEY", "re_test"),
                ("KHANECT_EMAIL_OUTBOX_KEY", &key),
            ],
            true,
        )
        .unwrap();
        assert!(config.can_send());
    }

    #[test]
    fn local_rejects_non_loopback_and_secure_cookie() {
        let key = valid_key();
        let remote = cfg(
            &[
                ("KHANECT_EMAIL_MODE", "local"),
                ("KHANECT_PUBLIC_APP_URL", "https://app.example"),
                ("KHANECT_EMAIL_FROM", "notify@app.example"),
                ("KHANECT_EMAIL_OUTBOX_KEY", &key),
                ("KHANECT_EMAIL_SPOOL_DIR", "/tmp/spool"),
            ],
            false,
        )
        .unwrap();
        assert!(!remote.can_send());

        let secure = cfg(
            &[
                ("KHANECT_EMAIL_MODE", "local"),
                ("KHANECT_PUBLIC_APP_URL", "http://127.0.0.1:5173"),
                ("KHANECT_EMAIL_FROM", "notify@app.example"),
                ("KHANECT_EMAIL_OUTBOX_KEY", &key),
                ("KHANECT_EMAIL_SPOOL_DIR", "/tmp/spool"),
            ],
            true,
        )
        .unwrap();
        assert!(!secure.can_send());

        let missing_dir = cfg(
            &[
                ("KHANECT_EMAIL_MODE", "local"),
                ("KHANECT_PUBLIC_APP_URL", "http://127.0.0.1:5173"),
                ("KHANECT_EMAIL_FROM", "notify@app.example"),
                ("KHANECT_EMAIL_OUTBOX_KEY", &key),
            ],
            false,
        )
        .unwrap();
        assert!(!missing_dir.can_send());
    }

    #[test]
    fn local_loopback_passes_with_real_flag() {
        // Caller passes the real COOKIE_SECURE value through from_map.
        let key = valid_key();
        let config = cfg(
            &[
                ("KHANECT_EMAIL_MODE", "local"),
                ("KHANECT_PUBLIC_APP_URL", "http://127.0.0.1:5173"),
                ("KHANECT_EMAIL_FROM", "notify@app.example"),
                ("KHANECT_EMAIL_OUTBOX_KEY", &key),
                ("KHANECT_EMAIL_SPOOL_DIR", "/tmp/spool"),
            ],
            crate::config::parse_cookie_secure(Some("false")),
        )
        .unwrap();
        assert!(config.can_send());
        assert!(config.require_key().is_ok());
    }

    #[test]
    fn deceptive_app_url_rejected_and_never_printed() {
        // P1 repro pair: userinfo-smuggled remote host fails closed in
        // every enabled mode, and Debug never prints the raw value.
        let key = valid_key();
        let evil = "http://localhost:5173@evil.example";
        for mode in ["local", "resend"] {
            let config = cfg(
                &[
                    ("KHANECT_EMAIL_MODE", mode),
                    ("KHANECT_PUBLIC_APP_URL", evil),
                    ("KHANECT_EMAIL_FROM", "notify@app.example"),
                    ("KHANECT_EMAIL_OUTBOX_KEY", &key),
                    ("KHANECT_EMAIL_SPOOL_DIR", "/tmp/spool"),
                    ("KHANECT_RESEND_API_KEY", "re_test"),
                ],
                false,
            )
            .unwrap();
            assert!(config.validate().is_err(), "{mode}");
            assert!(!config.can_send(), "{mode}");
            let rendered = format!("{config:?}");
            assert!(!rendered.contains("evil.example"), "{rendered}");
            assert!(!rendered.contains(evil), "{rendered}");
        }
        assert_eq!(redacted_app_url(evil), "[invalid app url]");
        assert_eq!(
            redacted_app_url("https://app.example/"),
            "https://app.example"
        );
    }
}

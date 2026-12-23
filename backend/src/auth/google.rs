//! Sign in with Google: OpenID Connect authorization code flow with PKCE.
//!
//! One browser round trip is one `oidc_flows` row. The browser holds a
//! binding cookie (`khanect_oauth`); the row stores only hashes of the
//! `state` and of that cookie. The PKCE verifier is derived from both raw
//! values, so a leaked authorization URL or callback query alone cannot
//! redeem the code. ID tokens are checked by hand (RS256 against Google's
//! published keys) so no JWT crate is needed.
//!
//! Google accounts are found only by subject (`sub`), never by email. See
//! `docs/specs/platform.md` for the email authority rule and the Google
//! confirmation guarantee.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Transaction};
use subtle::ConstantTimeEq;

use crate::auth::session::{hash_token, random_token};
use crate::email::SecretString;
use crate::error::AppError;
use crate::ids::new_id;

/// Browser-binding cookie, scoped to the Google routes.
pub const BINDING_COOKIE: &str = "khanect_oauth";
pub const BINDING_COOKIE_PATH: &str = "/api/auth/google";
pub const BINDING_COOKIE_MAX_AGE_SECS: i64 = 3600;
pub const CALLBACK_PATH: &str = "/api/auth/google/callback";
/// A flow must come back from Google within this time.
pub const FLOW_TTL_SECS: i64 = 600;
/// A verified Google confirmation is usable this long, once.
pub const CONFIRM_WINDOW_SECS: i64 = 300;
/// A session issued by a Google sign-in, sign-up or invite may create its
/// first password without another Google round trip for this long.
pub const FRESH_SIGN_IN_WINDOW_SECS: i64 = 600;

const CLOCK_SKEW_SECS: i64 = 120;
/// ID tokens come straight from the code exchange, so `iat` is fresh.
const MAX_TOKEN_AGE_SECS: i64 = CONFIRM_WINDOW_SECS;
const MAX_RESPONSE_BYTES: usize = 64 * 1024;
const MAX_ID_TOKEN_BYTES: usize = 16 * 1024;
const JWKS_MIN_REFETCH: Duration = Duration::from_secs(30);
/// How long a failed key fetch is trusted before Google is called again.
const JWKS_FAILURE_BACKOFF: Duration = Duration::from_secs(5);
const JWKS_DEFAULT_TTL: Duration = Duration::from_secs(3600);
const JWKS_MAX_TTL: Duration = Duration::from_secs(24 * 3600);
const PURGE_BATCH: i64 = 500;

const AUTHORIZATION_ENDPOINT: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
const JWKS_ENDPOINT: &str = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS: [&str; 2] = ["https://accounts.google.com", "accounts.google.com"];
const AUTHORITATIVE_DOMAINS: [&str; 2] = ["gmail.com", "googlemail.com"];

/// Why a browser went to Google.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Purpose {
    SignIn,
    SignUp,
    Invite,
    Link,
    Confirm,
}

impl Purpose {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::SignIn => "sign_in",
            Self::SignUp => "sign_up",
            Self::Invite => "invite",
            Self::Link => "link",
            Self::Confirm => "confirm",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "sign_in" => Some(Self::SignIn),
            "sign_up" => Some(Self::SignUp),
            "invite" => Some(Self::Invite),
            "link" => Some(Self::Link),
            "confirm" => Some(Self::Confirm),
            _ => None,
        }
    }

    /// Link and confirm run in a popup from a signed-in page.
    pub fn is_popup(self) -> bool {
        matches!(self, Self::Link | Self::Confirm)
    }
}

/// Fixed failure codes the callback puts in `?google=`. The frontend maps
/// each one to plain words; nothing else ever reaches the URL.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    Cancelled,
    Expired,
    NoAccount,
    SignupClosed,
    /// The email's domain is blocked from signing up (Console settings).
    EmailBlocked,
    EmailMismatch,
    LinkRequired,
    AlreadyLinked,
    /// The person's only shop is paused or closed (Console); Google worked.
    ShopSuspended,
    Unavailable,
}

impl Failure {
    pub fn code(self) -> &'static str {
        match self {
            Self::Cancelled => "cancelled",
            Self::Expired => "expired",
            Self::NoAccount => "no_account",
            Self::SignupClosed => "signup_closed",
            Self::EmailBlocked => "email_blocked",
            Self::EmailMismatch => "email_mismatch",
            Self::LinkRequired => "link_required",
            Self::AlreadyLinked => "already_linked",
            Self::ShopSuspended => "shop_suspended",
            Self::Unavailable => "unavailable",
        }
    }
}

/// Sanitized Google configuration failure; never carries secret values.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GoogleConfigError(pub &'static str);

impl std::fmt::Display for GoogleConfigError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

/// Validated Google client. Cheap to clone; the key cache is shared.
#[derive(Clone)]
pub struct GoogleConfig {
    inner: Arc<GoogleClient>,
}

struct GoogleClient {
    client_id: String,
    client_secret: SecretString,
    app_origin: String,
    redirect_uri: String,
    token_endpoint: String,
    jwks_endpoint: String,
    http: reqwest::Client,
    /// Key cache. Held only to read or replace the set, never across a
    /// network call, so sign-ins with known keys never wait on Google.
    jwks: tokio::sync::Mutex<Option<JwksCache>>,
    /// One key fetch at a time (AUTH-3): waiters re-read the cache the
    /// first fetch filled instead of calling Google again. It also keeps
    /// when the last fetch failed, so waiters behind a failed fetch do not
    /// each call Google again in turn.
    jwks_fetch: tokio::sync::Mutex<Option<Instant>>,
}

impl std::fmt::Debug for GoogleConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GoogleConfig")
            .field("client_id", &self.inner.client_id)
            .field("client_secret", &"[redacted]")
            .field("redirect_uri", &self.inner.redirect_uri)
            .finish()
    }
}

impl GoogleConfig {
    /// `Ok(None)` when neither Google variable is set (Google off).
    /// Partial or malformed settings are an error, and the caller turns
    /// Google off with a startup warning.
    pub fn from_map(
        lookup: &dyn Fn(&str) -> Option<String>,
    ) -> Result<Option<Self>, GoogleConfigError> {
        let client_id = lookup("KHANECT_GOOGLE_CLIENT_ID")
            .map(|raw| raw.trim().to_string())
            .filter(|clean| !clean.is_empty());
        let client_secret = lookup("KHANECT_GOOGLE_CLIENT_SECRET")
            .map(|raw| raw.trim().to_string())
            .filter(|clean| !clean.is_empty());
        let (client_id, client_secret) = match (client_id, client_secret) {
            (None, None) => return Ok(None),
            (Some(id), Some(secret)) => (id, secret),
            (None, Some(_)) => return Err(GoogleConfigError("missing KHANECT_GOOGLE_CLIENT_ID")),
            (Some(_), None) => {
                return Err(GoogleConfigError("missing KHANECT_GOOGLE_CLIENT_SECRET"));
            }
        };
        if client_id.len() > 200
            || !client_id.bytes().all(|byte| byte.is_ascii_graphic())
            || !client_id.ends_with(".apps.googleusercontent.com")
        {
            return Err(GoogleConfigError("invalid KHANECT_GOOGLE_CLIENT_ID"));
        }
        if client_secret.len() > 200 || !client_secret.bytes().all(|byte| byte.is_ascii_graphic()) {
            return Err(GoogleConfigError("invalid KHANECT_GOOGLE_CLIENT_SECRET"));
        }
        let app_url = lookup("KHANECT_PUBLIC_APP_URL").unwrap_or_default();
        let app_origin = crate::email::canonical_origin(&app_url).map_err(|_| {
            GoogleConfigError(
                "Google sign-in needs KHANECT_PUBLIC_APP_URL (loopback http or https)",
            )
        })?;
        let http = crate::outbound::bounded_client(true)
            .map_err(|_| GoogleConfigError("http client failed"))?;
        Ok(Some(Self {
            inner: Arc::new(GoogleClient {
                redirect_uri: format!("{app_origin}{CALLBACK_PATH}"),
                client_id,
                client_secret: SecretString::new(client_secret),
                app_origin,
                token_endpoint: TOKEN_ENDPOINT.to_string(),
                jwks_endpoint: JWKS_ENDPOINT.to_string(),
                http,
                jwks: tokio::sync::Mutex::new(None),
                jwks_fetch: tokio::sync::Mutex::new(None),
            }),
        }))
    }

    pub fn from_env() -> Result<Option<Self>, GoogleConfigError> {
        Self::from_map(&|key| std::env::var(key).ok())
    }

    /// Test-only: point the token and key endpoints at a loopback mock.
    #[cfg(test)]
    pub fn with_endpoints(&self, token_endpoint: String, jwks_endpoint: String) -> Self {
        for endpoint in [&token_endpoint, &jwks_endpoint] {
            let url = reqwest::Url::parse(endpoint).expect("mock endpoint parses");
            assert!(
                url.scheme() == "http" && crate::email::parsed_url_is_loopback(&url),
                "mock endpoints must be loopback http"
            );
        }
        Self {
            inner: Arc::new(GoogleClient {
                client_id: self.inner.client_id.clone(),
                client_secret: SecretString::new(self.inner.client_secret.expose().to_string()),
                app_origin: self.inner.app_origin.clone(),
                redirect_uri: self.inner.redirect_uri.clone(),
                token_endpoint,
                jwks_endpoint,
                http: crate::outbound::bounded_client(false).expect("test client builds"),
                jwks: tokio::sync::Mutex::new(None),
                jwks_fetch: tokio::sync::Mutex::new(None),
            }),
        }
    }

    pub fn client_id(&self) -> &str {
        &self.inner.client_id
    }

    pub fn app_origin(&self) -> &str {
        &self.inner.app_origin
    }

    pub fn redirect_uri(&self) -> &str {
        &self.inner.redirect_uri
    }

    fn authorization_url(
        &self,
        state: &str,
        nonce: &str,
        code_challenge: &str,
        login_hint: Option<&str>,
    ) -> String {
        let mut url = reqwest::Url::parse(AUTHORIZATION_ENDPOINT).expect("static endpoint parses");
        {
            let mut query = url.query_pairs_mut();
            query
                .append_pair("client_id", &self.inner.client_id)
                .append_pair("redirect_uri", &self.inner.redirect_uri)
                .append_pair("response_type", "code")
                .append_pair("scope", "openid email profile")
                .append_pair("state", state)
                .append_pair("nonce", nonce)
                .append_pair("code_challenge", code_challenge)
                .append_pair("code_challenge_method", "S256")
                .append_pair("prompt", "select_account");
            if let Some(hint) = login_hint {
                query.append_pair("login_hint", hint);
            }
        }
        url.into()
    }

    /// Redeem the code and verify the ID token it returns.
    pub async fn exchange_and_verify(
        &self,
        flow: &ConsumedFlow,
        code: &str,
    ) -> Result<GoogleIdentity, GoogleError> {
        let id_token = self.exchange_code(code, &flow.code_verifier).await?;
        self.verify_id_token(&id_token, &flow.nonce, chrono::Utc::now().timestamp())
            .await
    }

    async fn exchange_code(&self, code: &str, verifier: &str) -> Result<String, GoogleError> {
        if code.is_empty() || code.len() > 2048 {
            return Err(GoogleError::Rejected("code shape"));
        }
        let body = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("code", code)
            .append_pair("client_id", &self.inner.client_id)
            .append_pair("client_secret", self.inner.client_secret.expose())
            .append_pair("redirect_uri", &self.inner.redirect_uri)
            .append_pair("grant_type", "authorization_code")
            .append_pair("code_verifier", verifier)
            .finish();
        let response = self
            .inner
            .http
            .post(&self.inner.token_endpoint)
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .header(reqwest::header::ACCEPT, "application/json")
            .body(body)
            .send()
            .await
            .map_err(|_| GoogleError::Unavailable("token endpoint unreachable"))?;
        let status = response.status();
        let bytes = read_bounded(response).await?;
        if status.is_client_error() {
            return Err(GoogleError::Rejected("code exchange refused"));
        }
        if !status.is_success() {
            return Err(GoogleError::Unavailable("token endpoint error"));
        }
        #[derive(Deserialize)]
        struct TokenResponse {
            id_token: String,
        }
        let parsed: TokenResponse = serde_json::from_slice(&bytes)
            .map_err(|_| GoogleError::Unavailable("token response shape"))?;
        Ok(parsed.id_token)
    }

    /// Check an ID token: RS256 with a known Google key, issuer, audience,
    /// time window, nonce and a verified email.
    pub async fn verify_id_token(
        &self,
        token: &str,
        expected_nonce: &str,
        now: i64,
    ) -> Result<GoogleIdentity, GoogleError> {
        if token.len() > MAX_ID_TOKEN_BYTES {
            return Err(GoogleError::Rejected("token too large"));
        }
        let mut parts = token.split('.');
        let (Some(header_b64), Some(payload_b64), Some(signature_b64), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return Err(GoogleError::Rejected("token shape"));
        };
        #[derive(Deserialize)]
        struct Header {
            alg: String,
            kid: Option<String>,
        }
        let header: Header = decode_json(header_b64)?;
        if header.alg != "RS256" {
            return Err(GoogleError::Rejected("algorithm"));
        }
        let kid = header
            .kid
            .filter(|kid| !kid.is_empty() && kid.len() <= 128)
            .ok_or(GoogleError::Rejected("key id"))?;
        let signature = URL_SAFE_NO_PAD
            .decode(signature_b64)
            .map_err(|_| GoogleError::Rejected("signature encoding"))?;
        let key = self.key_for(&kid).await?;
        let signed = &token[..header_b64.len() + 1 + payload_b64.len()];
        if !rs256_verifies(&key.n, &key.e, signed.as_bytes(), &signature) {
            return Err(GoogleError::Rejected("signature"));
        }

        let claims: Claims = decode_json(payload_b64)?;
        claims.check(&self.inner.client_id, expected_nonce, now)
    }

    async fn key_for(&self, kid: &str) -> Result<RsaKey, GoogleError> {
        if let Some(answer) = self.cached_key(kid).await {
            return answer;
        }
        // One fetch at a time, outside the cache lock. A caller that waited
        // here re-reads the cache first: the fetch it waited on may have
        // answered it, which keeps refetches to at most one per window.
        let mut last_failure = self.inner.jwks_fetch.lock().await;
        if let Some(answer) = self.cached_key(kid).await {
            return answer;
        }
        // A fetch that failed moments ago is not retried by every waiter.
        let recent_failure =
            last_failure.is_some_and(|failed| failed.elapsed() < JWKS_FAILURE_BACKOFF);
        let fetched = if recent_failure {
            Err(GoogleError::Unavailable("key endpoint recently failed"))
        } else {
            self.fetch_jwks().await
        };
        match fetched {
            Ok(fetched) => {
                *last_failure = None;
                let key = fetched.keys.get(kid).cloned();
                *self.inner.jwks.lock().await = Some(fetched);
                key.ok_or(GoogleError::Rejected("unknown key"))
            }
            // Google unreachable: a stale set still verifies keys it knows.
            Err(error) => {
                if !recent_failure {
                    *last_failure = Some(Instant::now());
                }
                let cache = self.inner.jwks.lock().await;
                cache
                    .as_ref()
                    .and_then(|current| current.keys.get(kid).cloned())
                    .ok_or(error)
            }
        }
    }

    /// The cache's own answer, or `None` when a fetch is needed: a known key
    /// on a fresh set, or an unknown key on a set fetched within the
    /// refetch window (so forged key ids cannot make us hammer Google).
    async fn cached_key(&self, kid: &str) -> Option<Result<RsaKey, GoogleError>> {
        let cache = self.inner.jwks.lock().await;
        let current = cache.as_ref()?;
        let now = Instant::now();
        let fresh = now < current.fresh_until;
        if fresh && let Some(key) = current.keys.get(kid) {
            return Some(Ok(key.clone()));
        }
        if fresh && now.duration_since(current.fetched_at) < JWKS_MIN_REFETCH {
            return Some(Err(GoogleError::Rejected("unknown key")));
        }
        None
    }

    async fn fetch_jwks(&self) -> Result<JwksCache, GoogleError> {
        let response = self
            .inner
            .http
            .get(&self.inner.jwks_endpoint)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|_| GoogleError::Unavailable("key endpoint unreachable"))?;
        if !response.status().is_success() {
            return Err(GoogleError::Unavailable("key endpoint error"));
        }
        let ttl = response
            .headers()
            .get(reqwest::header::CACHE_CONTROL)
            .and_then(|value| value.to_str().ok())
            .and_then(cache_max_age)
            .unwrap_or(JWKS_DEFAULT_TTL)
            .clamp(JWKS_MIN_REFETCH, JWKS_MAX_TTL);
        let bytes = read_bounded(response).await?;
        let keys = parse_jwks(&bytes)?;
        let fetched_at = Instant::now();
        Ok(JwksCache {
            keys,
            fetched_at,
            fresh_until: fetched_at + ttl,
        })
    }
}

/// Outbound failure while talking to Google. The reason is a fixed,
/// secret-free label for logs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GoogleError {
    /// Google could not be reached or answered unexpectedly.
    Unavailable(&'static str),
    /// Google refused the code, or the token failed a check.
    Rejected(&'static str),
}

impl GoogleError {
    pub fn reason(&self) -> &'static str {
        match self {
            Self::Unavailable(reason) | Self::Rejected(reason) => reason,
        }
    }
}

/// The verified facts this app uses from a Google ID token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GoogleIdentity {
    pub subject: String,
    /// Lowercased; Google said it is verified.
    pub email: String,
    /// Google Workspace domain (`hd`), when the account is managed.
    pub hosted_domain: Option<String>,
    pub name: Option<String>,
}

impl GoogleIdentity {
    /// Google is the authority for this email: a consumer Gmail address or
    /// a Workspace-managed account. Only then may a first Google sign-in
    /// attach to an existing account with the same email.
    pub fn email_is_authoritative(&self) -> bool {
        if self.hosted_domain.is_some() {
            return true;
        }
        self.email
            .rsplit_once('@')
            .is_some_and(|(_, domain)| AUTHORITATIVE_DOMAINS.contains(&domain))
    }
}

#[derive(Deserialize)]
struct Claims {
    iss: String,
    aud: serde_json::Value,
    azp: Option<String>,
    sub: String,
    exp: i64,
    iat: i64,
    nonce: Option<String>,
    email: Option<String>,
    email_verified: Option<serde_json::Value>,
    hd: Option<String>,
    name: Option<String>,
}

impl Claims {
    fn check(self, client_id: &str, nonce: &str, now: i64) -> Result<GoogleIdentity, GoogleError> {
        if !ISSUERS.contains(&self.iss.as_str()) {
            return Err(GoogleError::Rejected("issuer"));
        }
        let audience_ok = match &self.aud {
            serde_json::Value::String(aud) => aud == client_id,
            serde_json::Value::Array(values) => {
                values.iter().any(|value| value.as_str() == Some(client_id))
                    && self.azp.as_deref() == Some(client_id)
            }
            _ => false,
        };
        if !audience_ok {
            return Err(GoogleError::Rejected("audience"));
        }
        if self.exp <= now - CLOCK_SKEW_SECS {
            return Err(GoogleError::Rejected("expired"));
        }
        if self.iat > now + CLOCK_SKEW_SECS || self.iat < now - MAX_TOKEN_AGE_SECS - CLOCK_SKEW_SECS
        {
            return Err(GoogleError::Rejected("issued at"));
        }
        let nonce_ok = self
            .nonce
            .as_deref()
            .is_some_and(|value| bool::from(value.as_bytes().ct_eq(nonce.as_bytes())));
        if !nonce_ok {
            return Err(GoogleError::Rejected("nonce"));
        }
        if self.sub.is_empty()
            || self.sub.len() > 255
            || !self.sub.bytes().all(|byte| byte.is_ascii_graphic())
        {
            return Err(GoogleError::Rejected("subject"));
        }
        let verified = match &self.email_verified {
            Some(serde_json::Value::Bool(value)) => *value,
            Some(serde_json::Value::String(value)) => value == "true",
            _ => false,
        };
        let email = self
            .email
            .map(|raw| raw.trim().to_lowercase())
            .filter(|email| crate::email::validate_email_address(email).is_ok())
            .ok_or(GoogleError::Rejected("email"))?;
        if !verified {
            return Err(GoogleError::Rejected("email not verified"));
        }
        let hosted_domain = self
            .hd
            .map(|raw| raw.trim().to_lowercase())
            .filter(|domain| !domain.is_empty() && domain.len() <= 253);
        let name = self.name.map(clean_name).filter(|name| !name.is_empty());
        Ok(GoogleIdentity {
            subject: self.sub,
            email,
            hosted_domain,
            name,
        })
    }
}

fn clean_name(raw: String) -> String {
    raw.chars()
        .filter(|ch| !ch.is_control())
        .take(120)
        .collect::<String>()
        .trim()
        .to_string()
}

fn decode_json<T: serde::de::DeserializeOwned>(segment: &str) -> Result<T, GoogleError> {
    let bytes = URL_SAFE_NO_PAD
        .decode(segment)
        .map_err(|_| GoogleError::Rejected("token encoding"))?;
    serde_json::from_slice(&bytes).map_err(|_| GoogleError::Rejected("token json"))
}

async fn read_bounded(mut response: reqwest::Response) -> Result<Vec<u8>, GoogleError> {
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| GoogleError::Unavailable("response read"))?
    {
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(GoogleError::Unavailable("response too large"));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

#[derive(Clone)]
struct RsaKey {
    n: Vec<u8>,
    e: Vec<u8>,
}

struct JwksCache {
    keys: HashMap<String, RsaKey>,
    fetched_at: Instant,
    fresh_until: Instant,
}

fn parse_jwks(bytes: &[u8]) -> Result<HashMap<String, RsaKey>, GoogleError> {
    #[derive(Deserialize)]
    struct Jwk {
        kty: String,
        kid: Option<String>,
        n: Option<String>,
        e: Option<String>,
        alg: Option<String>,
        #[serde(rename = "use")]
        usage: Option<String>,
    }
    #[derive(Deserialize)]
    struct Jwks {
        keys: Vec<Jwk>,
    }
    let parsed: Jwks =
        serde_json::from_slice(bytes).map_err(|_| GoogleError::Unavailable("key set shape"))?;
    let mut keys = HashMap::new();
    for jwk in parsed.keys {
        if jwk.kty != "RSA"
            || jwk.alg.as_deref().is_some_and(|alg| alg != "RS256")
            || jwk.usage.as_deref().is_some_and(|usage| usage != "sig")
        {
            continue;
        }
        let (Some(kid), Some(n), Some(e)) = (jwk.kid, jwk.n, jwk.e) else {
            continue;
        };
        let (Ok(n), Ok(e)) = (URL_SAFE_NO_PAD.decode(n), URL_SAFE_NO_PAD.decode(e)) else {
            continue;
        };
        if !(256..=1024).contains(&n.len()) || e.is_empty() || e.len() > 8 {
            continue;
        }
        keys.insert(kid, RsaKey { n, e });
    }
    if keys.is_empty() {
        return Err(GoogleError::Unavailable("key set empty"));
    }
    Ok(keys)
}

fn cache_max_age(header: &str) -> Option<Duration> {
    header.split(',').find_map(|directive| {
        directive
            .trim()
            .strip_prefix("max-age=")
            .and_then(|value| value.trim().parse::<u64>().ok())
            .map(Duration::from_secs)
    })
}

/// PKCE verifier from the raw state and binding (43 base64url chars).
fn code_verifier(state: &str, binding: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"khanect-google-pkce-v1\0");
    hasher.update(state.as_bytes());
    hasher.update(b"\0");
    hasher.update(binding.as_bytes());
    URL_SAFE_NO_PAD.encode(hasher.finalize())
}

fn code_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// A binding cookie value this server could have issued.
pub fn is_binding_value(raw: &str) -> bool {
    raw.len() == 43
        && raw
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

pub fn new_binding_value() -> String {
    random_token()
}

/// A flow id (UUID text). Checked before any lookup.
pub fn is_flow_id(raw: &str) -> bool {
    raw.len() == 36 && uuid::Uuid::parse_str(raw).is_ok()
}

/// What a new flow carries for the callback.
#[derive(Debug, Default)]
pub struct FlowRequest<'a> {
    pub business_name: Option<&'a str>,
    pub invitation_token_hash: Option<&'a str>,
    pub session_id: Option<&'a str>,
    pub identity_id: Option<&'a str>,
    pub login_hint: Option<&'a str>,
}

/// A stored flow: its id (a `confirm` flow's id is the confirmation the
/// browser later presents) and Google's authorization URL.
#[derive(Debug)]
pub struct StartedFlow {
    pub flow_id: String,
    pub authorization_url: String,
}

/// Store a new flow and return Google's authorization URL.
pub async fn start_flow(
    pool: &PgPool,
    config: &GoogleConfig,
    binding: &str,
    purpose: Purpose,
    request: FlowRequest<'_>,
) -> Result<StartedFlow, AppError> {
    if !is_binding_value(binding) {
        return Err(AppError::internal());
    }
    let flow_id = new_id();
    let state = random_token();
    let nonce = random_token();
    sqlx::query(
        "INSERT INTO kawave_control.oidc_flows
             (flow_id, state_hash, binding_hash, provider, purpose, nonce, business_name,
              invitation_token_hash, session_id, identity_id, expires_at)
         VALUES ($1,$2,$3,'google',$4,$5,$6,$7,$8,$9,
                 clock_timestamp() + make_interval(secs => $10))",
    )
    .bind(&flow_id)
    .bind(hash_token(&state))
    .bind(hash_token(binding))
    .bind(purpose.as_str())
    .bind(&nonce)
    .bind(request.business_name)
    .bind(request.invitation_token_hash)
    .bind(request.session_id)
    .bind(request.identity_id)
    .bind(FLOW_TTL_SECS as f64)
    .execute(pool)
    .await?;
    let challenge = code_challenge(&code_verifier(&state, binding));
    let authorization_url =
        config.authorization_url(&state, &nonce, &challenge, request.login_hint);
    Ok(StartedFlow {
        flow_id,
        authorization_url,
    })
}

/// A flow taken off the table by its callback. Holds the derived verifier.
#[derive(Debug)]
pub struct ConsumedFlow {
    pub flow_id: String,
    pub purpose: Purpose,
    pub nonce: String,
    pub business_name: Option<String>,
    pub invitation_token_hash: Option<String>,
    pub session_id: Option<String>,
    pub identity_id: Option<String>,
    code_verifier: String,
}

/// Why a callback's flow could not be used. `purpose` is known when the
/// state matched a row, so the browser can return to the right page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FlowUnusable {
    pub purpose: Option<Purpose>,
    /// Set when the flow row exists, so a small Google window still gets
    /// its tag and the page that opened it hears the failure.
    pub flow_id: Option<String>,
}

/// Consume the flow named by `state`, once, from the browser that started
/// it. A missing or different binding cookie leaves the flow untouched.
pub async fn consume_flow(
    pool: &PgPool,
    state: &str,
    binding: Option<&str>,
) -> Result<Result<ConsumedFlow, FlowUnusable>, AppError> {
    if state.is_empty() || state.len() > 128 {
        return Ok(Err(FlowUnusable {
            purpose: None,
            flow_id: None,
        }));
    }
    let mut tx = pool.begin().await?;
    type FlowRow = (
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        bool,
    );
    let row: Option<FlowRow> = sqlx::query_as(
        "SELECT flow_id, binding_hash, purpose, nonce, business_name, invitation_token_hash,
                session_id, identity_id,
                (consumed_at IS NULL AND expires_at > clock_timestamp()) AS live
           FROM kawave_control.oidc_flows
          WHERE state_hash = $1 AND provider = 'google'
          FOR UPDATE",
    )
    .bind(hash_token(state))
    .fetch_optional(&mut *tx)
    .await?;
    let Some((
        flow_id,
        binding_hash,
        purpose,
        nonce,
        business_name,
        invitation_token_hash,
        session_id,
        identity_id,
        live,
    )) = row
    else {
        return Ok(Err(FlowUnusable {
            purpose: None,
            flow_id: None,
        }));
    };
    let purpose = Purpose::parse(&purpose);
    let binding = binding.filter(|value| is_binding_value(value));
    let bound = binding.is_some_and(|value| {
        bool::from(hash_token(value).as_bytes().ct_eq(binding_hash.as_bytes()))
    });
    let (Some(purpose), Some(binding), true, true) = (purpose, binding, bound, live) else {
        return Ok(Err(FlowUnusable {
            purpose,
            flow_id: Some(flow_id),
        }));
    };
    sqlx::query(
        "UPDATE kawave_control.oidc_flows SET consumed_at = clock_timestamp() WHERE flow_id = $1",
    )
    .bind(&flow_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Ok(ConsumedFlow {
        flow_id,
        purpose,
        nonce,
        business_name,
        invitation_token_hash,
        session_id,
        identity_id,
        code_verifier: code_verifier(state, binding),
    }))
}

/// Record the verified Google subject on a consumed flow. For `confirm`
/// this opens the single-use step-up window.
pub async fn mark_verified(pool: &PgPool, flow_id: &str, subject: &str) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.oidc_flows
            SET verified_at = clock_timestamp(), subject = $2
          WHERE flow_id = $1 AND consumed_at IS NOT NULL AND verified_at IS NULL",
    )
    .bind(flow_id)
    .bind(subject)
    .execute(pool)
    .await?;
    Ok(())
}

/// Spend a Google confirmation inside the caller's command transaction:
/// verified within the window, never used, bound to this identity and
/// session, and its subject is still this identity's Google link. A
/// rolled-back command leaves the confirmation unspent.
pub async fn consume_confirmation_tx(
    tx: &mut Transaction<'_, Postgres>,
    confirmation: &str,
    identity_id: &str,
    session_id: &str,
) -> Result<(), AppError> {
    if !is_flow_id(confirmation) {
        return Err(AppError::unauthenticated());
    }
    let subject: Option<String> = sqlx::query_scalar(
        "UPDATE kawave_control.oidc_flows
            SET used_at = clock_timestamp()
          WHERE flow_id = $1 AND provider = 'google' AND purpose = 'confirm'
            AND identity_id = $2 AND session_id = $3 AND used_at IS NULL
            AND verified_at > clock_timestamp() - make_interval(secs => $4)
          RETURNING subject",
    )
    .bind(confirmation)
    .bind(identity_id)
    .bind(session_id)
    .bind(CONFIRM_WINDOW_SECS as f64)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(subject) = subject else {
        return Err(AppError::unauthenticated());
    };
    require_link_tx(tx, &subject, identity_id).await
}

/// The subject is still this identity's Google link.
async fn require_link_tx(
    tx: &mut Transaction<'_, Postgres>,
    subject: &str,
    identity_id: &str,
) -> Result<(), AppError> {
    let linked: Option<i32> = sqlx::query_scalar(
        "SELECT 1 FROM kawave_control.identity_links
          WHERE provider = 'google' AND subject = $1 AND identity_id = $2",
    )
    .bind(subject)
    .bind(identity_id)
    .fetch_optional(&mut **tx)
    .await?;
    if linked.is_none() {
        return Err(AppError::unauthenticated());
    }
    Ok(())
}

/// Tie a verified sign-in, sign-up or invite flow to the session it issued,
/// so that session can create its first password while the Google sign-in
/// is fresh. Each flow is tied once.
pub async fn bind_sign_in_session(
    pool: &PgPool,
    flow_id: &str,
    session_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.oidc_flows f
            SET session_id = s.session_id, identity_id = s.identity_id
           FROM kawave_control.sessions s
          WHERE f.flow_id = $1 AND s.session_id = $2
            AND f.purpose IN ('sign_in', 'sign_up', 'invite')
            AND f.verified_at IS NOT NULL AND f.session_id IS NULL",
    )
    .bind(flow_id)
    .bind(session_id)
    .execute(pool)
    .await?;
    Ok(())
}

/// Spend this session's fresh Google sign-in inside the caller's command
/// transaction: issued to this identity and session by a Google sign-in,
/// sign-up or invite within the window, never used, and its subject is
/// still linked. A rolled-back command leaves it unspent.
pub async fn consume_fresh_sign_in_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
    session_id: &str,
) -> Result<(), AppError> {
    let subject: Option<String> = sqlx::query_scalar(
        "UPDATE kawave_control.oidc_flows
            SET used_at = clock_timestamp()
          WHERE used_at IS NULL AND flow_id = (
              SELECT flow_id FROM kawave_control.oidc_flows
               WHERE provider = 'google' AND purpose IN ('sign_in', 'sign_up', 'invite')
                 AND identity_id = $1 AND session_id = $2 AND used_at IS NULL
                 AND verified_at > clock_timestamp() - make_interval(secs => $3)
               ORDER BY verified_at DESC
               LIMIT 1
               FOR UPDATE)
          RETURNING subject",
    )
    .bind(identity_id)
    .bind(session_id)
    .bind(FRESH_SIGN_IN_WINDOW_SECS as f64)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(subject) = subject else {
        return Err(AppError::new(
            axum::http::StatusCode::FORBIDDEN,
            "google_confirmation_required",
            "Confirm with Google to create your password.",
        ));
    };
    require_link_tx(tx, &subject, identity_id).await
}

/// The identity a Google subject is linked to, if any.
pub async fn linked_identity(pool: &PgPool, subject: &str) -> Result<Option<String>, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT identity_id FROM kawave_control.identity_links
          WHERE provider = 'google' AND subject = $1",
    )
    .bind(subject)
    .fetch_optional(pool)
    .await?)
}

/// Whether an identity has a Google link.
pub async fn has_google_link(pool: &PgPool, identity_id: &str) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM kawave_control.identity_links
                         WHERE provider = 'google' AND identity_id = $1)",
    )
    .bind(identity_id)
    .fetch_one(pool)
    .await?)
}

/// Bounded cleanup for the recovery worker. Flows stay an hour past
/// expiry so a late callback still reads as expired, not unknown.
pub async fn purge_expired_flows(pool: &PgPool) -> Result<u64, AppError> {
    let result = sqlx::query(
        "DELETE FROM kawave_control.oidc_flows
          WHERE flow_id IN (
              SELECT flow_id FROM kawave_control.oidc_flows
               WHERE expires_at < clock_timestamp() - interval '1 hour'
               ORDER BY expires_at
               LIMIT $1)",
    )
    .bind(PURGE_BATCH)
    .execute(pool)
    .await?;
    Ok(result.rows_affected())
}

/// Link a Google subject to an identity. Callers hold the identity's
/// credential lock. `false` when the subject or the identity already has a
/// Google link (the caller refuses; nothing is overwritten).
pub async fn insert_link_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
    google: &GoogleIdentity,
) -> Result<bool, AppError> {
    let inserted: Option<i32> = sqlx::query_scalar(
        "INSERT INTO kawave_control.identity_links (provider, subject, identity_id, email_at_link)
         VALUES ('google', $1, $2, $3)
         ON CONFLICT DO NOTHING
         RETURNING 1",
    )
    .bind(&google.subject)
    .bind(identity_id)
    .bind(&google.email)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(inserted.is_some())
}

/// Whether `signature` is the RS256 signature of `message` under the RSA
/// public key `n`, `e` (big-endian). Keys under 2048 bits never verify.
fn rs256_verifies(n: &[u8], e: &[u8], message: &[u8], signature: &[u8]) -> bool {
    aws_lc_rs::rsa::PublicKeyComponents { n, e }
        .verify(
            &aws_lc_rs::signature::RSA_PKCS1_2048_8192_SHA256,
            message,
            signature,
        )
        .is_ok()
}

/// Test doubles: a signing key, a token builder and a loopback stand-in
/// for Google's token and key endpoints. Shared by the unit and live tests.
#[cfg(test)]
pub(crate) mod testing {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use aws_lc_rs::signature::{RSA_PKCS1_SHA256, RsaKeyPair};
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;

    use super::GoogleConfig;

    pub const CLIENT_ID: &str = "kawave-test.apps.googleusercontent.com";
    pub const KEY_ID: &str = "test-key-1";

    /// The fixture key's public half, as OpenSSL reads it.
    pub const MODULUS: &str = "f5e7d8ac7a71c1a55e60922dbef3d8979244f842cfc2a18d718d2e853ecdb5dfe8fe4c9466c341c356383990ec9a2edf80295d83590388851e2a7f199a9b4918b7fadbe0ffae04766fa3a3ed7891027b7415cc4e341095c26447370b1a4cbfbeaf7685d5dd2591344305d7896eeeb99a09597690788034edbc89112b35482a36bfb21a2de13ce938fa565d689e300363ca702644f8e35119421c9a69d9d894b6a021809935ede5e1e0e9100bfffb73b9c6994f1f837934f977266e0a1f3fd3c6ee1fa47425f881a391f294d69104d01fad1fe03a3991df76d59b1c757eebde9f896e92d13d12276ff0d0d2cb8e14a304aae38ec4531f95b5847e056dca543973";
    pub const EXPONENT: [u8; 3] = [1, 0, 1];

    /// Test-only RSA key; never used outside tests.
    pub fn key_pair() -> RsaKeyPair {
        RsaKeyPair::from_pkcs8(include_bytes!("../../fixtures/google-test-rsa.pk8"))
            .expect("fixture key parses")
    }

    pub fn jwks_for(kids: &[&str]) -> String {
        let modulus = hex::decode(MODULUS).expect("fixture modulus");
        let keys: Vec<serde_json::Value> = kids
            .iter()
            .map(|kid| {
                serde_json::json!({
                    "kty": "RSA", "alg": "RS256", "use": "sig", "kid": kid,
                    "n": URL_SAFE_NO_PAD.encode(&modulus),
                    "e": URL_SAFE_NO_PAD.encode(EXPONENT),
                })
            })
            .collect();
        serde_json::json!({ "keys": keys }).to_string()
    }

    /// Sign `claims` with the fixture key under `header`.
    pub fn sign(header: &serde_json::Value, claims: &serde_json::Value) -> String {
        let signing_input = format!(
            "{}.{}",
            URL_SAFE_NO_PAD.encode(header.to_string()),
            URL_SAFE_NO_PAD.encode(claims.to_string())
        );
        let pair = key_pair();
        let mut signature = vec![0; pair.public_modulus_len()];
        pair.sign(
            &RSA_PKCS1_SHA256,
            &aws_lc_rs::rand::SystemRandom::new(),
            signing_input.as_bytes(),
            &mut signature,
        )
        .expect("sign");
        format!("{signing_input}.{}", URL_SAFE_NO_PAD.encode(signature))
    }

    pub fn rs256_header(kid: &str) -> serde_json::Value {
        serde_json::json!({ "alg": "RS256", "kid": kid, "typ": "JWT" })
    }

    /// Claims Google would send for a fresh sign-in.
    pub fn claims(subject: &str, email: &str, nonce: &str, now: i64) -> serde_json::Value {
        serde_json::json!({
            "iss": "https://accounts.google.com",
            "aud": CLIENT_ID,
            "azp": CLIENT_ID,
            "sub": subject,
            "email": email,
            "email_verified": true,
            "nonce": nonce,
            "iat": now,
            "exp": now + 3600,
            "name": "Test Person",
        })
    }

    pub fn id_token(subject: &str, email: &str, nonce: &str) -> String {
        let now = chrono::Utc::now().timestamp();
        sign(&rs256_header(KEY_ID), &claims(subject, email, nonce, now))
    }

    pub fn base_config(app_url: &str) -> GoogleConfig {
        let app_url = app_url.to_string();
        GoogleConfig::from_map(&move |key| match key {
            "KHANECT_GOOGLE_CLIENT_ID" => Some(CLIENT_ID.to_string()),
            "KHANECT_GOOGLE_CLIENT_SECRET" => Some("test-only-secret".to_string()),
            "KHANECT_PUBLIC_APP_URL" => Some(app_url.clone()),
            _ => None,
        })
        .expect("test config valid")
        .expect("test config present")
    }

    struct MockState {
        jwks: String,
        token_status: u16,
        token_body: String,
        token_requests: Vec<String>,
    }

    /// Loopback Google: `/token` answers what the test set, `/jwks`
    /// serves the fixture key. Lives until the test process exits.
    #[derive(Clone)]
    pub struct MockGoogle {
        pub base: String,
        state: Arc<Mutex<MockState>>,
        jwks_calls: Arc<AtomicUsize>,
    }

    impl MockGoogle {
        pub fn start() -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock");
            let base = format!("http://{}", listener.local_addr().expect("addr"));
            let state = Arc::new(Mutex::new(MockState {
                jwks: jwks_for(&[KEY_ID]),
                token_status: 500,
                token_body: "{}".to_string(),
                token_requests: Vec::new(),
            }));
            let jwks_calls = Arc::new(AtomicUsize::new(0));
            let (thread_state, thread_calls) = (state.clone(), jwks_calls.clone());
            std::thread::spawn(move || {
                for socket in listener.incoming() {
                    let Ok(mut socket) = socket else { continue };
                    let _ = socket.set_read_timeout(Some(std::time::Duration::from_secs(5)));
                    let Some((path, body)) = read_request(&mut socket) else {
                        continue;
                    };
                    let (status, payload, extra) = {
                        let mut state = thread_state.lock().expect("mock state");
                        if path == "/jwks" {
                            thread_calls.fetch_add(1, Ordering::SeqCst);
                            (
                                200,
                                state.jwks.clone(),
                                "Cache-Control: public, max-age=600\r\n",
                            )
                        } else if path == "/token" {
                            state.token_requests.push(body);
                            (state.token_status, state.token_body.clone(), "")
                        } else {
                            (404, "{}".to_string(), "")
                        }
                    };
                    let response = format!(
                        "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                        payload.len()
                    );
                    let _ = socket.write_all(response.as_bytes());
                }
            });
            Self {
                base,
                state,
                jwks_calls,
            }
        }

        pub fn config(&self, app_url: &str) -> GoogleConfig {
            base_config(app_url).with_endpoints(
                format!("{}/token", self.base),
                format!("{}/jwks", self.base),
            )
        }

        pub fn set_jwks(&self, jwks: String) {
            self.state.lock().expect("mock state").jwks = jwks;
        }

        pub fn jwks_calls(&self) -> usize {
            self.jwks_calls.load(Ordering::SeqCst)
        }

        pub fn answer_token(&self, status: u16, body: String) {
            let mut state = self.state.lock().expect("mock state");
            state.token_status = status;
            state.token_body = body;
        }

        pub fn answer_id_token(&self, id_token: &str) {
            self.answer_token(200, serde_json::json!({ "id_token": id_token }).to_string());
        }

        pub fn token_requests(&self) -> Vec<String> {
            self.state
                .lock()
                .expect("mock state")
                .token_requests
                .clone()
        }
    }

    fn read_request(socket: &mut std::net::TcpStream) -> Option<(String, String)> {
        let mut bytes = Vec::new();
        let mut block = [0; 4096];
        let (header_end, length) = loop {
            let received = socket.read(&mut block).ok()?;
            if received == 0 || bytes.len() > 1_000_000 {
                return None;
            }
            bytes.extend_from_slice(&block[..received]);
            if let Some(offset) = bytes.windows(4).position(|window| window == b"\r\n\r\n") {
                let headers = String::from_utf8_lossy(&bytes[..offset]).to_ascii_lowercase();
                let length = headers
                    .lines()
                    .find_map(|line| line.strip_prefix("content-length:"))
                    .and_then(|value| value.trim().parse::<usize>().ok())
                    .unwrap_or(0);
                break (offset + 4, length);
            }
        };
        while bytes.len() < header_end + length {
            let received = socket.read(&mut block).ok()?;
            if received == 0 {
                return None;
            }
            bytes.extend_from_slice(&block[..received]);
        }
        let head = String::from_utf8_lossy(&bytes[..header_end]).to_string();
        let path = head.split_whitespace().nth(1)?.to_string();
        let body = String::from_utf8_lossy(&bytes[header_end..header_end + length]).to_string();
        Some((path, body))
    }
}

#[cfg(test)]
mod tests {
    use super::testing::{
        CLIENT_ID, EXPONENT, KEY_ID, MODULUS, MockGoogle, claims, id_token, jwks_for, rs256_header,
        sign,
    };
    use super::*;

    const APP: &str = "http://127.0.0.1:5173";
    const NONCE: &str = "nonce-under-test";

    /// A signature made by OpenSSL, not by the library under test: `openssl
    /// dgst -sha256 -sign` with the fixture key over "khanect known answer".
    #[test]
    fn rs256_matches_a_signature_made_elsewhere() {
        use base64::engine::general_purpose::STANDARD;
        const MESSAGE: &[u8] = b"khanect known answer";
        const SIGNATURE: &str = "kdpujw3vCiWwoe9N3DP83HM9iw0vF+ac93GyUYsxRpPpZbkGasl0DOR2MzrihUdCaEhR4iawGWli8gIsssaOMeeRBVUfeQoF4RM93lKIUiH8orJiLMJAiYzwjf49RKZGtP3+AgyZvjT/XV+oMno3BRwhNKL+5JMvg2lcivNHmHasCclxqufa49eaPncpStxS5yPy7TEFSXRWO5QQu40NpbE93DOi5852ftUkvIojvmC97QJSu7YS3Nyq+HtHJpWvSxtfanUDELuxk+ssKttMtnynKDkLkNLrpbg3hUyR1fAGTTyPo/eUZ/WoSdTw6yOF87qcAZb1TWxrxSdE8Yk2bQ==";
        let modulus = hex::decode(MODULUS).unwrap();
        let signature = STANDARD.decode(SIGNATURE).unwrap();
        assert!(rs256_verifies(&modulus, &EXPONENT, MESSAGE, &signature));

        assert!(!rs256_verifies(&modulus, &EXPONENT, b"another", &signature));
        let mut changed = signature.clone();
        changed[0] ^= 1;
        assert!(!rs256_verifies(&modulus, &EXPONENT, MESSAGE, &changed));
        assert!(!rs256_verifies(&modulus, &EXPONENT, MESSAGE, b""));
    }

    fn now() -> i64 {
        chrono::Utc::now().timestamp()
    }

    fn rejected(result: Result<GoogleIdentity, GoogleError>) -> &'static str {
        match result {
            Err(GoogleError::Rejected(reason)) => reason,
            other => panic!("expected a rejection, got {other:?}"),
        }
    }

    async fn verify(
        config: &GoogleConfig,
        claims: serde_json::Value,
    ) -> Result<GoogleIdentity, GoogleError> {
        let token = sign(&rs256_header(KEY_ID), &claims);
        config.verify_id_token(&token, NONCE, now()).await
    }

    #[tokio::test]
    async fn verifies_a_good_token() {
        let mock = MockGoogle::start();
        let config = mock.config(APP);
        let mut good = claims("sub-1", " Person@Example.COM ", NONCE, now());
        good["name"] = serde_json::json!("  Test\u{7}Person  ");
        good["hd"] = serde_json::json!("Example.com");
        let identity = verify(&config, good).await.expect("valid token");
        assert_eq!(identity.subject, "sub-1");
        assert_eq!(identity.email, "person@example.com");
        assert_eq!(identity.hosted_domain.as_deref(), Some("example.com"));
        assert_eq!(identity.name.as_deref(), Some("TestPerson"));
        // Short-form issuer and string `email_verified` are what Google may send.
        let mut short = claims("sub-1", "a@gmail.com", NONCE, now());
        short["iss"] = serde_json::json!("accounts.google.com");
        short["email_verified"] = serde_json::json!("true");
        assert!(verify(&config, short).await.is_ok());
        assert_eq!(mock.jwks_calls(), 1, "keys are cached");
    }

    #[tokio::test]
    async fn rejects_bad_headers_and_signatures() {
        let mock = MockGoogle::start();
        let config = mock.config(APP);
        let body = claims("sub-1", "a@gmail.com", NONCE, now());
        let hs256 = sign(&serde_json::json!({ "alg": "HS256", "kid": KEY_ID }), &body);
        assert_eq!(
            rejected(config.verify_id_token(&hs256, NONCE, now()).await),
            "algorithm"
        );
        let none = sign(&serde_json::json!({ "alg": "none", "kid": KEY_ID }), &body);
        assert_eq!(
            rejected(config.verify_id_token(&none, NONCE, now()).await),
            "algorithm"
        );
        let no_kid = sign(&serde_json::json!({ "alg": "RS256" }), &body);
        assert_eq!(
            rejected(config.verify_id_token(&no_kid, NONCE, now()).await),
            "key id"
        );
        assert_eq!(
            rejected(config.verify_id_token("a.b", NONCE, now()).await),
            "token shape"
        );

        // A changed payload under the original signature.
        let token = sign(&rs256_header(KEY_ID), &body);
        let mut parts: Vec<&str> = token.split('.').collect();
        let mut forged = body.clone();
        forged["sub"] = serde_json::json!("someone-else");
        let forged_payload = URL_SAFE_NO_PAD.encode(forged.to_string());
        parts[1] = &forged_payload;
        let tampered = parts.join(".");
        assert_eq!(
            rejected(config.verify_id_token(&tampered, NONCE, now()).await),
            "signature"
        );
    }

    #[tokio::test]
    async fn unknown_key_refetches_at_most_once_per_window() {
        let mock = MockGoogle::start();
        let config = mock.config(APP);
        assert!(
            verify(&config, claims("s", "a@gmail.com", NONCE, now()))
                .await
                .is_ok()
        );
        assert_eq!(mock.jwks_calls(), 1);

        // Google rotates. Within the window the forged-looking kid is refused
        // without another fetch.
        mock.set_jwks(jwks_for(&[KEY_ID, "rotated"]));
        let rotated = sign(
            &rs256_header("rotated"),
            &claims("s", "a@gmail.com", NONCE, now()),
        );
        assert_eq!(
            rejected(config.verify_id_token(&rotated, NONCE, now()).await),
            "unknown key"
        );
        assert_eq!(mock.jwks_calls(), 1);

        // After the window the unknown kid triggers one refetch and verifies.
        {
            let mut cache = config.inner.jwks.lock().await;
            let current = cache.as_mut().expect("cached");
            current.fetched_at = Instant::now() - JWKS_MIN_REFETCH - Duration::from_secs(1);
        }
        assert!(config.verify_id_token(&rotated, NONCE, now()).await.is_ok());
        assert_eq!(mock.jwks_calls(), 2);
        let missing = sign(
            &rs256_header("never"),
            &claims("s", "a@gmail.com", NONCE, now()),
        );
        assert_eq!(
            rejected(config.verify_id_token(&missing, NONCE, now()).await),
            "unknown key"
        );
        assert_eq!(mock.jwks_calls(), 2, "throttled again");
    }

    #[tokio::test]
    async fn rejects_bad_claims() {
        let mock = MockGoogle::start();
        let config = mock.config(APP);
        let t = now();
        type Mutate = Box<dyn Fn(&mut serde_json::Value)>;
        let cases: Vec<(&str, Mutate)> = vec![
            (
                "issuer",
                Box::new(|c| c["iss"] = "https://evil.example".into()),
            ),
            (
                "audience",
                Box::new(|c| c["aud"] = "other.apps.googleusercontent.com".into()),
            ),
            (
                "audience",
                Box::new(|c| {
                    c["aud"] = serde_json::json!([CLIENT_ID, "other"]);
                    c["azp"] = "other".into();
                }),
            ),
            ("audience", Box::new(|c| c["aud"] = 7.into())),
            (
                "expired",
                Box::new(move |c| c["exp"] = (t - CLOCK_SKEW_SECS - 1).into()),
            ),
            (
                "issued at",
                Box::new(move |c| c["iat"] = (t + CLOCK_SKEW_SECS + 5).into()),
            ),
            (
                "issued at",
                Box::new(move |c| c["iat"] = (t - MAX_TOKEN_AGE_SECS - CLOCK_SKEW_SECS - 5).into()),
            ),
            ("nonce", Box::new(|c| c["nonce"] = "another-nonce".into())),
            (
                "nonce",
                Box::new(|c| {
                    c.as_object_mut().unwrap().remove("nonce");
                }),
            ),
            ("subject", Box::new(|c| c["sub"] = "".into())),
            ("subject", Box::new(|c| c["sub"] = "has space".into())),
            (
                "email",
                Box::new(|c| {
                    c.as_object_mut().unwrap().remove("email");
                }),
            ),
            ("email", Box::new(|c| c["email"] = "not-an-email".into())),
            (
                "email not verified",
                Box::new(|c| c["email_verified"] = false.into()),
            ),
            (
                "email not verified",
                Box::new(|c| c["email_verified"] = "false".into()),
            ),
            (
                "email not verified",
                Box::new(|c| {
                    c.as_object_mut().unwrap().remove("email_verified");
                }),
            ),
        ];
        for (expected, change) in cases {
            let mut body = claims("sub-1", "a@gmail.com", NONCE, t);
            change(&mut body);
            assert_eq!(
                rejected(verify(&config, body.clone()).await),
                expected,
                "{body}"
            );
        }
        // An array audience with a matching azp is accepted.
        let mut multi = claims("sub-1", "a@gmail.com", NONCE, t);
        multi["aud"] = serde_json::json!([CLIENT_ID, "other"]);
        assert!(verify(&config, multi).await.is_ok());
    }

    #[test]
    fn email_authority_rule() {
        let identity = |email: &str, hd: Option<&str>| GoogleIdentity {
            subject: "s".into(),
            email: email.into(),
            hosted_domain: hd.map(str::to_string),
            name: None,
        };
        assert!(identity("a@gmail.com", None).email_is_authoritative());
        assert!(identity("a@googlemail.com", None).email_is_authoritative());
        assert!(identity("a@shop.qa", Some("shop.qa")).email_is_authoritative());
        assert!(!identity("a@shop.qa", None).email_is_authoritative());
        assert!(!identity("a@gmail.com.evil.qa", None).email_is_authoritative());
        assert!(!identity("a@notgmail.com", None).email_is_authoritative());
    }

    #[test]
    fn config_fails_closed() {
        let config = |pairs: &[(&str, &str)]| {
            let map: HashMap<String, String> = pairs
                .iter()
                .map(|(key, value)| (key.to_string(), value.to_string()))
                .collect();
            GoogleConfig::from_map(&move |key| map.get(key).cloned())
        };
        let id = ("KHANECT_GOOGLE_CLIENT_ID", CLIENT_ID);
        let secret = ("KHANECT_GOOGLE_CLIENT_SECRET", "s3cret");
        let app = ("KHANECT_PUBLIC_APP_URL", "https://kawave.example.com/");
        assert!(config(&[app]).unwrap().is_none(), "Google off when unset");
        assert!(
            config(&[("KHANECT_GOOGLE_CLIENT_ID", " "), app])
                .unwrap()
                .is_none()
        );
        assert!(config(&[id, app]).is_err());
        assert!(config(&[secret, app]).is_err());
        assert!(config(&[("KHANECT_GOOGLE_CLIENT_ID", "abc.example.com"), secret, app]).is_err());
        assert!(config(&[id, ("KHANECT_GOOGLE_CLIENT_SECRET", "has space"), app]).is_err());
        assert!(config(&[id, secret]).is_err(), "needs the public app URL");
        assert!(
            config(&[
                id,
                secret,
                ("KHANECT_PUBLIC_APP_URL", "http://kawave.example.com")
            ])
            .is_err()
        );
        let ok = config(&[id, secret, app]).unwrap().expect("configured");
        assert_eq!(
            ok.redirect_uri(),
            "https://kawave.example.com/api/auth/google/callback"
        );
        assert_eq!(ok.app_origin(), "https://kawave.example.com");
        let debug = format!("{ok:?}");
        assert!(!debug.contains("s3cret"), "secret never printed");
    }

    #[test]
    fn failure_codes_are_fixed() {
        let all = [
            (Failure::Cancelled, "cancelled"),
            (Failure::Expired, "expired"),
            (Failure::NoAccount, "no_account"),
            (Failure::SignupClosed, "signup_closed"),
            (Failure::EmailBlocked, "email_blocked"),
            (Failure::EmailMismatch, "email_mismatch"),
            (Failure::LinkRequired, "link_required"),
            (Failure::AlreadyLinked, "already_linked"),
            (Failure::ShopSuspended, "shop_suspended"),
            (Failure::Unavailable, "unavailable"),
        ];
        for (failure, code) in all {
            assert_eq!(failure.code(), code);
        }
        for purpose in [
            Purpose::SignIn,
            Purpose::SignUp,
            Purpose::Invite,
            Purpose::Link,
            Purpose::Confirm,
        ] {
            assert_eq!(Purpose::parse(purpose.as_str()), Some(purpose));
        }
        assert!(Purpose::Link.is_popup() && Purpose::Confirm.is_popup());
        assert!(!Purpose::SignIn.is_popup());
        assert_eq!(Purpose::parse("admin"), None);
    }

    #[test]
    fn key_set_parsing_keeps_only_rs256_signing_keys() {
        let good: serde_json::Value = serde_json::from_str(&jwks_for(&["k"])).unwrap();
        let key = good["keys"][0].clone();
        let variant = |change: &dyn Fn(&mut serde_json::Value)| {
            let mut jwk = key.clone();
            change(&mut jwk);
            jwk
        };
        let set = serde_json::json!({ "keys": [
            key.clone(),
            variant(&|k| { k["kid"] = "ec".into(); k["kty"] = "EC".into(); }),
            variant(&|k| { k["kid"] = "rs512".into(); k["alg"] = "RS512".into(); }),
            variant(&|k| { k["kid"] = "enc".into(); k["use"] = "enc".into(); }),
            variant(&|k| { k["kid"] = "short".into(); k["n"] = "AQAB".into(); }),
            variant(&|k| { k.as_object_mut().unwrap().remove("kid"); }),
        ]});
        let keys = parse_jwks(set.to_string().as_bytes()).expect("one usable key");
        assert_eq!(keys.keys().collect::<Vec<_>>(), vec!["k"]);
        let none = serde_json::json!({ "keys": [variant(&|k| k["kty"] = "EC".into())] });
        assert_eq!(
            parse_jwks(none.to_string().as_bytes()).err(),
            Some(GoogleError::Unavailable("key set empty"))
        );
        assert_eq!(
            cache_max_age("public, max-age=19581, must-revalidate"),
            Some(Duration::from_secs(19581))
        );
        assert_eq!(cache_max_age("no-store"), None);
    }

    #[test]
    fn pkce_and_tokens_have_fixed_shapes() {
        let verifier = code_verifier("state", "binding");
        assert_eq!(verifier.len(), 43);
        assert_ne!(verifier, code_verifier("state", "other-binding"));
        assert_eq!(code_challenge(&verifier).len(), 43);
        let binding = new_binding_value();
        assert!(is_binding_value(&binding));
        assert!(!is_binding_value("short"));
        assert!(is_flow_id(&new_id()));
        assert!(!is_flow_id("not-a-flow"));
    }

    #[tokio::test]
    async fn code_exchange_maps_google_answers() {
        let mock = MockGoogle::start();
        let config = mock.config(APP);
        let flow = ConsumedFlow {
            flow_id: new_id(),
            purpose: Purpose::SignIn,
            nonce: NONCE.to_string(),
            business_name: None,
            invitation_token_hash: None,
            session_id: None,
            identity_id: None,
            code_verifier: code_verifier("state", "binding"),
        };
        mock.answer_id_token(&id_token("sub-9", "nine@gmail.com", NONCE));
        let identity = config
            .exchange_and_verify(&flow, "auth-code")
            .await
            .expect("exchanged");
        assert_eq!(identity.subject, "sub-9");
        let sent = mock.token_requests().pop().expect("token request");
        let form: HashMap<String, String> = url::form_urlencoded::parse(sent.as_bytes())
            .into_owned()
            .collect();
        assert_eq!(form["code"], "auth-code");
        assert_eq!(form["grant_type"], "authorization_code");
        assert_eq!(form["code_verifier"], flow.code_verifier);
        assert_eq!(
            form["redirect_uri"],
            "http://127.0.0.1:5173/api/auth/google/callback"
        );

        mock.answer_token(400, r#"{"error":"invalid_grant"}"#.to_string());
        assert_eq!(
            config.exchange_and_verify(&flow, "auth-code").await.err(),
            Some(GoogleError::Rejected("code exchange refused"))
        );
        mock.answer_token(503, "{}".to_string());
        assert_eq!(
            config.exchange_and_verify(&flow, "auth-code").await.err(),
            Some(GoogleError::Unavailable("token endpoint error"))
        );
        mock.answer_token(200, r#"{"access_token":"x"}"#.to_string());
        assert_eq!(
            config.exchange_and_verify(&flow, "auth-code").await.err(),
            Some(GoogleError::Unavailable("token response shape"))
        );
        // A token minted for another sign-in attempt fails the nonce check.
        mock.answer_id_token(&id_token("sub-9", "nine@gmail.com", "someone-elses-nonce"));
        assert_eq!(
            config.exchange_and_verify(&flow, "auth-code").await.err(),
            Some(GoogleError::Rejected("nonce"))
        );
    }

    #[test]
    fn authorization_url_carries_pkce_and_hint() {
        let config = super::testing::base_config(APP);
        let url = config.authorization_url("st", "nn", "cc", Some("a@gmail.com"));
        let parsed = reqwest::Url::parse(&url).unwrap();
        assert_eq!(parsed.host_str(), Some("accounts.google.com"));
        let query: HashMap<String, String> = parsed.query_pairs().into_owned().collect();
        assert_eq!(query["client_id"], CLIENT_ID);
        assert_eq!(query["code_challenge_method"], "S256");
        assert_eq!(query["code_challenge"], "cc");
        assert_eq!(query["state"], "st");
        assert_eq!(query["nonce"], "nn");
        assert_eq!(query["scope"], "openid email profile");
        assert_eq!(query["prompt"], "select_account");
        assert_eq!(query["login_hint"], "a@gmail.com");
    }
}

//! AI answers (`docs/specs/ai.md`): who pays, plans, questions, a shop's own
//! key and the stops. This file holds the server's AI settings, read once at
//! startup, and the words every other part shares. Producing an answer lives
//! beside it.

pub(crate) mod keys;
pub(crate) mod ledger;
pub(crate) mod lookups;
pub(crate) mod models;
pub(crate) mod names;
pub(crate) mod notices;
pub(crate) mod plans;
pub(crate) mod run;
pub(crate) mod settings;

use std::fmt;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use axum::http::StatusCode;
use serde_json::{Value, json};
use tokio::sync::Semaphore;
use url::{Host, Url};

use crate::auth::console::factor::named_key_from_value;
use crate::auth::extract::AuthUser;
use crate::auth::rate_limit::{ASK_MAX, AskThrottle, CHAT_SEARCH_MAX};
use crate::domain::agents::Person;
use crate::error::AppError;

const KAWAVE_KEY_ENV: &str = "KHANECT_AI_OPENAI_KEY";
const SEAL_KEY_ENV: &str = "KHANECT_AI_SEAL_KEY";

/// Whether Kawave can sell its AI to this shop. The Console keeps no record
/// of the original shop, so nobody could note its payment.
pub(crate) fn sells_to(business_id: &str) -> bool {
    business_id != crate::tenancy::LEGACY_BUSINESS_ID
}

/// Questions answered at once on the whole server.
pub(crate) const SERVER_QUESTIONS: usize = 8;
/// Well inside the 5 minutes after which the sweep gives a question back.
const ANSWER_LIMIT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Provider {
    OpenAi,
    DeepSeek,
}

impl Provider {
    pub(crate) const ALL: [Provider; 2] = [Provider::OpenAi, Provider::DeepSeek];

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Provider::OpenAi => "openai",
            Provider::DeepSeek => "deepseek",
        }
    }

    pub(crate) fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|one| one.as_str() == value)
    }

    fn official_url(self) -> &'static str {
        match self {
            Provider::OpenAi => "https://api.openai.com/v1",
            Provider::DeepSeek => "https://api.deepseek.com",
        }
    }

    fn default_model(self) -> &'static str {
        match self {
            Provider::OpenAi => "gpt-6-luna",
            Provider::DeepSeek => "deepseek-flash",
        }
    }

    fn url_env(self) -> &'static str {
        match self {
            Provider::OpenAi => "KHANECT_AI_OPENAI_URL",
            Provider::DeepSeek => "KHANECT_AI_DEEPSEEK_URL",
        }
    }

    fn model_env(self) -> &'static str {
        match self {
            Provider::OpenAi => "KHANECT_AI_OPENAI_MODEL",
            Provider::DeepSeek => "KHANECT_AI_DEEPSEEK_MODEL",
        }
    }
}

/// Who pays for a shop's answers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Payer {
    Off,
    Kawave,
    OwnKey,
}

impl Payer {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Payer::Off => "off",
            Payer::Kawave => "kawave",
            Payer::OwnKey => "own_key",
        }
    }

    /// A stored payer; anything unknown reads as off.
    pub(crate) fn stored(value: &str) -> Self {
        match value {
            "kawave" => Payer::Kawave,
            "own_key" => Payer::OwnKey,
            _ => Payer::Off,
        }
    }
}

/// Why a question that was taken has no answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StopCode {
    KeyRefused,
    KeyNoCredit,
    ServiceDown,
    TooSlow,
    Empty,
    Interrupted,
    Stopped,
}

impl StopCode {
    const ALL: [StopCode; 7] = [
        StopCode::KeyRefused,
        StopCode::KeyNoCredit,
        StopCode::ServiceDown,
        StopCode::TooSlow,
        StopCode::Empty,
        StopCode::Interrupted,
        StopCode::Stopped,
    ];

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            StopCode::KeyRefused => "ai_key_refused",
            StopCode::KeyNoCredit => "ai_key_no_credit",
            StopCode::ServiceDown => "ai_service_down",
            StopCode::TooSlow => "ai_too_slow",
            StopCode::Empty => "ai_empty",
            StopCode::Interrupted => "ai_interrupted",
            StopCode::Stopped => "ai_stopped",
        }
    }

    /// A stored code; anything unknown reads as the service being down.
    pub(crate) fn stored(value: &str) -> Self {
        Self::ALL
            .into_iter()
            .find(|code| code.as_str() == value)
            .unwrap_or(StopCode::ServiceDown)
    }
}

/// A provider key in memory. It prints as "[set]" and serializes nowhere.
#[derive(Clone)]
pub(crate) struct SecretKey(String);

impl SecretKey {
    /// A key as typed: 16 to 400 printable characters with no spaces, so it
    /// is always a valid header value.
    pub(crate) fn parse(raw: &str) -> Option<Self> {
        let key = raw.trim();
        ((16..=400).contains(&key.len()) && key.bytes().all(|byte| byte.is_ascii_graphic()))
            .then(|| Self(key.to_string()))
    }

    pub(crate) fn expose(&self) -> &str {
        &self.0
    }

    pub(crate) fn last_four(&self) -> &str {
        &self.0[self.0.len() - 4..]
    }
}

impl fmt::Debug for SecretKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[set]")
    }
}

/// Where one provider is reached and which model answers.
struct Endpoint {
    /// `None` when the configured address was refused.
    url: Option<String>,
    loopback: bool,
    model: String,
    http: OnceLock<Option<reqwest::Client>>,
}

/// The server's AI settings, read once at startup.
pub(crate) struct AiConfig {
    seal_key: Option<[u8; 32]>,
    kawave_key: Option<SecretKey>,
    openai: Endpoint,
    deepseek: Endpoint,
    warnings: Vec<String>,
    /// `SERVER_QUESTIONS` places for the whole server: hold one permit while
    /// a question is being answered, and answer `ai_busy` without one.
    pub(crate) slots: Arc<Semaphore>,
    /// Holds back one person who keeps asking, before anything is locked.
    asks: AskThrottle,
    /// The same for searches of a person's chats.
    searches: AskThrottle,
    /// How long one answer may take. Only tests change it.
    pub(crate) answer_limit: Duration,
    /// The next words of an answer panic.
    #[cfg(test)]
    pub(crate) breaks_off: std::sync::atomic::AtomicBool,
}

impl fmt::Debug for AiConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AiConfig")
            .field("seal_key_set", &self.seal_key.is_some())
            .field("kawave_key_set", &self.kawave_key.is_some())
            .field("openai_on", &self.openai.url.is_some())
            .field("deepseek_on", &self.deepseek.url.is_some())
            .finish_non_exhaustive()
    }
}

impl AiConfig {
    pub(crate) fn from_env() -> Self {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    /// No Kawave key and no seal key: every question is refused.
    pub(crate) fn disabled() -> Self {
        Self::from_lookup(|_| None)
    }

    pub(crate) fn from_lookup(read: impl Fn(&str) -> Option<String>) -> Self {
        let mut warnings = Vec::new();
        let set = |name: &str| {
            read(name)
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
        };
        let seal_key = named_key_from_value(SEAL_KEY_ENV, set(SEAL_KEY_ENV).as_deref())
            .unwrap_or_else(|error| {
                warnings.push(format!("shops cannot use their own AI key: {error}"));
                None
            });
        let kawave_key = set(KAWAVE_KEY_ENV).and_then(|raw| {
            let key = SecretKey::parse(&raw);
            if key.is_none() {
                warnings.push(format!("Kawave AI is off: invalid {KAWAVE_KEY_ENV}"));
            }
            key
        });
        let mut endpoint = |provider: Provider| {
            let url = match set(provider.url_env()) {
                None => Some((provider.official_url().to_string(), false)),
                Some(raw) => checked_address(provider, &raw).or_else(|| {
                    warnings.push(format!(
                        "{} is not the provider's own https address or a loopback address; {} is off",
                        provider.url_env(),
                        provider.as_str()
                    ));
                    None
                }),
            };
            let model = set(provider.model_env())
                .filter(|name| {
                    let valid = model_name_valid(name);
                    if !valid {
                        warnings.push(format!(
                            "invalid {}; using {}",
                            provider.model_env(),
                            provider.default_model()
                        ));
                    }
                    valid
                })
                .unwrap_or_else(|| provider.default_model().to_string());
            Endpoint {
                loopback: url.as_ref().is_some_and(|(_, loopback)| *loopback),
                url: url.map(|(address, _)| address),
                model,
                http: OnceLock::new(),
            }
        };
        let openai = endpoint(Provider::OpenAi);
        let deepseek = endpoint(Provider::DeepSeek);
        Self {
            seal_key,
            kawave_key,
            openai,
            deepseek,
            warnings,
            slots: Arc::new(Semaphore::new(SERVER_QUESTIONS)),
            asks: AskThrottle::default(),
            searches: AskThrottle::default(),
            answer_limit: ANSWER_LIMIT,
            #[cfg(test)]
            breaks_off: Default::default(),
        }
    }

    /// Count one question this person sends, whatever becomes of it, and
    /// refuse it when they sent too many in the last minute.
    pub(crate) fn admit(&self, user: &AuthUser) -> Result<(), AppError> {
        if self
            .asks
            .allow(run::shop_of(user), &user.id, ASK_MAX, Instant::now())
        {
            Ok(())
        } else {
            let is_owner = Person::of(user).is_owner;
            Err(Refusal::Busy.error(is_owner, json!({})))
        }
    }

    /// Count one search of this person's chats, or refuse it.
    pub(crate) fn admit_search(&self, user: &AuthUser) -> Result<(), AppError> {
        self.searches
            .allow(
                run::shop_of(user),
                &user.id,
                CHAT_SEARCH_MAX,
                Instant::now(),
            )
            .then_some(())
            .ok_or_else(AppError::cooldown_limited)
    }

    fn endpoint(&self, provider: Provider) -> &Endpoint {
        match provider {
            Provider::OpenAi => &self.openai,
            Provider::DeepSeek => &self.deepseek,
        }
    }

    pub(crate) fn model_name(&self, provider: Provider) -> &str {
        &self.endpoint(provider).model
    }

    /// The provider's checked address and its client, or `None` when the
    /// provider is off on this server.
    pub(crate) fn reach(&self, provider: Provider) -> Option<(&str, reqwest::Client)> {
        let endpoint = self.endpoint(provider);
        let url = endpoint.url.as_deref()?;
        let http = endpoint
            .http
            .get_or_init(|| crate::outbound::ai_client(!endpoint.loopback).ok())
            .clone()?;
        Some((url, http))
    }

    pub(crate) fn kawave_key_set(&self) -> bool {
        self.kawave_key.is_some()
    }

    pub(crate) fn seal_key_set(&self) -> bool {
        self.seal_key.is_some()
    }

    /// Kawave's key with its provider, when the server can use it.
    pub(crate) fn kawave(&self) -> Option<(Provider, &SecretKey)> {
        let key = self.kawave_key.as_ref()?;
        self.openai.url.as_ref()?;
        Some((Provider::OpenAi, key))
    }

    /// The key that seals shop keys, when `provider` can be used with one.
    pub(crate) fn own_key_seal(&self, provider: Provider) -> Option<&[u8; 32]> {
        self.endpoint(provider).url.as_ref()?;
        self.seal_key.as_ref()
    }

    pub(crate) fn own_key_providers(&self) -> Vec<&'static str> {
        Provider::ALL
            .into_iter()
            .filter(|provider| self.own_key_seal(*provider).is_some())
            .map(Provider::as_str)
            .collect()
    }

    /// Say once at start what is on. Never a value.
    pub(crate) fn log(&self) {
        for warning in &self.warnings {
            tracing::warn!("{warning}");
        }
        if self.openai.loopback || self.deepseek.loopback {
            tracing::warn!("AI answers go to a loopback address; this is for tests only");
        }
        if self.kawave().is_some() {
            tracing::info!("Kawave AI is on with the model {}", self.openai.model);
        } else {
            tracing::info!("Kawave AI is off; set {KAWAVE_KEY_ENV} to turn it on");
        }
        let providers = self.own_key_providers();
        if providers.is_empty() {
            tracing::info!("shops cannot use their own AI key; set {SEAL_KEY_ENV} to allow it");
        } else {
            tracing::info!(
                "shops may use their own AI key with {}",
                providers.join(" or ")
            );
        }
    }

    #[cfg(test)]
    pub(crate) fn warnings(&self) -> &[String] {
        &self.warnings
    }

    /// Both providers at a stand-in address, for tests.
    #[cfg(test)]
    pub(crate) fn for_tests(base: &str, kawave_key: Option<&str>, seal: bool) -> Self {
        use base64::Engine;
        let sealed = base64::engine::general_purpose::STANDARD.encode([7_u8; 32]);
        Self::from_lookup(|name| match name {
            "KHANECT_AI_OPENAI_URL" => Some(format!("{base}/v1")),
            "KHANECT_AI_DEEPSEEK_URL" => Some(base.to_string()),
            KAWAVE_KEY_ENV => kawave_key.map(str::to_string),
            SEAL_KEY_ENV => seal.then(|| sealed.clone()),
            _ => None,
        })
    }
}

fn model_name_valid(name: &str) -> bool {
    name.len() <= 100
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._:/-".contains(&byte))
}

/// The address to use and whether it is loopback: the provider's own host
/// over https on its usual port, or a loopback IP address for tests.
fn checked_address(provider: Provider, raw: &str) -> Option<(String, bool)> {
    let url = Url::parse(raw).ok()?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let loopback = match url.host()? {
        Host::Ipv4(ip) => ip.is_loopback(),
        Host::Ipv6(ip) => ip.is_loopback(),
        Host::Domain(_) => false,
    };
    let official = Url::parse(provider.official_url()).ok()?;
    let allowed = if loopback {
        matches!(url.scheme(), "http" | "https")
    } else {
        url.scheme() == "https"
            && url.host_str() == official.host_str()
            && url.port_or_known_default() == official.port_or_known_default()
    };
    allowed.then(|| (url.as_str().trim_end_matches('/').to_string(), loopback))
}

/// Why a question was refused before it was saved. Only an owner reads the
/// cause and its details; others are sent to the owner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Refusal {
    Off,
    Paused,
    PlanEnded,
    NoPlan,
    LimitReached,
    PersonLimit,
    MonthLimit,
    KeyProblem,
    AnswerPending,
    Busy,
}

impl Refusal {
    fn code(self) -> &'static str {
        match self {
            Refusal::Off => "ai_off",
            Refusal::Paused => "ai_paused",
            Refusal::PlanEnded => "ai_plan_ended",
            Refusal::NoPlan => "ai_no_plan",
            Refusal::LimitReached => "ai_limit_reached",
            Refusal::PersonLimit => "ai_person_limit",
            Refusal::MonthLimit => "ai_month_limit",
            Refusal::KeyProblem => "ai_key_problem",
            Refusal::AnswerPending => "ai_answer_pending",
            Refusal::Busy => "ai_busy",
        }
    }

    fn status(self) -> StatusCode {
        match self {
            Refusal::Paused => StatusCode::SERVICE_UNAVAILABLE,
            Refusal::Busy => StatusCode::TOO_MANY_REQUESTS,
            _ => StatusCode::CONFLICT,
        }
    }

    /// Something the person who asked can read whoever they are.
    fn for_everyone(self) -> bool {
        matches!(
            self,
            Refusal::PersonLimit | Refusal::AnswerPending | Refusal::Busy
        )
    }

    fn message(self, is_owner: bool) -> &'static str {
        match self {
            Refusal::PersonLimit => "You have used all the questions your shop gives one person.",
            Refusal::AnswerPending => "Wait for the last answer before you ask again.",
            Refusal::Busy => "Too many questions right now. Wait a few minutes, then try again.",
            Refusal::Off if !is_owner => {
                "AI answers are not on in this shop. Ask the owner to turn them on."
            }
            _ if !is_owner => "AI answers are not available right now. Ask the owner.",
            Refusal::Off => "AI answers are off. Turn them on in Settings.",
            Refusal::Paused => "Kawave AI is not available right now. Try again later.",
            Refusal::PlanEnded => "Your AI plan has ended. Renew it in Settings.",
            Refusal::NoPlan => "Your shop has no AI plan yet. Choose one in Settings.",
            Refusal::LimitReached => "Your shop has used all its AI questions.",
            Refusal::MonthLimit => "Your shop has reached its AI limit for this month.",
            Refusal::KeyProblem => "Your AI key does not work now. Check it in Settings.",
        }
    }

    /// The refusal, with `more` (an object) in its details.
    pub(crate) fn error(self, is_owner: bool, more: Value) -> AppError {
        let mut details = json!({ "owner": is_owner });
        if (is_owner || self.for_everyone())
            && let (Some(details), Value::Object(more)) = (details.as_object_mut(), more)
        {
            details.extend(more);
        }
        let mut error = AppError::new(self.status(), self.code(), self.message(is_owner));
        error.details = Some(details);
        error
    }
}

#[cfg(test)]
mod tests {
    use base64::Engine;

    use super::*;

    fn config(pairs: &[(&str, &str)]) -> AiConfig {
        AiConfig::from_lookup(|name| {
            pairs
                .iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| (*value).to_string())
        })
    }

    fn seal() -> String {
        base64::engine::general_purpose::STANDARD.encode([9_u8; 32])
    }

    #[test]
    fn nothing_set_is_off_without_warnings() {
        let config = config(&[]);
        assert!(config.kawave().is_none());
        assert!(config.own_key_providers().is_empty());
        assert!(config.warnings().is_empty());
        assert_eq!(config.slots.available_permits(), 8);
        assert_eq!(config.model_name(Provider::OpenAi), "gpt-6-luna");
        assert_eq!(config.model_name(Provider::DeepSeek), "deepseek-flash");
    }

    #[test]
    fn good_values_turn_both_payers_on() {
        let seal = seal();
        let config = config(&[
            (KAWAVE_KEY_ENV, "test-key-not-a-real-one"),
            (SEAL_KEY_ENV, &seal),
            ("KHANECT_AI_OPENAI_MODEL", "another-model"),
        ]);
        assert!(config.kawave().is_some());
        assert_eq!(config.own_key_providers(), ["openai", "deepseek"]);
        assert_eq!(config.model_name(Provider::OpenAi), "another-model");
        assert_eq!(
            config.reach(Provider::OpenAi).map(|(url, _)| url),
            Some("https://api.openai.com/v1")
        );
    }

    #[test]
    fn bad_values_warn_without_the_value_and_turn_the_part_off() {
        let config = config(&[
            (KAWAVE_KEY_ENV, "has a SPACEVALUE in it here"),
            (SEAL_KEY_ENV, "SHORTVALUE"),
            ("KHANECT_AI_OPENAI_URL", "https://evil.example/HOSTVALUE"),
            ("KHANECT_AI_DEEPSEEK_MODEL", "bad MODELVALUE"),
        ]);
        assert!(config.kawave().is_none());
        assert!(config.own_key_providers().is_empty());
        assert!(config.reach(Provider::OpenAi).is_none());
        assert_eq!(config.model_name(Provider::DeepSeek), "deepseek-flash");
        assert_eq!(config.warnings().len(), 4);
        for warning in config.warnings() {
            assert!(!warning.contains("VALUE"), "{warning}");
        }
    }

    #[test]
    fn only_the_official_host_or_loopback_is_accepted() {
        let ok = |raw| checked_address(Provider::OpenAi, raw);
        assert_eq!(
            ok("https://api.openai.com/v1/"),
            Some(("https://api.openai.com/v1".into(), false))
        );
        assert_eq!(
            ok("http://127.0.0.1:9000/v1"),
            Some(("http://127.0.0.1:9000/v1".into(), true))
        );
        assert_eq!(
            ok("http://[::1]:9000"),
            Some(("http://[::1]:9000".into(), true))
        );
        for refused in [
            "http://api.openai.com/v1",
            "https://api.openai.com:8443/v1",
            "https://api.openai.com.evil.example/v1",
            "https://eu.api.openai.com/v1",
            "https://user:pass@api.openai.com/v1",
            "https://api.openai.com/v1?key=1",
            "https://api.deepseek.com",
            "http://localhost:9000",
            "http://10.0.0.1",
            "ftp://127.0.0.1",
            "not an address",
        ] {
            assert_eq!(ok(refused), None, "{refused}");
        }
    }

    #[test]
    fn debug_shows_only_what_is_set() {
        let seal = seal();
        let secret = "test-key-not-a-real-one";
        let config = config(&[(KAWAVE_KEY_ENV, secret), (SEAL_KEY_ENV, &seal)]);
        let shown = format!("{config:?} {:?}", config.kawave());
        assert!(shown.contains("kawave_key_set: true"));
        assert!(!shown.contains(secret) && !shown.contains(&seal));
    }

    #[test]
    fn a_typed_key_is_trimmed_and_checked() {
        let key = SecretKey::parse("  test-key-0123456789  ").expect("key");
        assert_eq!(key.expose(), "test-key-0123456789");
        assert_eq!(key.last_four(), "6789");
        assert!(SecretKey::parse("short").is_none());
        assert!(SecretKey::parse("test key with spaces").is_none());
        assert!(SecretKey::parse("test-key-\u{e9}-0123456789").is_none());
        assert!(SecretKey::parse(&"k".repeat(401)).is_none());
    }

    #[test]
    fn only_an_owner_reads_the_cause() {
        let details = json!({ "resets_at": "soon" });
        let owner = Refusal::LimitReached.error(true, details.clone());
        assert_eq!(owner.details.unwrap()["resets_at"], "soon");
        let other = Refusal::LimitReached.error(false, details.clone());
        assert_eq!(other.details, Some(json!({ "owner": false })));
        assert!(other.message.contains("Ask the owner"));
        let own_limit = Refusal::PersonLimit.error(false, details);
        assert_eq!(own_limit.details.unwrap()["resets_at"], "soon");
    }
}

//! Product look-up for Scan to fill in Add item. When the shop's own
//! records miss, a retail barcode or a phone's TAC (the first 8 IMEI
//! digits; the full IMEI never leaves the server) is asked of outside
//! sources in order. A quota error, refusal, timeout or failure from one
//! source rests it and moves to the next, so staff only ever see an answer
//! or nothing. Answers are kept in memory for a day so a repeated scan
//! spends no quota. Logs name the source, never the code.

mod facts;
mod providers;
mod tac_file;
#[cfg(test)]
mod tests;

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub use facts::ProductFacts;
use providers::{Provider, ProviderFailure};

/// Longest wait for one source.
const PROVIDER_TIMEOUT: Duration = Duration::from_secs(3);
/// Longest wait for the whole chain, so Scan to fill stays quick.
const LOOKUP_BUDGET: Duration = Duration::from_secs(6);
const CACHE_ENTRIES: usize = 4096;
const FOUND_FOR: Duration = Duration::from_secs(24 * 60 * 60);
const MISSED_FOR: Duration = Duration::from_secs(60 * 60);
/// Rest after a quota error that does not say when to come back.
const LIMITED_REST: Duration = Duration::from_secs(15 * 60);
const SHORTEST_REST: Duration = Duration::from_secs(30);
const LONGEST_REST: Duration = Duration::from_secs(24 * 60 * 60);
/// Rest after a refused key or account, which needs an operator.
const REFUSED_REST: Duration = Duration::from_secs(60 * 60);
/// Rest after a timeout, server error or unreadable answer.
const UNAVAILABLE_REST: Duration = Duration::from_secs(60);
const PACING_WINDOW: Duration = Duration::from_secs(60);

/// What may be asked of outside sources.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum LookupCode {
    /// A retail barcode: GTIN-8, UPC-A, EAN-13 or GTIN-14 with a valid
    /// check digit. A shop's own codes never leave.
    Barcode(String),
    /// The 8-digit Type Allocation Code that starts an IMEI.
    Tac(String),
}

impl LookupCode {
    pub fn barcode(code: &str) -> Option<Self> {
        let code = code.trim();
        (matches!(code.len(), 8 | 12 | 13 | 14) && gtin_check_digit_is_valid(code))
            .then(|| Self::Barcode(code.to_owned()))
    }

    pub fn tac(code: &str) -> Option<Self> {
        let code = code.trim();
        (code.len() == 8 && code.bytes().all(|byte| byte.is_ascii_digit()))
            .then(|| Self::Tac(code.to_owned()))
    }

    fn value(&self) -> &str {
        match self {
            Self::Barcode(code) | Self::Tac(code) => code,
        }
    }
}

fn gtin_check_digit_is_valid(code: &str) -> bool {
    if !code.bytes().all(|byte| byte.is_ascii_digit()) {
        return false;
    }
    let digits: Vec<u32> = code.bytes().map(|byte| u32::from(byte - b'0')).collect();
    let (check, body) = digits.split_last().expect("code has digits");
    let sum: u32 = body
        .iter()
        .rev()
        .enumerate()
        .map(|(index, digit)| if index % 2 == 0 { digit * 3 } else { *digit })
        .sum();
    (10 - sum % 10) % 10 == *check
}

/// An outside source's answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LookupAnswer {
    pub source: &'static str,
    pub source_name: &'static str,
    pub facts: ProductFacts,
}

#[derive(Debug, Default)]
struct SourceState {
    resting_until: Option<Instant>,
    recent_calls: VecDeque<Instant>,
}

struct CacheEntry {
    stored: Instant,
    answer: Option<LookupAnswer>,
}

#[derive(Default)]
struct LookupState {
    cache: HashMap<LookupCode, CacheEntry>,
    sources: Vec<SourceState>,
}

/// Monotonic time; tests move it forward to expire rests and cache
/// entries without waiting.
#[derive(Default)]
struct Clock {
    #[cfg(test)]
    offset: Mutex<Duration>,
}

impl Clock {
    fn now(&self) -> Instant {
        #[cfg(test)]
        {
            Instant::now() + *self.offset.lock().expect("clock lock")
        }
        #[cfg(not(test))]
        {
            Instant::now()
        }
    }

    #[cfg(test)]
    fn advance(&self, by: Duration) {
        *self.offset.lock().expect("clock lock") += by;
    }
}

pub struct ProductLookup {
    providers: Vec<Provider>,
    client: Option<reqwest::Client>,
    /// Setting problems, logged at start; each turns one source off and
    /// never stops the server.
    warnings: Vec<String>,
    state: Mutex<LookupState>,
    clock: Clock,
    provider_timeout: Duration,
    budget: Duration,
}

impl std::fmt::Debug for ProductLookup {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProductLookup")
            .field("sources", &self.source_ids())
            .finish_non_exhaustive()
    }
}

impl ProductLookup {
    /// Shop records only.
    pub fn disabled() -> Self {
        Self::with_providers(Vec::new(), None)
    }

    fn with_providers(providers: Vec<Provider>, client: Option<reqwest::Client>) -> Self {
        let sources = providers.iter().map(|_| SourceState::default()).collect();
        Self {
            providers,
            client,
            warnings: Vec::new(),
            state: Mutex::new(LookupState {
                cache: HashMap::new(),
                sources,
            }),
            clock: Clock::default(),
            provider_timeout: PROVIDER_TIMEOUT,
            budget: LOOKUP_BUDGET,
        }
    }

    pub fn from_env() -> Self {
        Self::from_map(&|key| std::env::var(key).ok())
    }

    pub fn from_map(lookup: &dyn Fn(&str) -> Option<String>) -> Self {
        let mut warnings = Vec::new();
        let providers = providers::configured(lookup, &mut warnings);
        let mut built = match crate::outbound::bounded_client(true) {
            Ok(client) if !providers.is_empty() => Self::with_providers(providers, Some(client)),
            Ok(_) => Self::disabled(),
            Err(_) => {
                warnings.push("product look-ups are off: the HTTP client failed".to_owned());
                Self::disabled()
            }
        };
        built.warnings = warnings;
        built
    }

    /// Sources answered by loopback test servers, with short waits.
    #[cfg(test)]
    fn for_tests(providers: Vec<Provider>, provider_timeout: Duration) -> Self {
        let client = crate::outbound::bounded_client(false).expect("test client");
        let mut lookup = Self::with_providers(providers, Some(client));
        lookup.provider_timeout = provider_timeout;
        lookup.budget = provider_timeout * 3;
        lookup
    }

    /// The sources in the order they are asked.
    pub fn source_ids(&self) -> Vec<&'static str> {
        self.providers.iter().map(Provider::id).collect()
    }

    pub fn warnings(&self) -> &[String] {
        &self.warnings
    }

    /// Asks the sources that know this kind of code, in order, and returns
    /// the first answer that names the product. An answer with only a
    /// brand is kept in case no later source does better.
    pub async fn lookup(&self, code: &LookupCode) -> Option<LookupAnswer> {
        if let Some(cached) = self.cached(code) {
            return cached;
        }
        let Some(client) = &self.client else {
            return None;
        };
        let started = Instant::now();
        let mut partial: Option<LookupAnswer> = None;
        // A miss is remembered only when every source really answered.
        let mut settled = true;
        for (index, provider) in self.providers.iter().enumerate() {
            if !provider.answers(code) {
                continue;
            }
            let remaining = self.budget.saturating_sub(started.elapsed());
            if remaining.is_zero() {
                settled = false;
                break;
            }
            if !self.take_turn(index, provider) {
                settled = false;
                continue;
            }
            let wait = self.provider_timeout.min(remaining);
            let outcome = match tokio::time::timeout(wait, provider.fetch(client, code)).await {
                Ok(outcome) => outcome,
                Err(_) => Err(ProviderFailure::Unavailable),
            };
            match outcome {
                Ok(Some(facts)) => {
                    let answer = LookupAnswer {
                        source: provider.id(),
                        source_name: provider.name(),
                        facts,
                    };
                    if answer.facts.names_product() {
                        self.remember(code, Some(answer.clone()));
                        return Some(answer);
                    }
                    partial.get_or_insert(answer);
                }
                Ok(None) => {}
                Err(failure) => {
                    settled = false;
                    self.rest(index, provider, failure);
                }
            }
        }
        if settled {
            self.remember(code, partial.clone());
        }
        partial
    }

    fn cached(&self, code: &LookupCode) -> Option<Option<LookupAnswer>> {
        let now = self.clock.now();
        let mut state = self.state.lock().expect("lookup lock");
        let entry = state.cache.get(code)?;
        let lasts = if entry.answer.is_some() {
            FOUND_FOR
        } else {
            MISSED_FOR
        };
        if now.duration_since(entry.stored) < lasts {
            return Some(entry.answer.clone());
        }
        state.cache.remove(code);
        None
    }

    fn remember(&self, code: &LookupCode, answer: Option<LookupAnswer>) {
        let now = self.clock.now();
        let mut state = self.state.lock().expect("lookup lock");
        if state.cache.len() >= CACHE_ENTRIES && !state.cache.contains_key(code) {
            state.cache.retain(|_, entry| {
                let lasts = if entry.answer.is_some() {
                    FOUND_FOR
                } else {
                    MISSED_FOR
                };
                now.duration_since(entry.stored) < lasts
            });
            if state.cache.len() >= CACHE_ENTRIES {
                let oldest = state
                    .cache
                    .iter()
                    .min_by_key(|(_, entry)| entry.stored)
                    .map(|(code, _)| code.clone());
                if let Some(oldest) = oldest {
                    state.cache.remove(&oldest);
                }
            }
        }
        state.cache.insert(
            code.clone(),
            CacheEntry {
                stored: now,
                answer,
            },
        );
    }

    /// False while the source rests or has used its calls for this
    /// minute; otherwise counts the call.
    fn take_turn(&self, index: usize, provider: &Provider) -> bool {
        let now = self.clock.now();
        let mut state = self.state.lock().expect("lookup lock");
        let source = &mut state.sources[index];
        if source.resting_until.is_some_and(|until| now < until) {
            return false;
        }
        source.resting_until = None;
        while source
            .recent_calls
            .front()
            .is_some_and(|call| now.duration_since(*call) >= PACING_WINDOW)
        {
            source.recent_calls.pop_front();
        }
        if let Some(per_minute) = provider.calls_per_minute()
            && source.recent_calls.len() >= per_minute
        {
            return false;
        }
        source.recent_calls.push_back(now);
        true
    }

    fn rest(&self, index: usize, provider: &Provider, failure: ProviderFailure) {
        let rest = match failure {
            ProviderFailure::Limited(wait) => wait
                .unwrap_or(LIMITED_REST)
                .clamp(SHORTEST_REST, LONGEST_REST),
            ProviderFailure::Refused => REFUSED_REST,
            ProviderFailure::Unavailable => UNAVAILABLE_REST,
        };
        match failure {
            ProviderFailure::Refused => tracing::warn!(
                source = provider.id(),
                rest_secs = rest.as_secs(),
                "product look-up source refused the request; check its key or account"
            ),
            _ => tracing::info!(
                source = provider.id(),
                rest_secs = rest.as_secs(),
                reason = failure.reason(),
                "product look-up source is resting"
            ),
        }
        let until = self.clock.now() + rest;
        let mut state = self.state.lock().expect("lookup lock");
        state.sources[index].resting_until = Some(until);
    }
}

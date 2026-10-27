//! Product look-up for Scan to fill in Add item. When the shop's own
//! records miss, a retail barcode or a phone's TAC (the first 8 IMEI
//! digits; the full IMEI never leaves the server) is asked of every
//! outside source that knows that kind of code, together, and their
//! answers are merged field by field (`merge`). A phone found by its TAC
//! with a model number is then asked of Open Icecat by brand and model
//! number for its specifications and photos. A quota error, refusal,
//! timeout or failure rests that source without holding up the others, so
//! staff only ever see an answer or nothing. Each source's answer is kept
//! (`product_lookup_answers`, or memory without a database), so a repeated
//! scan asks only the sources that have not answered. Logs name the
//! source, never the code.

mod facts;
mod merge;
mod providers;
mod tac_file;
#[cfg(test)]
mod tests;

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use futures_util::future::join_all;
use sqlx::PgPool;

pub use facts::ProductFacts;
pub use merge::{Alternative, Filled, LookupAnswer, Photo, SourceName};
use providers::{Provider, ProviderFailure};

/// Longest wait for one source.
const PROVIDER_TIMEOUT: Duration = Duration::from_secs(3);
/// Longest wait for a whole look-up, kept answers included, so Scan to
/// fill stays quick.
const LOOKUP_BUDGET: Duration = Duration::from_secs(6);
/// Longest wait for reading or keeping answers in the database.
const STORE_TIMEOUT: Duration = Duration::from_secs(1);
/// Source answers kept in memory when there is no database.
const MEMORY_ENTRIES: usize = 8192;
const FOUND_FOR: Duration = Duration::from_secs(30 * 24 * 60 * 60);
const MISSED_FOR: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// How often expired answers are removed from the database.
const PRUNE_EVERY: Duration = Duration::from_secs(60 * 60);
/// The layout of kept facts; raise it when a source's facts gain a field
/// so older rows are asked again.
const FACTS_FORMAT: i16 = 1;
/// Largest product photo fetched for staff to keep; Add item shrinks it
/// before saving.
const MAX_PHOTO_BYTES: usize = 8 * 1024 * 1024;
/// Longest wait for one product photo.
const PHOTO_TIMEOUT: Duration = Duration::from_secs(8);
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

    fn kind(&self) -> &'static str {
        match self {
            Self::Barcode(_) => "barcode",
            Self::Tac(_) => "tac",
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

#[derive(Debug, Default)]
struct SourceState {
    resting_until: Option<Instant>,
    recent_calls: VecDeque<Instant>,
}

/// One source's answer for one code; `facts` is none for a miss.
struct Kept {
    facts: Option<ProductFacts>,
    until: Instant,
}

/// Where source answers are kept between scans.
enum Store {
    /// This process only: tests, and a server without a database.
    Memory(Mutex<HashMap<(LookupCode, &'static str), Kept>>),
    /// `product_lookup_answers`, shared by restarts and every shop.
    Database(PgPool),
}

#[derive(Default)]
struct LookupState {
    sources: Vec<SourceState>,
    last_pruned: Option<Instant>,
}

/// Monotonic time; tests move it forward to expire rests and kept
/// answers without waiting.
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
    store: Store,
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
                sources,
                last_pruned: None,
            }),
            store: Store::Memory(Mutex::new(HashMap::new())),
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

    /// Keeps source answers in `product_lookup_answers` instead of memory.
    pub fn keeping_answers_in(mut self, control: PgPool) -> Self {
        self.store = Store::Database(control);
        self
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

    /// The sources in their set order, which decides whose value fills a
    /// field.
    pub fn source_ids(&self) -> Vec<&'static str> {
        self.providers.iter().map(Provider::id).collect()
    }

    pub fn warnings(&self) -> &[String] {
        &self.warnings
    }

    /// Merges what every source that knows this kind of code says about it.
    /// Kept answers are used as they are; the other sources are asked
    /// together, unless resting or paced, within the look-up budget.
    pub async fn lookup(&self, code: &LookupCode) -> Option<LookupAnswer> {
        let Some(client) = &self.client else {
            return None;
        };
        let started = Instant::now();
        let mut answers: Vec<Option<Option<ProductFacts>>> = vec![None; self.providers.len()];
        let mut kept = self.kept(code).await;
        let mut asked = Vec::new();
        for (index, provider) in self.providers.iter().enumerate() {
            if !provider.answers(code) {
                continue;
            }
            if let Some(facts) = kept.remove(provider.id()) {
                answers[index] = Some(facts);
            } else if self.take_turn(index, provider) {
                asked.push(index);
            }
        }
        let wait = self
            .provider_timeout
            .min(self.budget.saturating_sub(started.elapsed()));
        let fetched = join_all(asked.into_iter().map(|index| async move {
            let fetch = self.providers[index].fetch(client, code);
            let outcome = match tokio::time::timeout(wait, fetch).await {
                Ok(outcome) => outcome,
                Err(_) => Err(ProviderFailure::Unavailable),
            };
            (index, outcome)
        }))
        .await;
        let mut fresh = Vec::new();
        for (index, outcome) in fetched {
            let provider = &self.providers[index];
            match outcome {
                Ok(facts) => {
                    if !provider.is_local() {
                        fresh.push((provider.id(), facts.clone()));
                    }
                    answers[index] = Some(facts);
                }
                Err(failure) => self.rest(index, provider, failure),
            }
        }
        self.keep(code, fresh).await;
        let mut found: Vec<(SourceName, ProductFacts)> = self
            .providers
            .iter()
            .zip(answers)
            .filter_map(|(provider, answer)| Some((source_name(provider), answer.flatten()?)))
            .collect();
        if let Some(model) = self.enrich(client, code, &found, &mut kept, started).await {
            found.push(model);
        }
        merge::merge(found)
    }

    /// Asks the enriching source about the brand and model number the
    /// code's own sources found, within what is left of the budget. Its
    /// answer is kept under the code like any other.
    async fn enrich(
        &self,
        client: &reqwest::Client,
        code: &LookupCode,
        found: &[(SourceName, ProductFacts)],
        kept: &mut HashMap<&'static str, Option<ProductFacts>>,
        started: Instant,
    ) -> Option<(SourceName, ProductFacts)> {
        let (index, provider) = self
            .providers
            .iter()
            .enumerate()
            .find(|(_, provider)| provider.enriches(code))?;
        let brand = found.iter().find_map(|(_, facts)| facts.brand.as_deref())?;
        let model = found.iter().find_map(|(_, facts)| facts.model_number())?;
        if let Some(facts) = kept.remove(provider.id()) {
            return Some((source_name(provider), facts?));
        }
        let wait = self
            .provider_timeout
            .min(self.budget.saturating_sub(started.elapsed()));
        if wait.is_zero() || !self.take_turn(index, provider) {
            return None;
        }
        let outcome = tokio::time::timeout(wait, provider.enrich(client, brand, model))
            .await
            .unwrap_or(Err(ProviderFailure::Unavailable));
        match outcome {
            Ok(facts) => {
                self.keep(code, vec![(provider.id(), facts.clone())]).await;
                Some((source_name(provider), facts?))
            }
            Err(failure) => {
                self.rest(index, provider, failure);
                None
            }
        }
    }

    /// A product photo a look-up offered, for staff to keep: Open Icecat's
    /// image host only, no redirects, a JPEG, PNG or WebP picture of at most
    /// 8 MB. None when look-ups are off or the photo cannot be fetched.
    pub async fn photo(&self, url: &str) -> Option<LookupPhoto> {
        let client = self.client.as_ref()?;
        let url = providers::photo_url(url)?;
        tokio::time::timeout(PHOTO_TIMEOUT, fetch_photo(client, url))
            .await
            .ok()
            .flatten()
    }

    /// The fresh answers kept for this code, by source, enriching sources
    /// included. Local sources are never kept; a store problem is logged
    /// and counts as nothing kept.
    async fn kept(&self, code: &LookupCode) -> HashMap<&'static str, Option<ProductFacts>> {
        let mut kept = HashMap::new();
        let remote = self.providers.iter().filter(|provider| {
            (provider.answers(code) || provider.enriches(code)) && !provider.is_local()
        });
        if remote.clone().next().is_none() {
            return kept;
        }
        match &self.store {
            Store::Memory(memory) => {
                let now = self.clock.now();
                let memory = memory.lock().expect("lookup memory lock");
                for provider in remote {
                    if let Some(entry) = memory.get(&(code.clone(), provider.id()))
                        && now < entry.until
                    {
                        kept.insert(provider.id(), entry.facts.clone());
                    }
                }
            }
            Store::Database(pool) => {
                let query = sqlx::query_as::<_, (String, Option<serde_json::Value>)>(
                    "SELECT source, facts FROM product_lookup_answers
                     WHERE code_kind = $1 AND code = $2 AND format = $3 AND expires_at > now()",
                )
                .bind(code.kind())
                .bind(code.value())
                .bind(FACTS_FORMAT)
                .fetch_all(pool);
                let rows = match tokio::time::timeout(STORE_TIMEOUT, query).await {
                    Ok(Ok(rows)) => rows,
                    Ok(Err(error)) => {
                        tracing::warn!(%error, "kept product look-up answers could not be read");
                        return kept;
                    }
                    Err(_) => {
                        tracing::warn!("kept product look-up answers took too long to read");
                        return kept;
                    }
                };
                for (source, facts) in rows {
                    let Some(provider) = remote.clone().find(|provider| provider.id() == source)
                    else {
                        continue;
                    };
                    let facts = match facts.map(serde_json::from_value::<ProductFacts>) {
                        None => None,
                        Some(Ok(facts)) => Some(facts),
                        // An unreadable row is asked again.
                        Some(Err(_)) => continue,
                    };
                    kept.insert(provider.id(), facts);
                }
            }
        }
        kept
    }

    /// Keeps each source's new answer: found for 30 days, a miss for 7.
    async fn keep(&self, code: &LookupCode, fresh: Vec<(&'static str, Option<ProductFacts>)>) {
        if fresh.is_empty() {
            return;
        }
        match &self.store {
            Store::Memory(memory) => {
                let now = self.clock.now();
                let mut memory = memory.lock().expect("lookup memory lock");
                for (source, facts) in fresh {
                    let key = (code.clone(), source);
                    if memory.len() >= MEMORY_ENTRIES && !memory.contains_key(&key) {
                        memory.retain(|_, entry| now < entry.until);
                        if memory.len() >= MEMORY_ENTRIES {
                            let soonest = memory
                                .iter()
                                .min_by_key(|(_, entry)| entry.until)
                                .map(|(key, _)| key.clone());
                            if let Some(soonest) = soonest {
                                memory.remove(&soonest);
                            }
                        }
                    }
                    let lasts = if facts.is_some() {
                        FOUND_FOR
                    } else {
                        MISSED_FOR
                    };
                    memory.insert(
                        key,
                        Kept {
                            facts,
                            until: now + lasts,
                        },
                    );
                }
            }
            Store::Database(pool) => {
                let write = async {
                    for (source, facts) in fresh {
                        let lasts = if facts.is_some() {
                            FOUND_FOR
                        } else {
                            MISSED_FOR
                        };
                        sqlx::query(
                            "INSERT INTO product_lookup_answers
                                 (code_kind, code, source, facts, format, fetched_at, expires_at)
                             VALUES ($1, $2, $3, $4, $5, now(), now() + make_interval(secs => $6))
                             ON CONFLICT (code_kind, code, source) DO UPDATE
                             SET facts = EXCLUDED.facts, format = EXCLUDED.format,
                                 fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at",
                        )
                        .bind(code.kind())
                        .bind(code.value())
                        .bind(source)
                        .bind(facts.map(sqlx::types::Json))
                        .bind(FACTS_FORMAT)
                        .bind(lasts.as_secs_f64())
                        .execute(pool)
                        .await?;
                    }
                    if self.prune_due() {
                        sqlx::query("DELETE FROM product_lookup_answers WHERE expires_at <= now()")
                            .execute(pool)
                            .await?;
                    }
                    Ok::<(), sqlx::Error>(())
                };
                match tokio::time::timeout(STORE_TIMEOUT, write).await {
                    Ok(Ok(())) => {}
                    Ok(Err(error)) => {
                        tracing::warn!(%error, "product look-up answers could not be kept");
                    }
                    Err(_) => tracing::warn!("keeping product look-up answers took too long"),
                }
            }
        }
    }

    /// True at most once an hour, so expired rows go without a timer.
    fn prune_due(&self) -> bool {
        let now = self.clock.now();
        let mut state = self.state.lock().expect("lookup lock");
        if state
            .last_pruned
            .is_some_and(|last| now.duration_since(last) < PRUNE_EVERY)
        {
            return false;
        }
        state.last_pruned = Some(now);
        true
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

fn source_name(provider: &Provider) -> SourceName {
    SourceName {
        id: provider.id(),
        name: provider.name(),
    }
}

/// A fetched product photo and its sniffed type.
#[derive(Debug)]
pub struct LookupPhoto {
    pub mime: &'static str,
    pub bytes: Vec<u8>,
}

/// Reads the photo at `url`, at most `MAX_PHOTO_BYTES`, and keeps it only
/// when its bytes are a JPEG, PNG or WebP picture.
async fn fetch_photo(client: &reqwest::Client, url: reqwest::Url) -> Option<LookupPhoto> {
    let mut response = client.get(url).send().await.ok()?;
    if response.status() != reqwest::StatusCode::OK
        || response
            .content_length()
            .is_some_and(|length| length > MAX_PHOTO_BYTES as u64)
    {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > MAX_PHOTO_BYTES {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    let mime = if bytes.starts_with(b"\xff\xd8\xff") {
        "image/jpeg"
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else {
        return None;
    };
    Some(LookupPhoto { mime, bytes })
}

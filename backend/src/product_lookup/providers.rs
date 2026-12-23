//! The outside sources Scan to fill may ask: how each is turned on, how
//! it is asked and how its answer becomes Add item's fields. Each source
//! is optional; the keyless ones are on unless `KHANECT_PRODUCT_LOOKUPS`
//! says otherwise.

use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::header::{ACCEPT, AUTHORIZATION, HeaderMap, RETRY_AFTER, USER_AGENT};
use reqwest::{StatusCode, Url};
use serde_json::Value;

use super::LookupCode;
use super::facts::{
    ItemKind, MAX_PHOTOS, MODEL_NUMBER, ProductFacts, capacity_text, category_name, clean,
    kind_from_category, model_code, network_from_bands,
};
use super::tac_file::TacTable;
use crate::email::SecretString;

/// Open Products Facts asks every caller to name itself.
const AGENT: &str = concat!(
    "Khanect-Kawave/",
    env!("CARGO_PKG_VERSION"),
    " (+https://khanect.com)"
);
/// Largest answer read from a source; product records are a few KB.
const MAX_BODY: usize = 512 * 1024;
/// The only host product photos are offered from and fetched from: Open
/// Icecat's image server, whose photos shops may show and keep.
const PHOTO_HOST: &str = "images.icecat.biz";

/// Every source when `KHANECT_PRODUCT_LOOKUPS` is unset. All are asked
/// together; the order decides whose value fills a field when they differ.
/// Barcode and TAC sources never mix, so only the order within each kind
/// matters.
const DEFAULT_ORDER: &[&str] = &[
    "hicelltek",
    "tac_file",
    "icecat",
    "upcitemdb",
    "upcdatabase",
    "openproductsfacts",
];

/// Why a source gave no answer this time; it rests while the others answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum ProviderFailure {
    /// A rate or quota limit, with when to come back when the source says.
    Limited(Option<Duration>),
    /// The key or account was refused.
    Refused,
    /// Timed out, failed or answered in a way that cannot be read.
    Unavailable,
}

impl ProviderFailure {
    pub(super) fn reason(self) -> &'static str {
        match self {
            Self::Limited(_) => "limited",
            Self::Refused => "refused",
            Self::Unavailable => "unavailable",
        }
    }
}

pub(super) type Fetched = Result<Option<ProductFacts>, ProviderFailure>;

pub(super) enum Provider {
    /// A TAC list on the server's disk, such as Osmocom's CSV export.
    TacFile(Arc<TacTable>),
    HiCellTek {
        base: Url,
        key: SecretString,
    },
    Icecat {
        base: Url,
        username: String,
    },
    /// The trial without a key; the paid plan with one.
    UpcItemDb {
        base: Url,
        key: Option<SecretString>,
    },
    UpcDatabase {
        base: Url,
        token: SecretString,
    },
    OpenProductsFacts {
        base: Url,
    },
}

impl Provider {
    pub(super) fn id(&self) -> &'static str {
        match self {
            Self::TacFile(_) => "tac_file",
            Self::HiCellTek { .. } => "hicelltek",
            Self::Icecat { .. } => "icecat",
            Self::UpcItemDb { .. } => "upcitemdb",
            Self::UpcDatabase { .. } => "upcdatabase",
            Self::OpenProductsFacts { .. } => "openproductsfacts",
        }
    }

    /// The name the fill note gives: "Filled from UPCitemdb".
    pub(super) fn name(&self) -> &'static str {
        match self {
            Self::TacFile(_) => "the TAC database",
            Self::HiCellTek { .. } => "HiCellTek",
            Self::Icecat { .. } => "Open Icecat",
            Self::UpcItemDb { .. } => "UPCitemdb",
            Self::UpcDatabase { .. } => "UPC Database",
            Self::OpenProductsFacts { .. } => "Open Products Facts",
        }
    }

    /// Answers from the server's own disk, so they are never kept.
    pub(super) fn is_local(&self) -> bool {
        matches!(self, Self::TacFile(_))
    }

    pub(super) fn answers(&self, code: &LookupCode) -> bool {
        match self {
            Self::TacFile(_) | Self::HiCellTek { .. } => matches!(code, LookupCode::Tac(_)),
            _ => matches!(code, LookupCode::Barcode(_)),
        }
    }

    /// True when this source is asked about the model number the code's
    /// own sources found: Open Icecat, for a phone found by its TAC.
    pub(super) fn enriches(&self, code: &LookupCode) -> bool {
        matches!((self, code), (Self::Icecat { .. }, LookupCode::Tac(_)))
    }

    /// True for the one source whose answers carry photos staff may keep.
    pub(super) fn offers_photos(&self) -> bool {
        matches!(self, Self::Icecat { .. })
    }

    /// Calls allowed a minute, below the free limits every shop on this
    /// server shares: UPCitemdb's trial allows 6, Open Products Facts asks
    /// for at most 15.
    pub(super) fn calls_per_minute(&self) -> Option<usize> {
        match self {
            Self::UpcItemDb { key: None, .. } => Some(5),
            Self::OpenProductsFacts { .. } => Some(10),
            _ => None,
        }
    }

    pub(super) async fn fetch(&self, client: &reqwest::Client, code: &LookupCode) -> Fetched {
        let code = code.value();
        match self {
            Self::TacFile(table) => Ok(table.find(code)),
            Self::HiCellTek { base, key } => hicelltek(client, base, key, code).await,
            Self::Icecat { base, username } => icecat(client, base, username, code).await,
            Self::UpcItemDb { base, key } => upcitemdb(client, base, key.as_ref(), code).await,
            Self::UpcDatabase { base, token } => upcdatabase(client, base, token, code).await,
            Self::OpenProductsFacts { base } => open_products_facts(client, base, code).await,
        }
    }

    /// The model's facts by brand and model number. A TAC covers every
    /// storage size and color of a model, so only model-wide facts and
    /// photos are kept.
    pub(super) async fn enrich(
        &self,
        client: &reqwest::Client,
        brand: &str,
        model: &str,
    ) -> Fetched {
        let Self::Icecat { base, username } = self else {
            return Ok(None);
        };
        let facts = icecat_request(
            client,
            base,
            username,
            &[("Brand", brand), ("ProductCode", model)],
        )
        .await?;
        Ok(facts.map(|facts| ProductFacts {
            title: None,
            color: None,
            storage: None,
            memory: None,
            ..facts
        }))
    }
}

/// The sources `KHANECT_PRODUCT_LOOKUPS` and their keys turn on, in their
/// set order.
/// A listed source that is missing its key or file is skipped with a
/// warning; unset, every source that needs nothing more is on.
pub(super) fn configured(
    lookup: &dyn Fn(&str) -> Option<String>,
    warnings: &mut Vec<String>,
) -> Vec<Provider> {
    let setting = |key: &str| {
        lookup(key)
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
    };
    let (order, listed): (Vec<String>, bool) = match setting("KHANECT_PRODUCT_LOOKUPS") {
        None => (
            DEFAULT_ORDER.iter().map(|id| (*id).to_owned()).collect(),
            false,
        ),
        Some(list) if matches!(list.to_ascii_lowercase().as_str(), "off" | "none") => {
            return Vec::new();
        }
        Some(list) => (
            list.split(',')
                .map(|id| id.trim().to_ascii_lowercase())
                .filter(|id| !id.is_empty())
                .collect(),
            true,
        ),
    };
    let mut providers: Vec<Provider> = Vec::new();
    for id in order {
        if providers.iter().any(|provider| provider.id() == id) {
            continue;
        }
        match build(&id, &setting) {
            Ok(Some(provider)) => providers.push(provider),
            Ok(None) if listed => warnings.push(format!(
                "product look-up source {id} is off: {} is not set",
                requirement(&id)
            )),
            Ok(None) => {}
            Err(problem) => warnings.push(format!("product look-up source {id} is off: {problem}")),
        }
    }
    providers
}

fn requirement(id: &str) -> &'static str {
    match id {
        "tac_file" => "KHANECT_TAC_DATABASE_FILE",
        "hicelltek" => "KHANECT_HICELLTEK_KEY",
        "icecat" => "KHANECT_ICECAT_USERNAME",
        "upcdatabase" => "KHANECT_UPCDATABASE_TOKEN",
        _ => "nothing",
    }
}

fn build(id: &str, setting: &dyn Fn(&str) -> Option<String>) -> Result<Option<Provider>, String> {
    let secret = |key: &str| setting(key).map(SecretString::new);
    let base = |url: &str| Url::parse(url).expect("built-in source URL");
    Ok(match id {
        "tac_file" => match setting("KHANECT_TAC_DATABASE_FILE") {
            Some(path) => Some(Provider::TacFile(Arc::new(TacTable::load(
                std::path::Path::new(&path),
            )?))),
            None => None,
        },
        "hicelltek" => secret("KHANECT_HICELLTEK_KEY").map(|key| Provider::HiCellTek {
            base: base("https://imei.hicelltek.com/"),
            key,
        }),
        "icecat" => setting("KHANECT_ICECAT_USERNAME").map(|username| Provider::Icecat {
            base: base("https://live.icecat.biz/"),
            username,
        }),
        "upcitemdb" => Some(Provider::UpcItemDb {
            base: base("https://api.upcitemdb.com/"),
            key: secret("KHANECT_UPCITEMDB_KEY"),
        }),
        "upcdatabase" => secret("KHANECT_UPCDATABASE_TOKEN").map(|token| Provider::UpcDatabase {
            base: base("https://api.upcdatabase.org/"),
            token,
        }),
        "openproductsfacts" => Some(Provider::OpenProductsFacts {
            base: base("https://world.openproductsfacts.org/"),
        }),
        _ => return Err("unknown source name".to_owned()),
    })
}

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    body: Vec<u8>,
}

impl Reply {
    fn json(&self) -> Option<Value> {
        serde_json::from_slice(&self.body).ok()
    }
}

/// Sends with the shared headers and reads at most `MAX_BODY`. Errors
/// carry no URL, so a code never reaches a log.
async fn send(request: reqwest::RequestBuilder) -> Result<Reply, ProviderFailure> {
    let mut response = request
        .header(USER_AGENT, AGENT)
        .header(ACCEPT, "application/json")
        .send()
        .await
        .map_err(|_| ProviderFailure::Unavailable)?;
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| ProviderFailure::Unavailable)?
    {
        if body.len() + chunk.len() > MAX_BODY {
            return Err(ProviderFailure::Unavailable);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(Reply {
        status: response.status(),
        headers: response.headers().clone(),
        body,
    })
}

/// The failure a status means, shared by every source: a limit, a refused
/// key or a source that is down. Other statuses are read by the source.
fn failure_for(reply: &Reply) -> Option<ProviderFailure> {
    match reply.status {
        StatusCode::TOO_MANY_REQUESTS | StatusCode::PAYMENT_REQUIRED => {
            Some(ProviderFailure::Limited(retry_after(&reply.headers)))
        }
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Some(ProviderFailure::Refused),
        status if status.is_server_error() => Some(ProviderFailure::Unavailable),
        _ => None,
    }
}

/// `Retry-After` in seconds, which UPCitemdb sends as a fraction.
fn retry_after(headers: &HeaderMap) -> Option<Duration> {
    let seconds: f64 = headers
        .get(RETRY_AFTER)?
        .to_str()
        .ok()?
        .trim()
        .parse()
        .ok()?;
    (seconds.is_finite() && seconds >= 0.0).then(|| Duration::from_secs(seconds.ceil() as u64))
}

/// `X-RateLimit-Reset` as a Unix time, which UPCitemdb sends with its
/// daily limit.
fn reset_after(headers: &HeaderMap) -> Option<Duration> {
    let reset: u64 = headers
        .get("x-ratelimit-reset")?
        .to_str()
        .ok()?
        .trim()
        .parse()
        .ok()?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
    reset.checked_sub(now).map(Duration::from_secs)
}

fn text<'a>(value: &'a Value, pointer: &str) -> Option<&'a str> {
    value.pointer(pointer).and_then(Value::as_str)
}

fn joined(base: &Url, path: &str) -> Result<Url, ProviderFailure> {
    base.join(path).map_err(|_| ProviderFailure::Unavailable)
}

async fn upcitemdb(
    client: &reqwest::Client,
    base: &Url,
    key: Option<&SecretString>,
    code: &str,
) -> Fetched {
    let path = if key.is_some() {
        "prod/v1/lookup"
    } else {
        "prod/trial/lookup"
    };
    let mut url = joined(base, path)?;
    url.query_pairs_mut().append_pair("upc", code);
    let mut request = client.get(url);
    if let Some(key) = key {
        request = request
            .header("user_key", key.expose())
            .header("key_type", "3scale");
    }
    let reply = send(request).await?;
    if reply.status == StatusCode::TOO_MANY_REQUESTS {
        // TOO_FAST says when in Retry-After; EXCEED_LIMIT (the day's
        // quota) is reset at X-RateLimit-Reset.
        let daily = reply
            .json()
            .is_some_and(|body| text(&body, "/code") == Some("EXCEED_LIMIT"));
        let wait = if daily {
            reset_after(&reply.headers).or_else(|| retry_after(&reply.headers))
        } else {
            retry_after(&reply.headers)
        };
        return Err(ProviderFailure::Limited(wait));
    }
    if let Some(failure) = failure_for(&reply) {
        return Err(failure);
    }
    if matches!(
        reply.status,
        StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND
    ) {
        return Ok(None);
    }
    if !reply.status.is_success() {
        return Err(ProviderFailure::Unavailable);
    }
    let body = reply.json().ok_or(ProviderFailure::Unavailable)?;
    Ok(upcitemdb_facts(&body))
}

/// UPCitemdb's first item with a title. Its color, model and weight
/// fields are often another listing's, so only the title, brand and
/// category are read.
pub(super) fn upcitemdb_facts(body: &Value) -> Option<ProductFacts> {
    let item = body
        .get("items")?
        .as_array()?
        .iter()
        .find(|item| text(item, "/title").and_then(clean).is_some())?;
    let title = text(item, "/title")?;
    let category = text(item, "/category");
    let mut facts = ProductFacts::from_title(
        text(item, "/brand"),
        title,
        category.and_then(kind_from_category),
    );
    facts.category = category.and_then(category_name);
    Some(facts)
}

async fn open_products_facts(client: &reqwest::Client, base: &Url, code: &str) -> Fetched {
    let mut url = joined(base, &format!("api/v3/product/{code}"))?;
    url.query_pairs_mut()
        .append_pair("fields", "product_name,brands,categories_tags");
    let reply = send(client.get(url)).await?;
    if let Some(failure) = failure_for(&reply) {
        return Err(failure);
    }
    if reply.status == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !reply.status.is_success() {
        return Err(ProviderFailure::Unavailable);
    }
    let body = reply.json().ok_or(ProviderFailure::Unavailable)?;
    Ok(open_products_facts_facts(&body))
}

/// Open Products Facts' product, when `result` says it was found; a code it
/// does not know and a food product have results of their own.
pub(super) fn open_products_facts_facts(body: &Value) -> Option<ProductFacts> {
    if text(body, "/result/id") != Some("product_found") {
        return None;
    }
    let product = body.get("product")?;
    // Tags run from the widest category to the most specific.
    let tags: Vec<&str> = product
        .get("categories_tags")
        .and_then(Value::as_array)
        .map(|tags| tags.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let kind = kind_from_category(&tags.join(" "));
    let category = tags.last().and_then(|tag| category_name(tag));
    let brand = text(product, "/brands");
    let mut facts = match text(product, "/product_name").and_then(clean) {
        Some(name) => ProductFacts::from_title(brand, &name, kind),
        None => ProductFacts {
            brand: brand.and_then(super::facts::brand_name),
            kind,
            ..ProductFacts::default()
        },
    };
    facts.category = category;
    (facts.brand.is_some() || facts.names_product()).then_some(facts)
}

async fn upcdatabase(
    client: &reqwest::Client,
    base: &Url,
    token: &SecretString,
    code: &str,
) -> Fetched {
    let url = joined(base, &format!("product/{code}"))?;
    let request = client
        .get(url)
        .header(AUTHORIZATION, format!("Bearer {}", token.expose()));
    let reply = send(request).await?;
    if let Some(failure) = failure_for(&reply) {
        return Err(failure);
    }
    if matches!(
        reply.status,
        StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND
    ) {
        return Ok(None);
    }
    if !reply.status.is_success() {
        return Err(ProviderFailure::Unavailable);
    }
    let body = reply.json().ok_or(ProviderFailure::Unavailable)?;
    Ok(upcdatabase_facts(&body))
}

pub(super) fn upcdatabase_facts(body: &Value) -> Option<ProductFacts> {
    if body.get("success").and_then(Value::as_bool) != Some(true) {
        return None;
    }
    let title = text(body, "/title").and_then(clean)?;
    // Its brand is often blank with the maker in `manufacturer`.
    let brand = text(body, "/brand")
        .filter(|brand| !brand.trim().is_empty())
        .or_else(|| text(body, "/manufacturer"));
    let category = text(body, "/category");
    let mut facts = ProductFacts::from_title(brand, &title, category.and_then(kind_from_category));
    facts.category = category.and_then(category_name);
    Some(facts)
}

async fn icecat(client: &reqwest::Client, base: &Url, username: &str, code: &str) -> Fetched {
    icecat_request(client, base, username, &[("GTIN", code)]).await
}

/// One Open Icecat product, by GTIN or by brand and product code.
async fn icecat_request(
    client: &reqwest::Client,
    base: &Url,
    username: &str,
    product: &[(&str, &str)],
) -> Fetched {
    let mut url = joined(base, "api")?;
    url.query_pairs_mut()
        .append_pair("lang", "EN")
        .append_pair("shopname", username)
        .extend_pairs(product);
    let reply = send(client.get(url)).await?;
    if reply.status == StatusCode::TOO_MANY_REQUESTS {
        return Err(ProviderFailure::Limited(retry_after(&reply.headers)));
    }
    let body = reply.json();
    // 8 is not found, 9 is a full-Icecat product and 14 a brand the free
    // tier does not carry: a miss for this code, not a refused account.
    let status_code = body
        .as_ref()
        .and_then(|body| body.get("StatusCode"))
        .and_then(Value::as_i64);
    if matches!(status_code, Some(8 | 9 | 14)) || reply.status == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if let Some(failure) = failure_for(&reply) {
        return Err(failure);
    }
    // Any other status or error code (a wrong user name, a changed API)
    // rests the source rather than keeping a week of misses.
    if !reply.status.is_success() || status_code.is_some() {
        return Err(ProviderFailure::Unavailable);
    }
    match body {
        Some(body) if body.get("data").is_some() => Ok(icecat_facts(&body)),
        _ => Err(ProviderFailure::Unavailable),
    }
}

/// Icecat feature names → Add item specification names. Display and
/// Dimensions join several features.
const ICECAT_SPECIFICATIONS: &[(&str, &str)] = &[
    ("processor model", "Processor"),
    ("processor family", "Processor"),
    ("rear camera resolution (numeric)", "Rear camera"),
    ("front camera resolution (numeric)", "Front camera"),
    ("battery capacity", "Battery"),
    ("operating system installed", "Operating system"),
    ("sim card capability", "SIM"),
    ("generation of mobile internet", "Network"),
    ("ingress protection (ip) code", "Water resistance"),
    ("ip code", "Water resistance"),
    ("weight", "Weight"),
    ("power output", "Output power"),
    ("output power", "Output power"),
    ("cable length", "Length"),
    ("compatible brands", "Works with"),
    ("compatibility", "Works with"),
    ("housing material", "Material"),
    ("material", "Material"),
];

/// Open Icecat's product: the model name, kind from its category, sizes
/// and color from its features, and the rest as specifications.
pub(super) fn icecat_facts(body: &Value) -> Option<ProductFacts> {
    let general = body.pointer("/data/GeneralInfo")?;
    let title = text(general, "/Title");
    let model = text(general, "/ProductName").or(title)?;
    let category = text(general, "/Category/Name/Value").unwrap_or_default();
    let kind = kind_from_category(category).or_else(|| title.and_then(kind_from_category));
    let mut facts = ProductFacts::from_title(text(general, "/Brand"), model, kind);
    facts.category = category_name(category);
    if let Some(title) = title.and_then(clean) {
        facts.title = Some(title);
    }

    let mut features: Vec<(String, &str)> = Vec::new();
    for group in body
        .pointer("/data/FeaturesGroups")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        for feature in group
            .get("Features")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            if let (Some(name), Some(value)) = (
                text(feature, "/Feature/Name/Value"),
                text(feature, "/PresentationValue"),
            ) {
                features.push((name.trim().to_lowercase(), value));
            }
        }
    }
    let feature = |name: &str| {
        features
            .iter()
            .find(|(feature, _)| feature == name)
            .map(|(_, value)| *value)
    };

    let accessory = facts.kind == Some(ItemKind::Accessory);
    if facts.storage.is_none() && !accessory {
        facts.storage = feature("internal storage capacity").and_then(capacity_text);
    }
    if facts.memory.is_none() && !accessory {
        facts.memory = feature("ram capacity").and_then(capacity_text);
    }
    if facts.color.is_none() {
        facts.color = feature("product colour")
            .or_else(|| feature("colour"))
            .and_then(clean);
    }
    let display: Vec<&str> = [
        "display diagonal",
        "display resolution",
        "display technology",
    ]
    .into_iter()
    .filter_map(&feature)
    .collect();
    if !display.is_empty() {
        facts.add_specification("Display", &display.join(", "));
    }
    for (icecat, specification) in ICECAT_SPECIFICATIONS {
        let specification = if accessory && *specification == "Battery" {
            "Capacity"
        } else {
            specification
        };
        if let Some(value) = feature(icecat) {
            facts.add_specification(specification, value);
        }
    }
    let sizes: Vec<&str> = ["width", "height", "depth"]
        .into_iter()
        .filter_map(&feature)
        .collect();
    if sizes.len() == 3 {
        facts.add_specification("Dimensions", &sizes.join(" × "));
    }
    facts.photos = icecat_photos(body);
    Some(facts)
}

/// The product's gallery, main photo first, as 500 px pictures where
/// offered; the single main image when there is no gallery.
fn icecat_photos(body: &Value) -> Vec<String> {
    let mut pictures: Vec<&Value> = body
        .pointer("/data/Gallery")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .collect();
    let is_main = |picture: &Value| match picture.get("IsMain") {
        Some(Value::String(flag)) => flag.eq_ignore_ascii_case("y"),
        Some(Value::Bool(flag)) => *flag,
        _ => false,
    };
    pictures.sort_by_key(|picture| !is_main(picture));
    if pictures.is_empty() {
        pictures.extend(body.pointer("/data/Image"));
    }
    let mut photos = Vec::new();
    for picture in pictures {
        let url = ["/Pic500x500", "/HighPic", "/Pic"]
            .into_iter()
            .find_map(|pointer| text(picture, pointer).and_then(photo_url));
        if let Some(url) = url.map(String::from)
            && !photos.contains(&url)
        {
            photos.push(url);
        }
        if photos.len() == MAX_PHOTOS {
            break;
        }
    }
    photos
}

/// A product photo link that may be offered and fetched: https on Open
/// Icecat's image host, no port or sign-in, any `http` link moved to
/// https.
pub(super) fn photo_url(raw: &str) -> Option<Url> {
    let mut url = Url::parse(raw.trim()).ok()?;
    if url.scheme() == "http" {
        url.set_scheme("https").ok()?;
    }
    (url.scheme() == "https"
        && url.host_str() == Some(PHOTO_HOST)
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none())
    .then_some(url)
}

async fn hicelltek(client: &reqwest::Client, base: &Url, key: &SecretString, tac: &str) -> Fetched {
    let url = joined(base, "api/v1/tac/lookup")?;
    let request = client
        .post(url)
        .header("X-Api-Key", key.expose())
        .json(&serde_json::json!({ "query": tac }));
    let reply = send(request).await?;
    if let Some(failure) = failure_for(&reply) {
        return Err(failure);
    }
    if matches!(
        reply.status,
        StatusCode::NOT_FOUND | StatusCode::UNPROCESSABLE_ENTITY
    ) {
        return Ok(None);
    }
    if !reply.status.is_success() {
        return Err(ProviderFailure::Unavailable);
    }
    let body = reply.json().ok_or(ProviderFailure::Unavailable)?;
    Ok(hicelltek_facts(&body))
}

/// HiCellTek's model, when `found`; its model number, chipset, system and
/// radio technologies become specifications.
pub(super) fn hicelltek_facts(body: &Value) -> Option<ProductFacts> {
    if body.get("found").and_then(Value::as_bool) != Some(true) {
        return None;
    }
    let model = text(body, "/marketing_name")
        .and_then(clean)
        .or_else(|| text(body, "/model").and_then(clean))?;
    let brand = text(body, "/brand/name").or_else(|| text(body, "/brand"));
    let mut facts = ProductFacts::from_title(brand, &model, Some(ItemKind::Device));
    if let Some(code) = text(body, "/model").and_then(model_code) {
        facts.add_specification(MODEL_NUMBER, &code);
    }
    if let Some(chipset) = text(body, "/chipset") {
        facts.add_specification("Processor", chipset);
    }
    if let Some(system) = text(body, "/specifications/os") {
        facts.add_specification("Operating system", system);
    }
    if let Some(network) = text(body, "/specifications/network_technology")
        .and_then(|bands| network_from_bands(bands.split('/').map(str::trim)))
    {
        facts.add_specification("Network", &network);
    }
    Some(facts)
}

#[cfg(test)]
impl Provider {
    /// A source answered by a loopback test server at `base`.
    pub(super) fn at(id: &str, base: &str, secret: Option<&str>) -> Self {
        let base = Url::parse(base).expect("test base URL");
        assert!(
            base.scheme() == "http" && crate::email::parsed_url_is_loopback(&base),
            "test sources must be loopback http"
        );
        let secret = secret.map(|value| SecretString::new(value.to_owned()));
        match id {
            "hicelltek" => Self::HiCellTek {
                base,
                key: secret.expect("hicelltek key"),
            },
            "icecat" => Self::Icecat {
                base,
                username: "test-shop".to_owned(),
            },
            "upcitemdb" => Self::UpcItemDb { base, key: secret },
            "upcdatabase" => Self::UpcDatabase {
                base,
                token: secret.expect("upcdatabase token"),
            },
            "openproductsfacts" => Self::OpenProductsFacts { base },
            other => panic!("no test source {other}"),
        }
    }
}

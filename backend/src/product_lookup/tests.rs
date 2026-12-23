//! Product look-ups against loopback test sources: merging, rests, pacing,
//! kept answers and how each source's answer becomes Add item's fields. No
//! test reaches the network; the kept-answers table test needs Docker.

use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::facts::{ItemKind, ProductFacts, Specification};
use super::merge::Field;
use super::providers::{
    self, Provider, hicelltek_facts, icecat_facts, open_products_facts_facts, upcdatabase_facts,
    upcitemdb_facts,
};
use super::tac_file::TacTable;
use super::{FACTS_FORMAT, FOUND_FOR, LookupCode, MISSED_FOR, ProductLookup, fetch_photo};

const QUICK: Duration = Duration::from_millis(400);
const SHOP: &str = "shop-a";

/// One scripted HTTP answer.
#[derive(Clone)]
struct Reply {
    status: &'static str,
    headers: Vec<(&'static str, String)>,
    body: String,
    delay: Duration,
}

impl Reply {
    fn json(status: &'static str, body: Value) -> Self {
        Self {
            status,
            headers: Vec::new(),
            body: body.to_string(),
            delay: Duration::ZERO,
        }
    }

    fn header(mut self, name: &'static str, value: impl Into<String>) -> Self {
        self.headers.push((name, value.into()));
        self
    }

    fn after(mut self, delay: Duration) -> Self {
        self.delay = delay;
        self
    }

    fn body(mut self, body: &str) -> Self {
        body.clone_into(&mut self.body);
        self
    }
}

/// A loopback source: each request gets the next scripted reply (the last
/// one repeats), and every request it read is kept.
struct Source {
    base: String,
    requests: Arc<Mutex<Vec<String>>>,
}

impl Source {
    async fn start(replies: Vec<Reply>) -> Self {
        assert!(!replies.is_empty());
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/", listener.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&requests);
        tokio::spawn(async move {
            let mut served = 0;
            while let Ok((mut socket, _)) = listener.accept().await {
                let reply = replies[served.min(replies.len() - 1)].clone();
                served += 1;
                let seen = Arc::clone(&seen);
                tokio::spawn(async move {
                    let request = read_request(&mut socket).await;
                    seen.lock().unwrap().push(request);
                    tokio::time::sleep(reply.delay).await;
                    let mut head = format!(
                        "HTTP/1.1 {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n",
                        reply.status,
                        reply.body.len()
                    );
                    for (name, value) in &reply.headers {
                        head.push_str(&format!("{name}: {value}\r\n"));
                    }
                    head.push_str("\r\n");
                    let _ = socket.write_all(head.as_bytes()).await;
                    let _ = socket.write_all(reply.body.as_bytes()).await;
                });
            }
        });
        Self { base, requests }
    }

    fn provider(&self, id: &str) -> Provider {
        let secret = matches!(id, "hicelltek" | "upcdatabase").then_some("test-secret");
        Provider::at(id, &self.base, secret)
    }

    fn calls(&self) -> usize {
        self.requests.lock().unwrap().len()
    }

    fn requests(&self) -> Vec<String> {
        self.requests.lock().unwrap().clone()
    }
}

/// The request head and its body, read up to its `Content-Length`.
async fn read_request(socket: &mut TcpStream) -> String {
    let mut data = Vec::new();
    let mut buffer = [0_u8; 4096];
    while let Ok(read) = socket.read(&mut buffer).await {
        if read == 0 {
            break;
        }
        data.extend_from_slice(&buffer[..read]);
        let text = String::from_utf8_lossy(&data);
        if let Some(end) = text.find("\r\n\r\n") {
            let length = text[..end]
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().ok())
                        .flatten()
                })
                .unwrap_or(0);
            if data.len() >= end + 4 + length {
                break;
            }
        }
    }
    String::from_utf8_lossy(&data).into_owned()
}

/// A retail barcode with a valid check digit, from its first digits.
fn barcode(body: &str) -> LookupCode {
    let sum: u32 = body
        .bytes()
        .rev()
        .enumerate()
        .map(|(index, byte)| {
            let digit = u32::from(byte - b'0');
            if index % 2 == 0 { digit * 3 } else { digit }
        })
        .sum();
    LookupCode::barcode(&format!("{body}{}", (10 - sum % 10) % 10)).expect("valid test barcode")
}

fn upcitemdb_found() -> Reply {
    Reply::json(
        "200 OK",
        json!({"code": "OK", "total": 1, "offset": 0, "items": [{
            "ean": "8806095299525",
            "title": "Samsung Galaxy S24 Ultra 5G 256GB 12GB RAM Titanium Black (Unlocked)",
            "brand": "Samsung",
            "model": "SM-S928B",
            "color": "Gray",
            "category": "Electronics > Communications > Telephony > Mobile Phones"
        }]}),
    )
}

fn upcitemdb_missed() -> Reply {
    Reply::json(
        "200 OK",
        json!({"code": "OK", "total": 0, "offset": 0, "items": []}),
    )
}

fn open_products_found() -> Reply {
    Reply::json(
        "200 OK",
        json!({"code": "190199220508", "result": {"id": "product_found"}, "product": {
            "product_name": "Iphone 11",
            "brands": "Apple Inc.",
            "categories_tags": ["en:electronics", "en:telephony", "en:smartphones"]
        }}),
    )
}

fn open_products_missed() -> Reply {
    Reply::json(
        "404 Not Found",
        json!({"code": "4006381333931", "result": {"id": "product_not_found"}}),
    )
}

#[tokio::test]
async fn uses_another_source_when_one_has_no_answer() {
    let upcitemdb = Source::start(vec![upcitemdb_missed()]).await;
    let open = Source::start(vec![open_products_found()]).await;
    let lookup = ProductLookup::for_tests(
        vec![
            upcitemdb.provider("upcitemdb"),
            open.provider("openproductsfacts"),
        ],
        QUICK,
    );
    let answer = lookup.lookup(&barcode("019019922050"), SHOP).await.unwrap();
    assert_eq!(answer.source, "openproductsfacts");
    assert_eq!(answer.source_name, "Open Products Facts");
    assert_eq!(answer.facts.brand.as_deref(), Some("Apple"));
    assert_eq!(answer.facts.name.as_deref(), Some("Iphone 11"));
    assert_eq!(answer.facts.kind, Some(ItemKind::Device));
    assert_eq!((upcitemdb.calls(), open.calls()), (1, 1));
}

#[tokio::test]
async fn merges_every_source_that_found_the_code() {
    let upcitemdb = Source::start(vec![upcitemdb_found()]).await;
    let open = Source::start(vec![Reply::json(
        "200 OK",
        json!({"code": "8806095299525", "result": {"id": "product_found"}, "product": {
            "product_name": "Galaxy S24 Ultra",
            "brands": "Samsung",
            "categories_tags": ["en:electronics", "en:smartphones"]
        }}),
    )])
    .await;
    let lookup = ProductLookup::for_tests(
        vec![
            upcitemdb.provider("upcitemdb"),
            open.provider("openproductsfacts"),
        ],
        QUICK,
    );
    let answer = lookup.lookup(&barcode("880609529952"), SHOP).await.unwrap();
    assert_eq!(answer.source, "upcitemdb");
    assert_eq!(answer.facts.name.as_deref(), Some("Galaxy S24 Ultra 5G"));
    assert_eq!(answer.facts.storage.as_deref(), Some("256 GB"));
    assert_eq!(answer.facts.memory.as_deref(), Some("12 GB"));
    // The title's color, not UPCitemdb's often-wrong color field.
    assert_eq!(answer.facts.color.as_deref(), Some("Titanium Black"));
    let sources: Vec<_> = answer.sources.iter().map(|source| source.id).collect();
    assert_eq!(sources, ["upcitemdb", "openproductsfacts"]);
    // Both were asked together; the shorter name is offered instead.
    assert_eq!((upcitemdb.calls(), open.calls()), (1, 1));
    let names: Vec<_> = answer
        .alternatives
        .iter()
        .filter(|alternative| alternative.field == Field::Name)
        .map(|alternative| (alternative.value.as_str(), alternative.source))
        .collect();
    assert_eq!(names, [("Galaxy S24 Ultra", "openproductsfacts")]);
    let request = &upcitemdb.requests()[0];
    assert!(request.starts_with("GET /prod/trial/lookup?upc=8806095299525 "));
    assert!(request.contains("user-agent: Khanect-Kawave/"));
}

#[tokio::test]
async fn asks_only_the_sources_that_have_not_answered() {
    let upcitemdb = Source::start(vec![
        Reply::json("500 Internal Server Error", json!({})),
        upcitemdb_found(),
    ])
    .await;
    let open = Source::start(vec![open_products_found()]).await;
    let lookup = ProductLookup::for_tests(
        vec![
            upcitemdb.provider("upcitemdb"),
            open.provider("openproductsfacts"),
        ],
        QUICK,
    );
    let code = barcode("880609529952");
    assert_eq!(
        lookup.lookup(&code, SHOP).await.unwrap().source,
        "openproductsfacts"
    );
    lookup.clock.advance(Duration::from_secs(61));
    let merged = lookup.lookup(&code, SHOP).await.unwrap();
    assert_eq!(merged.source, "upcitemdb");
    assert_eq!(merged.sources.len(), 2);
    assert_eq!(
        (upcitemdb.calls(), open.calls()),
        (2, 1),
        "Open Products Facts' kept answer is reused"
    );
}

#[tokio::test]
async fn rests_a_source_that_says_slow_down_and_uses_the_next() {
    let upcitemdb = Source::start(vec![
        Reply::json(
            "429 Too Many Requests",
            json!({"code": "TOO_FAST", "message": "Please slow down!"}),
        )
        .header("Retry-After", "38.545"),
        upcitemdb_found(),
    ])
    .await;
    let open = Source::start(vec![open_products_found()]).await;
    let lookup = ProductLookup::for_tests(
        vec![
            upcitemdb.provider("upcitemdb"),
            open.provider("openproductsfacts"),
        ],
        QUICK,
    );
    let first = lookup.lookup(&barcode("019019922050"), SHOP).await.unwrap();
    assert_eq!(first.source, "openproductsfacts");
    // Resting: the next scan goes straight to the next source.
    let second = lookup.lookup(&barcode("019019922051"), SHOP).await.unwrap();
    assert_eq!(second.source, "openproductsfacts");
    assert_eq!((upcitemdb.calls(), open.calls()), (1, 2));
    lookup.clock.advance(Duration::from_secs(30));
    lookup.lookup(&barcode("019019922052"), SHOP).await.unwrap();
    assert_eq!(upcitemdb.calls(), 1, "Retry-After 38.545 rounds up to 39 s");
    lookup.clock.advance(Duration::from_secs(10));
    let rested = lookup.lookup(&barcode("019019922053"), SHOP).await.unwrap();
    assert_eq!(rested.source, "upcitemdb");
    assert_eq!(upcitemdb.calls(), 2);
}

#[tokio::test]
async fn rests_a_source_until_its_daily_limit_resets() {
    let reset = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 2 * 60 * 60;
    let upcitemdb = Source::start(vec![
        Reply::json(
            "429 Too Many Requests",
            json!({"code": "EXCEED_LIMIT", "message": "Daily limit reached"}),
        )
        .header("Retry-After", "3")
        .header("X-RateLimit-Reset", reset.to_string()),
        upcitemdb_found(),
    ])
    .await;
    let lookup = ProductLookup::for_tests(vec![upcitemdb.provider("upcitemdb")], QUICK);
    assert!(
        lookup
            .lookup(&barcode("880609529952"), SHOP)
            .await
            .is_none()
    );
    lookup.clock.advance(Duration::from_secs(60 * 60));
    assert!(
        lookup
            .lookup(&barcode("880609529952"), SHOP)
            .await
            .is_none()
    );
    assert_eq!(upcitemdb.calls(), 1, "still resting an hour later");
    lookup.clock.advance(Duration::from_secs(61 * 60));
    assert!(
        lookup
            .lookup(&barcode("880609529952"), SHOP)
            .await
            .is_some()
    );
    assert_eq!(upcitemdb.calls(), 2);
}

#[tokio::test]
async fn does_not_wait_for_a_slow_source() {
    let slow = Source::start(vec![upcitemdb_found().after(Duration::from_secs(5))]).await;
    let open = Source::start(vec![open_products_found()]).await;
    let lookup = ProductLookup::for_tests(
        vec![
            slow.provider("upcitemdb"),
            open.provider("openproductsfacts"),
        ],
        Duration::from_millis(150),
    );
    let started = std::time::Instant::now();
    let answer = lookup.lookup(&barcode("019019922050"), SHOP).await.unwrap();
    assert_eq!(answer.source, "openproductsfacts");
    assert!(started.elapsed() < Duration::from_secs(2));
    // A slow source rests for a minute.
    lookup.lookup(&barcode("019019922051"), SHOP).await.unwrap();
    assert_eq!(slow.calls(), 1);
}

#[tokio::test]
async fn rests_a_refused_key_and_a_failing_source() {
    let refused = Source::start(vec![Reply::json(
        "401 Unauthorized",
        json!({"error": "invalid token"}),
    )])
    .await;
    let failing = Source::start(vec![Reply::json(
        "503 Service Unavailable",
        json!({"error": "down"}),
    )])
    .await;
    let open = Source::start(vec![open_products_found()]).await;
    let lookup = ProductLookup::for_tests(
        vec![
            refused.provider("upcdatabase"),
            failing.provider("upcitemdb"),
            open.provider("openproductsfacts"),
        ],
        QUICK,
    );
    assert_eq!(
        lookup
            .lookup(&barcode("019019922050"), SHOP)
            .await
            .unwrap()
            .source,
        "openproductsfacts"
    );
    lookup.clock.advance(Duration::from_secs(61));
    lookup.lookup(&barcode("019019922051"), SHOP).await.unwrap();
    assert_eq!(
        failing.calls(),
        2,
        "a failing source is back after a minute"
    );
    assert_eq!(refused.calls(), 1, "a refused key rests for an hour");
    let request = &refused.requests()[0];
    assert!(request.contains("authorization: Bearer test-secret"));
}

#[tokio::test]
async fn remembers_answers_and_settled_misses() {
    let open = Source::start(vec![open_products_found(), open_products_missed()]).await;
    let lookup = ProductLookup::for_tests(vec![open.provider("openproductsfacts")], QUICK);
    let found = barcode("019019922050");
    let first = lookup.lookup(&found, SHOP).await;
    assert_eq!(lookup.lookup(&found, SHOP).await, first);
    assert_eq!(open.calls(), 1);

    let missed = barcode("400638133393");
    assert!(lookup.lookup(&missed, SHOP).await.is_none());
    assert!(lookup.lookup(&missed, SHOP).await.is_none());
    assert_eq!(open.calls(), 2, "a settled miss is remembered");
    lookup.clock.advance(MISSED_FOR);
    assert!(lookup.lookup(&missed, SHOP).await.is_none());
    assert_eq!(open.calls(), 3, "a miss is asked again after a week");
    assert_eq!(
        lookup.lookup(&found, SHOP).await,
        first,
        "an answer lasts a month"
    );
    assert_eq!(open.calls(), 3);
    lookup.clock.advance(FOUND_FOR - MISSED_FOR);
    lookup.lookup(&found, SHOP).await;
    assert_eq!(open.calls(), 4, "and is asked again after it");
}

#[tokio::test]
async fn does_not_remember_a_miss_while_a_source_failed() {
    let failing = Source::start(vec![
        Reply::json("500 Internal Server Error", json!({})),
        upcitemdb_found(),
    ])
    .await;
    let lookup = ProductLookup::for_tests(vec![failing.provider("upcitemdb")], QUICK);
    let code = barcode("880609529952");
    assert!(lookup.lookup(&code, SHOP).await.is_none());
    lookup.clock.advance(Duration::from_secs(61));
    assert_eq!(
        lookup.lookup(&code, SHOP).await.unwrap().source,
        "upcitemdb"
    );
    assert_eq!(failing.calls(), 2);
}

#[tokio::test]
async fn keeps_a_brand_only_answer_when_no_source_names_the_product() {
    let open = Source::start(vec![Reply::json(
        "200 OK",
        json!({"result": {"id": "product_found"}, "product": {"brands": "Samsung", "categories_tags": []}}),
    )])
    .await;
    let lookup = ProductLookup::for_tests(vec![open.provider("openproductsfacts")], QUICK);
    let answer = lookup.lookup(&barcode("880609097336"), SHOP).await.unwrap();
    assert_eq!(answer.facts.brand.as_deref(), Some("Samsung"));
    assert_eq!(answer.facts.name, None);
}

#[tokio::test]
async fn paces_keyless_sources_below_their_free_limit() {
    let open = Source::start(vec![open_products_missed()]).await;
    let lookup = ProductLookup::for_tests(vec![open.provider("openproductsfacts")], QUICK);
    for index in 0..11 {
        let code = barcode(&format!("4006381333{index:02}"));
        assert!(lookup.lookup(&code, SHOP).await.is_none());
    }
    assert_eq!(
        open.calls(),
        10,
        "the eleventh scan in a minute is not sent"
    );
    lookup.clock.advance(Duration::from_secs(60));
    lookup.lookup(&barcode("400638133380"), SHOP).await;
    assert_eq!(open.calls(), 11);
}

#[tokio::test]
async fn limits_each_shops_outside_calls_a_minute() {
    let source = Source::start(vec![Reply::json(
        "404 Not Found",
        json!({"success": false}),
    )])
    .await;
    let lookup = ProductLookup::for_tests(vec![source.provider("upcdatabase")], QUICK);
    for index in 0..40 {
        let code = barcode(&format!("4006381333{index:02}"));
        assert!(lookup.lookup(&code, SHOP).await.is_none());
    }
    assert_eq!(source.calls(), 40);
    let next = barcode("400638133399");
    assert!(lookup.lookup(&next, SHOP).await.is_none());
    assert_eq!(
        source.calls(),
        40,
        "the shop is over its calls for the minute"
    );
    lookup.lookup(&next, "shop-b").await;
    assert_eq!(source.calls(), 41, "another shop is not");
    lookup.clock.advance(Duration::from_secs(60));
    lookup.lookup(&barcode("400638133398"), SHOP).await;
    assert_eq!(source.calls(), 42);
}

#[tokio::test]
async fn sends_hicelltek_only_the_tac() {
    let hicelltek = Source::start(vec![Reply::json(
        "200 OK",
        json!({
            "found": true,
            "tac": "35391012",
            "brand": {"name": "Samsung"},
            "model": "SM-S928B",
            "marketing_name": "Galaxy S24 Ultra",
            "chipset": "Snapdragon 8 Gen 3",
            "specifications": {
                "os": "Android 14",
                "network_technology": "GSM / CDMA / HSPA / EVDO / LTE / 5G"
            }
        }),
    )])
    .await;
    let barcodes = Source::start(vec![upcitemdb_found()]).await;
    let lookup = ProductLookup::for_tests(
        vec![
            barcodes.provider("upcitemdb"),
            hicelltek.provider("hicelltek"),
        ],
        QUICK,
    );
    let answer = lookup
        .lookup(&LookupCode::tac("35391012").unwrap(), SHOP)
        .await
        .unwrap();
    assert_eq!(answer.source_name, "HiCellTek");
    assert_eq!(answer.facts.name.as_deref(), Some("Galaxy S24 Ultra"));
    assert_eq!(answer.facts.kind, Some(ItemKind::Device));
    assert_eq!(barcodes.calls(), 0, "barcode sources never see a TAC");
    let request = hicelltek.requests().remove(0);
    assert!(request.starts_with("POST /api/v1/tac/lookup "));
    assert!(request.contains("x-api-key: test-secret"));
    assert!(request.ends_with(r#"{"query":"35391012"}"#));
}

fn hicelltek_galaxy() -> Reply {
    Reply::json(
        "200 OK",
        json!({
            "found": true,
            "brand": {"name": "Samsung"},
            "model": "SM-S928B/DS",
            "marketing_name": "Galaxy S24 Ultra"
        }),
    )
}

#[tokio::test]
async fn asks_icecat_about_the_model_number_a_tac_names() {
    let hicelltek = Source::start(vec![hicelltek_galaxy()]).await;
    let icecat = Source::start(vec![Reply::json(
        "200 OK",
        json!({"msg": "OK", "data": {
            "GeneralInfo": {
                "Title": "Samsung Galaxy S24 Ultra SM-S928B 256 GB Titanium Black",
                "ProductName": "Galaxy S24 Ultra",
                "Brand": "Samsung",
                "Category": {"Name": {"Value": "Smartphones"}}
            },
            "FeaturesGroups": [{"Features": [
                icecat_feature("Internal storage capacity", "256 GB"),
                icecat_feature("Product colour", "Titanium Black"),
                icecat_feature("Battery capacity", "5000 mAh"),
            ]}],
            "Gallery": [{"Pic500x500": "https://images.icecat.biz/img/gallery_mediums/1.jpg", "IsMain": "Y"}]
        }}),
    )])
    .await;
    let lookup = ProductLookup::for_tests(
        vec![hicelltek.provider("hicelltek"), icecat.provider("icecat")],
        QUICK,
    );
    let tac = LookupCode::tac("35391012").unwrap();
    let answer = lookup.lookup(&tac, SHOP).await.unwrap();
    let request = icecat.requests().remove(0);
    assert!(
        request.contains("&Brand=Samsung&ProductCode=SM-S928B "),
        "{request}"
    );
    assert_eq!(answer.source, "hicelltek");
    assert_eq!(answer.facts.category.as_deref(), Some("Smartphones"));
    // A TAC covers every size and color of the model.
    assert_eq!(answer.facts.storage, None);
    assert_eq!(answer.facts.color, None);
    assert_eq!(answer.facts.model_number(), Some("SM-S928B"));
    assert!(
        answer
            .filled
            .iter()
            .any(|filled| filled.field == Field::Specification
                && filled.name.as_deref() == Some("Battery")
                && filled.source == "icecat")
    );
    assert_eq!(
        answer
            .photos
            .first()
            .map(|photo| (photo.url.as_str(), photo.source)),
        Some((
            "https://images.icecat.biz/img/gallery_mediums/1.jpg",
            "icecat"
        ))
    );
    assert_eq!(
        answer.sources.last().map(|source| source.id),
        Some("icecat")
    );

    lookup.lookup(&tac, SHOP).await.unwrap();
    assert_eq!(
        (hicelltek.calls(), icecat.calls()),
        (1, 1),
        "both answers are kept"
    );
}

#[tokio::test]
async fn asks_icecat_nothing_without_a_model_number() {
    let table = TacTable::parse("tac,brand,model\n35391012,Samsung,Galaxy S24 Ultra\n").unwrap();
    let icecat = Source::start(vec![Reply::json("200 OK", json!({"msg": "OK"}))]).await;
    let lookup = ProductLookup::for_tests(
        vec![
            Provider::TacFile(Arc::new(table)),
            icecat.provider("icecat"),
        ],
        QUICK,
    );
    let answer = lookup
        .lookup(&LookupCode::tac("35391012").unwrap(), SHOP)
        .await
        .unwrap();
    assert_eq!(answer.facts.name.as_deref(), Some("Galaxy S24 Ultra"));
    assert_eq!(icecat.calls(), 0);
}

fn icecat_galaxy() -> Reply {
    Reply::json(
        "200 OK",
        json!({"msg": "OK", "data": {"GeneralInfo": {
            "Title": "Samsung Galaxy S24 Ultra SM-S928B",
            "ProductName": "Galaxy S24 Ultra",
            "Brand": "Samsung"
        }}}),
    )
}

#[tokio::test]
async fn asks_icecat_nothing_when_the_budget_is_nearly_spent() {
    let timeout = Duration::from_secs(1);
    let hicelltek = Source::start(vec![hicelltek_galaxy().after(Duration::from_millis(800))]).await;
    let icecat = Source::start(vec![icecat_galaxy()]).await;
    let mut lookup = ProductLookup::for_tests(
        vec![hicelltek.provider("hicelltek"), icecat.provider("icecat")],
        timeout,
    );
    lookup.budget = timeout + super::STORE_TIMEOUT;
    let tac = LookupCode::tac("35391012").unwrap();
    assert_eq!(lookup.lookup(&tac, SHOP).await.unwrap().source, "hicelltek");
    assert_eq!(icecat.calls(), 0);

    // Nothing was kept for Icecat, so the next scan asks it.
    let answer = lookup.lookup(&tac, SHOP).await.unwrap();
    assert_eq!((hicelltek.calls(), icecat.calls()), (1, 1));
    assert_eq!(
        answer.sources.last().map(|source| source.id),
        Some("icecat")
    );
}

#[tokio::test]
async fn neither_rests_nor_keeps_a_source_the_budget_cut_short() {
    let timeout = Duration::from_secs(1);
    let hicelltek = Source::start(vec![hicelltek_galaxy().after(Duration::from_millis(600))]).await;
    let icecat = Source::start(vec![
        icecat_galaxy().after(Duration::from_secs(3)),
        icecat_galaxy(),
    ])
    .await;
    let mut lookup = ProductLookup::for_tests(
        vec![hicelltek.provider("hicelltek"), icecat.provider("icecat")],
        timeout,
    );
    lookup.budget = timeout * 3 / 2 + super::STORE_TIMEOUT;
    let tac = LookupCode::tac("35391012").unwrap();
    let started = std::time::Instant::now();
    assert_eq!(lookup.lookup(&tac, SHOP).await.unwrap().source, "hicelltek");
    assert!(started.elapsed() < Duration::from_secs(2));
    assert_eq!(icecat.calls(), 1);

    let answer = lookup.lookup(&tac, SHOP).await.unwrap();
    assert_eq!(icecat.calls(), 2, "Icecat was not rested");
    assert_eq!(
        answer.sources.last().map(|source| source.id),
        Some("icecat")
    );
}

#[tokio::test]
async fn rests_icecat_on_a_reply_it_does_not_know() {
    let icecat = Source::start(vec![
        Reply::json("200 OK", json!({"msg": "Wrong user name", "StatusCode": 1})),
        Reply::json("200 OK", json!({"msg": "OK"})),
        Reply::json("200 OK", json!({"msg": "Not found", "StatusCode": 8})),
    ])
    .await;
    let lookup = ProductLookup::for_tests(vec![icecat.provider("icecat")], QUICK);
    let code = barcode("880609529952");
    for calls in 1..=2 {
        assert!(lookup.lookup(&code, SHOP).await.is_none());
        assert!(lookup.lookup(&code, SHOP).await.is_none());
        assert_eq!(icecat.calls(), calls, "resting for a minute");
        lookup.clock.advance(Duration::from_secs(61));
    }
    assert!(lookup.lookup(&code, SHOP).await.is_none());
    assert!(lookup.lookup(&code, SHOP).await.is_none());
    assert_eq!(icecat.calls(), 3, "not found is a settled miss");
}

#[tokio::test]
async fn fetches_only_pictures_from_the_photo_host() {
    let webp = "RIFF\u{4}\u{0}\u{0}\u{0}WEBPVP8 ";
    let pictures = Source::start(vec![
        Reply::json("200 OK", json!(null)).body(webp),
        Reply::json("200 OK", json!(null)).body("<html>not a picture</html>"),
        Reply::json("302 Found", json!(null)).header("Location", "http://127.0.0.1:9/"),
    ])
    .await;
    let url = || reqwest::Url::parse(&pictures.base).unwrap();
    let client = crate::outbound::bounded_client(false).unwrap();
    let photo = fetch_photo(&client, url()).await.unwrap();
    assert_eq!(
        (photo.mime, photo.bytes.as_slice()),
        ("image/webp", webp.as_bytes())
    );
    assert!(fetch_photo(&client, url()).await.is_none());
    assert!(
        fetch_photo(&client, url()).await.is_none(),
        "redirects are not followed"
    );

    // Only Open Icecat's image host is ever fetched.
    let lookup = ProductLookup::for_tests(vec![pictures.provider("icecat")], QUICK);
    assert!(lookup.photo(&pictures.base, SHOP).await.is_none());
    assert_eq!(pictures.calls(), 3);

    // Photos come only with an Open Icecat set-up.
    let lookup = ProductLookup::for_tests(vec![pictures.provider("upcitemdb")], QUICK);
    let photo = "https://images.icecat.biz/img/gallery/1.jpg";
    assert!(lookup.photo(photo, SHOP).await.is_none());
}

#[test]
fn offers_photo_links_only_on_the_photo_host() {
    let allowed = |raw: &str| providers::photo_url(raw).map(String::from);
    assert_eq!(
        allowed("http://images.icecat.biz/img/gallery/1.jpg").as_deref(),
        Some("https://images.icecat.biz/img/gallery/1.jpg")
    );
    assert!(allowed("https://images.icecat.biz:8443/img/1.jpg").is_none());
    assert!(allowed("https://user@images.icecat.biz/img/1.jpg").is_none());
    assert!(allowed("https://images.icecat.biz.example.com/img/1.jpg").is_none());
    assert!(allowed("https://images.icecat.biz./img/1.jpg").is_none());
    assert!(allowed("https://example.com\\@images.icecat.biz/img/1.jpg").is_none());
    assert!(allowed("https://127.0.0.1/img/1.jpg").is_none());
    assert!(allowed("file:///etc/passwd").is_none());
}

#[test]
fn reads_icecat_photos_main_first() {
    let body = json!({"data": {
        "GeneralInfo": {"ProductName": "Galaxy S24", "Brand": "Samsung"},
        "Image": {"Pic500x500": "https://images.icecat.biz/img/norm/medium/0.jpg"},
        "Gallery": [
            {"Pic500x500": "http://images.icecat.biz/img/gallery_mediums/2.jpg", "IsMain": "N"},
            {"Pic": "https://evil.example/1.jpg", "IsMain": "N"},
            {"Pic500x500": "https://images.icecat.biz/img/gallery_mediums/1.jpg", "IsMain": "Y"},
            {"Pic": "https://images.icecat.biz/img/gallery/1.jpg", "IsMain": "N"}
        ]
    }});
    assert_eq!(
        icecat_facts(&body).unwrap().photos,
        [
            "https://images.icecat.biz/img/gallery_mediums/1.jpg",
            "https://images.icecat.biz/img/gallery_mediums/2.jpg",
            "https://images.icecat.biz/img/gallery/1.jpg",
        ]
    );
    let main_only = json!({"data": {
        "GeneralInfo": {"ProductName": "Galaxy S24", "Brand": "Samsung"},
        "Image": {"HighPic": "https://images.icecat.biz/img/norm/high/0.jpg"}
    }});
    assert_eq!(
        icecat_facts(&main_only).unwrap().photos,
        ["https://images.icecat.biz/img/norm/high/0.jpg"]
    );
}

#[tokio::test]
async fn reads_a_tac_file_without_the_network() {
    let table = TacTable::parse("tac,brand,model\n35391012,Samsung,Galaxy S24 Ultra\n").unwrap();
    let lookup = ProductLookup::for_tests(vec![Provider::TacFile(Arc::new(table))], QUICK);
    let answer = lookup
        .lookup(&LookupCode::tac("35391012").unwrap(), SHOP)
        .await
        .unwrap();
    assert_eq!(answer.source, "tac_file");
    assert_eq!(answer.facts.brand.as_deref(), Some("Samsung"));
    assert!(
        lookup
            .lookup(&LookupCode::tac("35391013").unwrap(), SHOP)
            .await
            .is_none()
    );
}

#[tokio::test]
async fn shop_records_only_asks_nobody() {
    let lookup = ProductLookup::disabled();
    assert!(lookup.source_ids().is_empty());
    assert!(
        lookup
            .lookup(&barcode("880609529952"), SHOP)
            .await
            .is_none()
    );
}

/// `cargo test keeps_answers_in_the_control_table -- --ignored --test-threads=1`
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn keeps_answers_in_the_control_table() {
    let _guard = crate::test_support::LIVE_DB.lock().await;
    let postgres = crate::test_support::OwnedTestPostgres::spawn();
    postgres.migrated_pool().await;
    let control = crate::tenancy::connect_control_pool(&postgres.url).expect("control pool");
    let upcitemdb = Source::start(vec![upcitemdb_found()]).await;
    let open = Source::start(vec![open_products_missed()]).await;
    let providers = || {
        vec![
            upcitemdb.provider("upcitemdb"),
            open.provider("openproductsfacts"),
        ]
    };
    let code = barcode("880609529952");
    let first = ProductLookup::for_tests(providers(), QUICK)
        .keeping_answers_in(control.clone())
        .lookup(&code, SHOP)
        .await
        .unwrap();
    // A new process, as after a restart, reuses both kept answers.
    let again = ProductLookup::for_tests(providers(), QUICK)
        .keeping_answers_in(control.clone())
        .lookup(&code, SHOP)
        .await;
    assert_eq!(again.as_ref(), Some(&first));
    assert_eq!((upcitemdb.calls(), open.calls()), (1, 1));
    type Row = (String, Option<sqlx::types::Json<ProductFacts>>, i16, bool);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT source, facts, format,
                expires_at > now() + interval '29 days' AND expires_at < now() + interval '31 days'
         FROM product_lookup_answers WHERE code_kind = 'barcode' AND code = $1 ORDER BY source",
    )
    .bind("8806095299525")
    .fetch_all(&control)
    .await
    .unwrap();
    assert_eq!(rows.len(), 2);
    let (source, facts, format, month) = &rows[0];
    assert_eq!(source, "openproductsfacts");
    assert!(facts.is_none() && !month, "a miss lasts a week");
    assert_eq!(*format, FACTS_FORMAT);
    let (source, facts, _, month) = &rows[1];
    assert_eq!(source, "upcitemdb");
    assert_eq!(facts.as_ref().map(|facts| &facts.0), Some(&first.facts));
    assert!(month, "an answer lasts a month");

    // A row in another facts layout is asked again.
    sqlx::query("UPDATE product_lookup_answers SET format = $1 WHERE source = 'upcitemdb'")
        .bind(FACTS_FORMAT + 1)
        .execute(&control)
        .await
        .unwrap();
    ProductLookup::for_tests(providers(), QUICK)
        .keeping_answers_in(control.clone())
        .lookup(&code, SHOP)
        .await
        .unwrap();
    assert_eq!((upcitemdb.calls(), open.calls()), (2, 1));
    control.close().await;
}

#[test]
fn accepts_only_retail_barcodes_and_tacs() {
    assert!(LookupCode::barcode("4006381333931").is_some());
    assert!(LookupCode::barcode("036000291452").is_some());
    assert!(LookupCode::barcode(" 96385074 ").is_some());
    assert!(
        LookupCode::barcode("4006381333932").is_none(),
        "check digit"
    );
    assert!(LookupCode::barcode("SKU-1001").is_none());
    assert!(LookupCode::barcode("12345").is_none());
    assert!(LookupCode::barcode("353910120000000").is_none(), "an IMEI");
    assert!(
        LookupCode::barcode("35391012000000").is_none(),
        "14 digits may be an IMEI without its check digit"
    );
    assert!(LookupCode::tac("35391012").is_some());
    assert!(LookupCode::tac("353910120000000").is_none());
    assert!(LookupCode::tac("3539101A").is_none());
}

fn setting(pairs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
    move |key| {
        pairs
            .iter()
            .find(|(name, _)| *name == key)
            .map(|(_, value)| (*value).to_owned())
    }
}

#[test]
fn turns_on_keyless_sources_when_nothing_is_set() {
    let mut warnings = Vec::new();
    let providers = providers::configured(&setting(&[]), &mut warnings);
    let ids: Vec<_> = providers.iter().map(Provider::id).collect();
    assert_eq!(ids, ["upcitemdb", "openproductsfacts"]);
    assert!(warnings.is_empty());
}

#[test]
fn orders_keyed_sources_first_by_default() {
    let mut warnings = Vec::new();
    let providers = providers::configured(
        &setting(&[
            ("KHANECT_HICELLTEK_KEY", "key"),
            ("KHANECT_ICECAT_USERNAME", "shop"),
            ("KHANECT_UPCDATABASE_TOKEN", "token"),
        ]),
        &mut warnings,
    );
    let ids: Vec<_> = providers.iter().map(Provider::id).collect();
    assert_eq!(
        ids,
        [
            "hicelltek",
            "icecat",
            "upcitemdb",
            "upcdatabase",
            "openproductsfacts"
        ]
    );
    assert!(warnings.is_empty());
}

#[test]
fn follows_the_listed_order_and_warns_about_missing_settings() {
    let mut warnings = Vec::new();
    let providers = providers::configured(
        &setting(&[(
            "KHANECT_PRODUCT_LOOKUPS",
            " OpenProductsFacts, icecat, upcitemdb, openproductsfacts, barcodelookup ",
        )]),
        &mut warnings,
    );
    let ids: Vec<_> = providers.iter().map(Provider::id).collect();
    assert_eq!(ids, ["openproductsfacts", "upcitemdb"]);
    assert_eq!(
        warnings,
        [
            "product look-up source icecat is off: KHANECT_ICECAT_USERNAME is not set",
            "product look-up source barcodelookup is off: unknown source name",
        ]
    );
}

#[test]
fn turns_every_source_off() {
    const OFF: &[(&str, &str)] = &[("KHANECT_PRODUCT_LOOKUPS", "off")];
    const NONE: &[(&str, &str)] = &[("KHANECT_PRODUCT_LOOKUPS", "NONE")];
    for pairs in [OFF, NONE] {
        let lookup = ProductLookup::from_map(&setting(pairs));
        assert!(lookup.source_ids().is_empty());
        assert!(lookup.warnings().is_empty());
    }
}

#[test]
fn warns_about_an_unreadable_tac_file() {
    let lookup = ProductLookup::from_map(&setting(&[(
        "KHANECT_TAC_DATABASE_FILE",
        "/nonexistent/khanect-tac.csv",
    )]));
    assert_eq!(lookup.source_ids(), ["upcitemdb", "openproductsfacts"]);
    assert_eq!(lookup.warnings().len(), 1);
    assert!(lookup.warnings()[0].starts_with("product look-up source tac_file is off:"));
}

#[test]
fn reads_upcitemdb_title_brand_and_category() {
    let body = json!({"code": "OK", "total": 2, "items": [
        {"title": " ", "brand": "Anker"},
        {
            "title": "Anker Powerline II USB-C to USB-C 3.1 Gen 2 Cable (3ft) with Power Delivery",
            "brand": "Anker",
            "color": "White",
            "category": "Electronics > Electronics Accessories > Computer Components"
        }
    ]});
    let facts = upcitemdb_facts(&body).unwrap();
    assert_eq!(facts.brand.as_deref(), Some("Anker"));
    assert_eq!(facts.kind, Some(ItemKind::Accessory));
    assert_eq!(facts.category.as_deref(), Some("Computer Components"));
    assert!(
        facts
            .name
            .as_deref()
            .unwrap()
            .starts_with("Powerline II USB-C")
    );
    assert_eq!(facts.storage, None);
    assert!(upcitemdb_facts(&json!({"code": "OK", "total": 0, "items": []})).is_none());
}

#[test]
fn reads_open_products_facts_only_when_found() {
    let facts = open_products_facts_facts(&json!({"result": {"id": "product_found"}, "product": {
        "product_name": "Iphone 11",
        "brands": "Apple Inc.",
        "categories_tags": ["en:electronics", "en:smartphones"]
    }}))
    .unwrap();
    assert_eq!(facts.brand.as_deref(), Some("Apple"));
    assert_eq!(facts.name.as_deref(), Some("Iphone 11"));
    assert_eq!(facts.kind, Some(ItemKind::Device));
    assert_eq!(facts.category.as_deref(), Some("Smartphones"));
    assert!(
        open_products_facts_facts(&json!({
            "result": {"id": "product_found_with_a_different_product_type"},
            "status_verbose": "product found with a different product type: food"
        }))
        .is_none()
    );
    assert!(
        open_products_facts_facts(&json!({"result": {"id": "product_found"}, "product": {}}))
            .is_none()
    );
}

#[test]
fn reads_upc_database_products() {
    let facts = upcdatabase_facts(&json!({
        "success": true,
        "barcode": "190199220508",
        "title": "Apple iPhone 11 64GB Black",
        "brand": "",
        "manufacturer": "Apple",
        "category": "Cell Phones"
    }))
    .unwrap();
    assert_eq!(facts.brand.as_deref(), Some("Apple"));
    assert_eq!(facts.name.as_deref(), Some("iPhone 11"));
    assert_eq!(facts.storage.as_deref(), Some("64 GB"));
    assert_eq!(facts.color.as_deref(), Some("Black"));
    assert_eq!(facts.kind, Some(ItemKind::Device));
    assert_eq!(facts.category.as_deref(), Some("Cell Phones"));
    assert!(upcdatabase_facts(&json!({"success": false, "error": {"code": "404"}})).is_none());
}

fn icecat_feature(name: &str, value: &str) -> Value {
    json!({"Feature": {"Name": {"Value": name}}, "PresentationValue": value})
}

#[test]
fn reads_icecat_sizes_color_and_specifications() {
    let body = json!({"msg": "OK", "data": {
        "GeneralInfo": {
            "Title": "Samsung Galaxy S24 Ultra SM-S928B 17.3 cm (6.8\") Dual SIM 5G 12 GB 256 GB 5000 mAh Black",
            "ProductName": "Galaxy S24 Ultra",
            "Brand": "Samsung",
            "Category": {"Name": {"Value": "Smartphones"}}
        },
        "FeaturesGroups": [
            {"Features": [
                icecat_feature("Display diagonal", "17.3 cm (6.8\")"),
                icecat_feature("Display resolution", "3120 x 1440 pixels"),
                icecat_feature("Display technology", "Dynamic AMOLED 2X"),
                icecat_feature("Internal storage capacity", "256 GB"),
                icecat_feature("RAM capacity", "12 GB"),
                icecat_feature("Product colour", "Titanium Black"),
            ]},
            {"Features": [
                icecat_feature("Processor model", "Snapdragon 8 Gen 3"),
                icecat_feature("Battery capacity", "5000 mAh"),
                icecat_feature("Operating system installed", "Android 14"),
                icecat_feature("Width", "79 mm"),
                icecat_feature("Height", "162.3 mm"),
                icecat_feature("Depth", "8.6 mm"),
                icecat_feature("Weight", "232 g"),
            ]}
        ]
    }});
    let facts = icecat_facts(&body).unwrap();
    assert_eq!(facts.brand.as_deref(), Some("Samsung"));
    assert_eq!(facts.name.as_deref(), Some("Galaxy S24 Ultra"));
    assert_eq!(facts.category.as_deref(), Some("Smartphones"));
    assert!(
        facts
            .title
            .as_deref()
            .unwrap()
            .starts_with("Samsung Galaxy S24 Ultra SM-S928B")
    );
    assert_eq!(facts.kind, Some(ItemKind::Device));
    assert_eq!(facts.storage.as_deref(), Some("256 GB"));
    assert_eq!(facts.memory.as_deref(), Some("12 GB"));
    assert_eq!(facts.color.as_deref(), Some("Titanium Black"));
    let specification = |name: &str| {
        facts
            .specifications
            .iter()
            .find(|entry| entry.name == name)
            .map(|entry| entry.value.as_str())
    };
    assert_eq!(
        specification("Display"),
        Some("17.3 cm (6.8\"), 3120 x 1440 pixels, Dynamic AMOLED 2X")
    );
    assert_eq!(specification("Processor"), Some("Snapdragon 8 Gen 3"));
    assert_eq!(specification("Battery"), Some("5000 mAh"));
    assert_eq!(specification("Operating system"), Some("Android 14"));
    assert_eq!(
        specification("Dimensions"),
        Some("79 mm × 162.3 mm × 8.6 mm")
    );
    assert_eq!(specification("Weight"), Some("232 g"));
    assert!(icecat_facts(&json!({"msg": "OK"})).is_none());
}

#[test]
fn reads_an_icecat_accessory_battery_as_capacity() {
    let body = json!({"data": {
        "GeneralInfo": {
            "ProductName": "PowerCore 10000",
            "Brand": "Anker",
            "Category": {"Name": {"Value": "Power banks"}}
        },
        "FeaturesGroups": [{"Features": [
            icecat_feature("Battery capacity", "10000 mAh"),
            icecat_feature("Internal storage capacity", "8 GB"),
        ]}]
    }});
    let facts = icecat_facts(&body).unwrap();
    assert_eq!(facts.kind, Some(ItemKind::Accessory));
    assert_eq!(facts.storage, None);
    assert_eq!(
        facts.specifications,
        vec![Specification {
            name: "Capacity".into(),
            value: "10000 mAh".into()
        }]
    );
}

#[test]
fn reads_hicelltek_models() {
    let facts = hicelltek_facts(&json!({
        "found": true,
        "brand": {"name": "Apple"},
        "model": "A3106",
        "marketing_name": "iPhone 15 Pro Max",
        "specifications": {"network_technology": "GSM / HSPA / LTE / 5G"}
    }))
    .unwrap();
    assert_eq!(facts.brand.as_deref(), Some("Apple"));
    assert_eq!(facts.name.as_deref(), Some("iPhone 15 Pro Max"));
    assert_eq!(
        facts.specifications,
        vec![
            Specification {
                name: "Model number".into(),
                value: "A3106".into()
            },
            Specification {
                name: "Network".into(),
                value: "5G, 4G, 3G, 2G".into()
            }
        ]
    );
    assert!(hicelltek_facts(&json!({"found": false})).is_none());
}

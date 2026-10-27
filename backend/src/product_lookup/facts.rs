//! What a product look-up found, in Add item's own terms: brand, product
//! name, storage, memory, color and specification rows named as Add item
//! names them (`frontend/src/features/catalog/product-spec-templates.ts`).

use serde::{Deserialize, Serialize};

/// Longest text kept from a provider: the catalog's name limit.
const MAX_TEXT: usize = 200;
/// A product keeps at most 20 specifications.
pub(super) const MAX_SPECIFICATIONS: usize = 20;
/// Photo links kept from one source, best first.
pub(super) const MAX_PHOTOS: usize = 4;
/// The specification row that holds the maker's model number, such as
/// "SM-S928B", which another source can be asked about.
pub(super) const MODEL_NUMBER: &str = "Model number";

/// Device or accessory, when the source says what the product is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemKind {
    Device,
    Accessory,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Specification {
    pub name: String,
    pub value: String,
}

/// One source's answer, also as kept in `product_lookup_answers`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ProductFacts {
    pub brand: Option<String>,
    /// The product (model) name without brand, sizes or color, such as
    /// "Galaxy S24 Ultra".
    pub name: Option<String>,
    /// The source's full product title.
    pub title: Option<String>,
    pub kind: Option<ItemKind>,
    /// The source's most specific category, such as "Mobile Phones", to
    /// match one of the shop's categories.
    pub category: Option<String>,
    pub color: Option<String>,
    /// "256 GB" or "1 TB", as the storage field takes it.
    pub storage: Option<String>,
    /// RAM such as "12 GB".
    pub memory: Option<String>,
    pub specifications: Vec<Specification>,
    /// Product photo links (`super::photo_url`), best first. Merged
    /// answers list them apart, with their source.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub photos: Vec<String>,
}

impl ProductFacts {
    /// Facts read from a listing title, with the brand and kind the source
    /// gave separately. Without a kind, the title's own words decide it
    /// when they clearly name an accessory or a phone.
    pub(super) fn from_title(brand: Option<&str>, title: &str, kind: Option<ItemKind>) -> Self {
        let brand = brand.and_then(brand_name);
        let mut facts = Self {
            title: clean(title),
            kind: kind.or_else(|| kind_from_category(title)),
            ..Self::default()
        };
        if let Some(title) = facts.title.clone() {
            let parsed = parse_title(&title, brand.as_deref(), facts.kind);
            facts.name = parsed.name;
            facts.color = parsed.color;
            if facts.kind == Some(ItemKind::Accessory) {
                // A memory card's or drive's size is its capacity, not storage.
                if let Some(capacity) = parsed.storage {
                    facts.add_specification("Capacity", &capacity);
                }
            } else {
                facts.storage = parsed.storage;
                facts.memory = parsed.memory;
            }
        }
        facts.brand = brand;
        facts
    }

    /// True when the answer names the product, not only its brand.
    pub(super) fn names_product(&self) -> bool {
        self.name.is_some() || self.title.is_some()
    }

    /// The maker's model number, when a source gave one.
    pub(super) fn model_number(&self) -> Option<&str> {
        self.specifications
            .iter()
            .find(|entry| entry.name == MODEL_NUMBER)
            .map(|entry| entry.value.as_str())
    }

    /// A specification row, cleaned; a blank value or a name already
    /// given is skipped.
    pub(super) fn add_specification(&mut self, name: &str, value: &str) {
        let Some(value) = clean(value) else { return };
        if self.specifications.len() >= MAX_SPECIFICATIONS
            || self
                .specifications
                .iter()
                .any(|entry| entry.name.eq_ignore_ascii_case(name))
        {
            return;
        }
        self.specifications.push(Specification {
            name: name.to_owned(),
            value,
        });
    }
}

/// Provider text made safe for a catalog field: no control characters,
/// single spaces, at most 200 characters; blank text is none.
pub(super) fn clean(text: &str) -> Option<String> {
    let spaced: String = text
        .chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .collect();
    let joined = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut: String = joined.chars().take(MAX_TEXT).collect();
    let trimmed = cut.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

/// A maker's model number rather than a marketing name: one word of
/// letters and digits with at least one of each, such as "SM-S928B" or
/// "A3102". A dual-SIM mark ("SM-S928B/DS") is dropped.
pub(super) fn model_code(text: &str) -> Option<String> {
    let text = text.trim();
    let code = text
        .strip_suffix("/DS")
        .or_else(|| text.strip_suffix("/ds"))
        .unwrap_or(text);
    let plain = code
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'));
    let letters = code
        .chars()
        .any(|character| character.is_ascii_alphabetic());
    let digits = code.chars().any(|character| character.is_ascii_digit());
    (plain && letters && digits && (3..=24).contains(&code.len())).then(|| code.to_uppercase())
}

/// A brand as a shop names it: the first of a list, without company
/// suffixes, "Apple Inc." → "Apple", "samsung" → "Samsung".
pub(super) fn brand_name(raw: &str) -> Option<String> {
    const SUFFIXES: &[&str] = &[
        "electronics",
        "inc",
        "ltd",
        "llc",
        "limited",
        "corporation",
        "corp",
        "co",
        "gmbh",
        "technology",
        "technologies",
    ];
    let first = raw.split([',', ';']).next().unwrap_or_default();
    let mut words: Vec<&str> = first.split_whitespace().collect();
    while words.len() > 1 {
        let last = words[words.len() - 1].trim_end_matches('.').to_lowercase();
        if SUFFIXES.contains(&last.as_str()) {
            words.pop();
        } else {
            break;
        }
    }
    let name = clean(&words.join(" "))?;
    if name.chars().any(char::is_uppercase) {
        return Some(name);
    }
    let mut characters = name.chars();
    let first = characters.next()?;
    Some(first.to_uppercase().chain(characters).collect())
}

/// The most specific part of a source's category: "Mobile Phones" from
/// "Electronics > Telephony > Mobile Phones", "Smartphones" from the tag
/// "en:smartphones".
pub(super) fn category_name(path: &str) -> Option<String> {
    let last = path.rsplit('>').next().unwrap_or_default().trim();
    let last = match last.split_once(':') {
        Some((language, tag)) if language.len() == 2 => tag,
        _ => last,
    };
    let name = clean(&last.replace(['-', '_'], " "))?;
    let mut characters = name.chars();
    let first = characters.next()?;
    Some(first.to_uppercase().chain(characters).collect())
}

/// What a category, product type or title says the product is.
/// Accessory words win, so "Mobile Phone Cases" is an accessory.
pub(super) fn kind_from_category(text: &str) -> Option<ItemKind> {
    let lower = text.to_lowercase().replace(['-', '_'], " ");
    const ACCESSORY: &[&str] = &[
        "accessor",
        "case",
        "cover",
        "cable",
        "charger",
        "adapter",
        "protector",
        "headphone",
        "earphone",
        "earbud",
        "headset",
        "speaker",
        "power bank",
        "memory card",
        "microsd",
        "flash drive",
        "car mount",
        "phone holder",
        "watch band",
        "watch strap",
    ];
    const DEVICE: &[&str] = &[
        "smartphone",
        "mobile phone",
        "cell phone",
        "feature phone",
        "telephony",
        "tablet",
        "laptop",
        "notebook computer",
        "smartwatch",
        "smart watch",
    ];
    if ACCESSORY.iter().any(|word| lower.contains(word)) {
        Some(ItemKind::Accessory)
    } else if DEVICE.iter().any(|word| lower.contains(word)) {
        Some(ItemKind::Device)
    } else {
        None
    }
}

/// The network generations a radio band list covers, newest first:
/// "5G, 4G, 3G, 2G".
pub(super) fn network_from_bands<'a>(bands: impl IntoIterator<Item = &'a str>) -> Option<String> {
    let mut generations = [false; 4];
    for band in bands {
        let upper = band.to_uppercase();
        if upper.contains("NR") || upper.contains("5G") {
            generations[0] = true;
        }
        if upper.contains("LTE") {
            generations[1] = true;
        }
        if ["WCDMA", "UMTS", "HSPA", "HSDPA", "HSUPA", "CDMA"]
            .iter()
            .any(|name| upper.contains(name))
        {
            generations[2] = true;
        }
        if upper.starts_with("GSM") {
            generations[3] = true;
        }
    }
    let names: Vec<&str> = ["5G", "4G", "3G", "2G"]
        .into_iter()
        .zip(generations)
        .filter_map(|(name, present)| present.then_some(name))
        .collect();
    (!names.is_empty()).then(|| names.join(", "))
}

/// The first size in a provider's value as the storage field takes it:
/// "256 GB", "1000 GB" → "1 TB"; none when the text has no size.
pub(super) fn capacity_text(text: &str) -> Option<String> {
    let tokens = tokens(text);
    let mut size = *capacities(&tokens).first()?;
    if !size.terabytes && size.gigabytes >= 1000.0 && size.gigabytes % 1000.0 == 0.0 {
        size.gigabytes = size.gigabytes / 1000.0 * 1024.0;
        size.terabytes = true;
    } else if !size.terabytes && size.gigabytes >= 1024.0 && size.gigabytes % 1024.0 == 0.0 {
        size.terabytes = true;
    }
    Some(size.text())
}

#[derive(Debug, Default, PartialEq, Eq)]
struct ParsedTitle {
    name: Option<String>,
    color: Option<String>,
    storage: Option<String>,
    memory: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Token {
    Word(String),
    /// "+" or "/" between two sizes, as in "8GB+256GB".
    Join,
    /// A comma, bracket, bar or lone dash: the product name ends here.
    Stop,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Capacity {
    start: usize,
    /// Index of the token that ends the size ("GB" in "256 GB").
    end: usize,
    gigabytes: f64,
    terabytes: bool,
    ram: bool,
}

impl Capacity {
    fn text(&self) -> String {
        let (amount, unit) = if self.terabytes {
            (self.gigabytes / 1024.0, "TB")
        } else {
            (self.gigabytes, "GB")
        };
        let number = format!("{amount:.2}");
        format!(
            "{} {unit}",
            number.trim_end_matches('0').trim_end_matches('.')
        )
    }
}

fn tokens(title: &str) -> Vec<Token> {
    fn flush(word: &mut String, tokens: &mut Vec<Token>) {
        if word == "-" {
            word.clear();
            tokens.push(Token::Stop);
        } else if !word.is_empty() {
            tokens.push(Token::Word(std::mem::take(word)));
        }
    }
    let mut tokens = Vec::new();
    let mut word = String::new();
    for character in title.chars() {
        match character {
            '+' | '/' => {
                flush(&mut word, &mut tokens);
                tokens.push(Token::Join);
            }
            '(' | ')' | '[' | ']' | '{' | '}' | ',' | '|' | ';' | '–' | '—' => {
                flush(&mut word, &mut tokens);
                tokens.push(Token::Stop);
            }
            character if character.is_whitespace() => flush(&mut word, &mut tokens),
            character => word.push(character),
        }
    }
    flush(&mut word, &mut tokens);
    tokens
}

fn word(tokens: &[Token], index: usize) -> Option<&str> {
    match tokens.get(index) {
        Some(Token::Word(word)) => Some(word.as_str()),
        _ => None,
    }
}

/// "256", "256GB", "1.5TB" → amount and unit (none when only a number).
fn size_parts(word: &str) -> Option<(f64, Option<bool>)> {
    let lower = word.to_lowercase();
    let (number, unit) = if let Some(number) = lower.strip_suffix("gb") {
        (number, Some(false))
    } else if let Some(number) = lower.strip_suffix("tb") {
        (number, Some(true))
    } else {
        (lower.as_str(), None)
    };
    if number.is_empty() || !number.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return None;
    }
    let amount: f64 = number.parse().ok()?;
    (amount > 0.0).then_some((amount, unit))
}

fn capacities(tokens: &[Token]) -> Vec<Capacity> {
    let mut found = Vec::new();
    let mut index = 0;
    while index < tokens.len() {
        let Some((amount, unit)) = word(tokens, index).and_then(size_parts) else {
            index += 1;
            continue;
        };
        let (terabytes, end) = match unit {
            Some(terabytes) => (terabytes, index),
            None => match word(tokens, index + 1).map(str::to_lowercase).as_deref() {
                Some("gb") => (false, index + 1),
                Some("tb") => (true, index + 1),
                _ => {
                    index += 1;
                    continue;
                }
            },
        };
        let ram = word(tokens, end + 1).is_some_and(|next| next.eq_ignore_ascii_case("ram"))
            || index
                .checked_sub(1)
                .and_then(|previous| word(tokens, previous))
                .is_some_and(|previous| previous.eq_ignore_ascii_case("ram"));
        found.push(Capacity {
            start: index,
            end,
            gigabytes: if terabytes { amount * 1024.0 } else { amount },
            terabytes,
            ram,
        });
        index = end + 1;
    }
    // "8GB+256GB" or "8GB/256GB": the smaller size first is memory.
    for pair in 1..found.len() {
        let (first, second) = (found[pair - 1], found[pair]);
        if second.start == first.end + 2
            && tokens.get(first.end + 1) == Some(&Token::Join)
            && first.gigabytes < second.gigabytes
            && !first.terabytes
        {
            found[pair - 1].ram = true;
        }
    }
    found
}

const COLOR_WORDS: &[&str] = &[
    "black",
    "white",
    "blue",
    "green",
    "red",
    "pink",
    "purple",
    "yellow",
    "gold",
    "silver",
    "gray",
    "grey",
    "graphite",
    "titanium",
    "midnight",
    "starlight",
    "navy",
    "violet",
    "cream",
    "lavender",
    "mint",
    "orange",
    "bronze",
    "coral",
    "teal",
    "beige",
    "brown",
    "rose",
    "champagne",
    "onyx",
    "cobalt",
    "sapphire",
    "emerald",
    "jade",
    "amber",
    "obsidian",
    "porcelain",
    "charcoal",
    "lime",
    "lilac",
    "aqua",
    "ultramarine",
    "copper",
];

fn is_color_word(word: &str) -> bool {
    COLOR_WORDS.contains(&word.to_lowercase().as_str())
}

/// Words about the offer, not the model; a device or unknown product's
/// name ends before them ("Galaxy A55 5G Dual SIM" → "Galaxy A55 5G").
const OFFER_WORDS: &[&str] = &[
    "smartphone",
    "smartphones",
    "cellphone",
    "unlocked",
    "locked",
    "dual",
    "esim",
    "factory",
    "international",
    "global",
    "version",
    "renewed",
    "refurbished",
];
/// A device's name also ends at these; an accessory's keeps them
/// ("Case for iPhone 15").
const DEVICE_TAIL_WORDS: &[&str] = &["phone", "mobile", "cell", "sim", "with", "for"];

fn is_offer_word(word: &str, kind: Option<ItemKind>) -> bool {
    let lower = word.to_lowercase();
    OFFER_WORDS.contains(&lower.as_str())
        || (kind == Some(ItemKind::Device) && DEVICE_TAIL_WORDS.contains(&lower.as_str()))
}

/// The title's tokens without a leading brand ("Apple - 20W Adapter").
fn without_brand(mut tokens: Vec<Token>, brand: Option<&str>) -> Vec<Token> {
    let Some(brand) = brand else { return tokens };
    let brand_words: Vec<&str> = brand.split_whitespace().collect();
    let starts_with_brand = brand_words
        .iter()
        .enumerate()
        .all(|(index, brand)| word(&tokens, index).is_some_and(|w| w.eq_ignore_ascii_case(brand)));
    if !starts_with_brand {
        return tokens;
    }
    let mut rest = tokens.split_off(brand_words.len());
    let leading_stops = rest
        .iter()
        .take_while(|token| **token != Token::Join && !matches!(token, Token::Word(_)))
        .count();
    rest.drain(..leading_stops);
    if rest.iter().any(|token| matches!(token, Token::Word(_))) {
        rest
    } else {
        tokens.extend(rest);
        tokens
    }
}

fn parse_title(title: &str, brand: Option<&str>, kind: Option<ItemKind>) -> ParsedTitle {
    let tokens = without_brand(tokens(title), brand);
    let sizes = capacities(&tokens);
    let memory = sizes
        .iter()
        .find(|size| size.ram && !size.terabytes && size.gigabytes <= 128.0)
        .map(Capacity::text);
    let storage = sizes
        .iter()
        .find(|size| !size.ram && size.gigabytes >= 8.0)
        .map(Capacity::text);
    let in_size = |index: usize| {
        sizes
            .iter()
            .any(|size| (size.start..=size.end).contains(&index))
    };
    let is_ram = |index: usize| word(&tokens, index).is_some_and(|w| w.eq_ignore_ascii_case("ram"));

    // Color: a run of one to three words with a color word that follows a
    // size or a stop, as in "256GB Titanium Black" or "- White".
    let mut color = None;
    let mut color_start = None;
    let mut run: Vec<(usize, &str)> = Vec::new();
    let mut close_run = |run: &mut Vec<(usize, &str)>| {
        if color.is_none()
            && (1..=3).contains(&run.len())
            && run.iter().any(|(_, word)| is_color_word(word))
        {
            color = Some(
                run.iter()
                    .map(|(_, word)| *word)
                    .collect::<Vec<_>>()
                    .join(" "),
            );
            color_start = Some(run[0].0);
        }
        run.clear();
    };
    for (index, token) in tokens.iter().enumerate() {
        match token {
            Token::Word(text) if !in_size(index) && !is_ram(index) => {
                if is_offer_word(text, kind) {
                    close_run(&mut run);
                    continue;
                }
                let opens = index.checked_sub(1).is_some_and(|previous| {
                    in_size(previous)
                        || is_ram(previous)
                        || matches!(tokens[previous], Token::Stop | Token::Join)
                });
                if !run.is_empty() || opens {
                    run.push((index, text.as_str()));
                }
            }
            _ => close_run(&mut run),
        }
    }
    close_run(&mut run);

    // Name: the words before the first stop or color; a device's also end
    // at its sizes and offer words, while an accessory keeps them
    // ("128GB Ultra microSDXC").
    let accessory = kind == Some(ItemKind::Accessory);
    let mut name_words: Vec<&str> = Vec::new();
    for (index, token) in tokens.iter().enumerate() {
        let Token::Word(text) = token else {
            if accessory || !name_words.is_empty() || *token == Token::Stop {
                break;
            }
            continue;
        };
        if color_start.is_some_and(|start| index >= start)
            || (!accessory && (in_size(index) || is_ram(index) || is_offer_word(text, kind)))
        {
            break;
        }
        name_words.push(text);
    }
    ParsedTitle {
        name: clean(&name_words.join(" ")),
        color,
        storage,
        memory,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facts(brand: &str, title: &str, kind: Option<ItemKind>) -> ProductFacts {
        ProductFacts::from_title(Some(brand), title, kind)
    }

    #[test]
    fn reads_model_sizes_and_color_from_a_phone_title() {
        let found = facts(
            "Samsung",
            "Samsung Galaxy S24 Ultra 5G 256GB 12GB RAM Titanium Black (Unlocked)",
            Some(ItemKind::Device),
        );
        assert_eq!(found.brand.as_deref(), Some("Samsung"));
        assert_eq!(found.name.as_deref(), Some("Galaxy S24 Ultra 5G"));
        assert_eq!(found.storage.as_deref(), Some("256 GB"));
        assert_eq!(found.memory.as_deref(), Some("12 GB"));
        assert_eq!(found.color.as_deref(), Some("Titanium Black"));
    }

    #[test]
    fn reads_joined_memory_and_storage() {
        let found = facts(
            "Xiaomi",
            "Xiaomi Redmi Note 13 8GB+256GB Midnight Black",
            None,
        );
        assert_eq!(found.name.as_deref(), Some("Redmi Note 13"));
        assert_eq!(found.memory.as_deref(), Some("8 GB"));
        assert_eq!(found.storage.as_deref(), Some("256 GB"));
        assert_eq!(found.color.as_deref(), Some("Midnight Black"));
    }

    #[test]
    fn stops_the_name_at_commas_and_offer_words() {
        let found = facts(
            "Apple",
            "Apple iPhone 15 Pro Max, 1TB, Natural Titanium - Unlocked (Renewed)",
            Some(ItemKind::Device),
        );
        assert_eq!(found.name.as_deref(), Some("iPhone 15 Pro Max"));
        assert_eq!(found.storage.as_deref(), Some("1 TB"));
        assert_eq!(found.color.as_deref(), Some("Natural Titanium"));
        let dual = facts("Samsung", "Samsung Galaxy A55 5G Dual SIM 128 GB", None);
        assert_eq!(dual.name.as_deref(), Some("Galaxy A55 5G"));
        assert_eq!(dual.storage.as_deref(), Some("128 GB"));
        assert_eq!(dual.color, None);
    }

    #[test]
    fn keeps_an_accessory_title_as_its_name_and_its_size_as_capacity() {
        let adapter = facts("Apple", "Apple - 20W USB-C Power Adapter - White", None);
        assert_eq!(adapter.kind, Some(ItemKind::Accessory));
        assert_eq!(adapter.name.as_deref(), Some("20W USB-C Power Adapter"));
        assert_eq!(adapter.color.as_deref(), Some("White"));
        let case = facts("Spigen", "Spigen Ultra Hybrid Case for iPhone 15 Pro", None);
        assert_eq!(
            case.name.as_deref(),
            Some("Ultra Hybrid Case for iPhone 15 Pro")
        );
        let card = facts("SanDisk", "SanDisk 128GB Ultra microSDXC", None);
        assert_eq!(card.kind, Some(ItemKind::Accessory));
        assert_eq!(card.name.as_deref(), Some("128GB Ultra microSDXC"));
        assert_eq!(card.storage, None);
        assert_eq!(
            card.specifications,
            vec![Specification {
                name: "Capacity".into(),
                value: "128 GB".into()
            }]
        );
    }

    #[test]
    fn keeps_a_title_that_is_only_the_brand() {
        let found = facts("Nokia", "Nokia", None);
        assert_eq!(found.name.as_deref(), Some("Nokia"));
    }

    #[test]
    fn cleans_provider_text_and_brands() {
        assert_eq!(clean("  Galaxy\u{0}  S24\n "), Some("Galaxy S24".into()));
        assert_eq!(clean(" \t "), None);
        assert_eq!(clean(&"x".repeat(300)).map(|text| text.len()), Some(200));
        assert_eq!(brand_name("Apple Inc."), Some("Apple".into()));
        assert_eq!(
            brand_name("samsung,Samsung Electronics"),
            Some("Samsung".into())
        );
        assert_eq!(brand_name("LG Electronics"), Some("LG".into()));
        assert_eq!(brand_name(" "), None);
    }

    #[test]
    fn tells_devices_from_accessories() {
        assert_eq!(
            kind_from_category("Electronics > Communications > Telephony > Mobile Phones"),
            Some(ItemKind::Device)
        );
        assert_eq!(
            kind_from_category("Electronics > Telephony > Mobile Phone Accessories > Cases"),
            Some(ItemKind::Accessory)
        );
        assert_eq!(kind_from_category("Smartphone"), Some(ItemKind::Device));
        assert_eq!(kind_from_category("en:smartphones"), Some(ItemKind::Device));
        assert_eq!(kind_from_category("Electronics"), None);
    }

    #[test]
    fn keeps_the_most_specific_category_name() {
        assert_eq!(
            category_name("Electronics > Communications > Telephony > Mobile Phones").as_deref(),
            Some("Mobile Phones")
        );
        assert_eq!(
            category_name("en:power-banks").as_deref(),
            Some("Power banks")
        );
        assert_eq!(category_name("Smartphones").as_deref(), Some("Smartphones"));
        assert_eq!(category_name(" > "), None);
    }

    #[test]
    fn summarizes_radio_bands() {
        assert_eq!(
            network_from_bands(["GSM 900", "WCDMA FDD Band 1", "LTE FDD BAND 3", "NR n78"]),
            Some("5G, 4G, 3G, 2G".into())
        );
        assert_eq!(network_from_bands(["GSM 1800"]), Some("2G".into()));
        assert_eq!(network_from_bands(Vec::<&str>::new()), None);
    }

    #[test]
    fn tells_model_numbers_from_marketing_names() {
        assert_eq!(model_code("SM-S928B/DS").as_deref(), Some("SM-S928B"));
        assert_eq!(model_code("a3102").as_deref(), Some("A3102"));
        assert_eq!(model_code("Galaxy S24 Ultra"), None);
        assert_eq!(model_code("iPhone"), None);
        assert_eq!(model_code("12"), None);
    }

    #[test]
    fn reads_a_size_as_the_storage_field_takes_it() {
        assert_eq!(capacity_text("256 GB"), Some("256 GB".into()));
        assert_eq!(capacity_text("1000 GB"), Some("1 TB".into()));
        assert_eq!(capacity_text("2TB"), Some("2 TB".into()));
        assert_eq!(capacity_text("12 GB"), Some("12 GB".into()));
        assert_eq!(capacity_text("no size"), None);
    }
}

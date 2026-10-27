//! A TAC list kept on the server (`KHANECT_TAC_DATABASE_FILE`), read once
//! at start. It takes any CSV with a `tac` column and brand and model
//! columns: Osmocom's export (`tac,name,name,...`, brand then model, after
//! a licence line), or `tac,brand,model` / `TAC,Make,Model` lists.

use std::collections::HashMap;
use std::path::Path;

use super::facts::{ItemKind, MODEL_NUMBER, ProductFacts, clean, model_code};

/// Osmocom's full export is about 3 MB.
const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
/// The header is within the first few lines.
const HEADER_SEARCH: usize = 5;

#[derive(Debug)]
pub(super) struct TacTable {
    /// TAC → brand and model.
    models: HashMap<String, (String, String)>,
}

impl TacTable {
    pub(super) fn load(path: &Path) -> Result<Self, String> {
        let size = std::fs::metadata(path)
            .map_err(|error| format!("the TAC database file cannot be read: {error}"))?
            .len();
        if size > MAX_FILE_BYTES {
            return Err("the TAC database file is larger than 64 MB".to_owned());
        }
        let text = std::fs::read_to_string(path)
            .map_err(|error| format!("the TAC database file cannot be read: {error}"))?;
        Self::parse(&text).map_err(str::to_owned)
    }

    pub(super) fn parse(text: &str) -> Result<Self, &'static str> {
        let mut records = Records::new(text);
        let mut columns = None;
        for _ in 0..HEADER_SEARCH {
            let Some(record) = records.next() else { break };
            if let Some(found) = Columns::from_header(&record) {
                columns = Some(found);
                break;
            }
        }
        let columns = columns.ok_or("the TAC database file has no tac, brand and model header")?;
        let mut models = HashMap::new();
        for record in records {
            let field = |index: usize| record.get(index).map(|value| value.trim());
            let Some(tac) = field(columns.tac) else {
                continue;
            };
            if tac.len() != 8 || !tac.bytes().all(|byte| byte.is_ascii_digit()) {
                continue;
            }
            let brand = field(columns.brand).and_then(clean);
            let model = field(columns.model).and_then(clean);
            if let (Some(brand), Some(model)) = (brand, model) {
                models.entry(tac.to_owned()).or_insert((brand, model));
            }
        }
        if models.is_empty() {
            return Err("the TAC database file has no TAC rows");
        }
        Ok(Self { models })
    }

    #[cfg(test)]
    pub(super) fn len(&self) -> usize {
        self.models.len()
    }

    /// The phone a TAC names; a model given as a model number ("SM-G935F")
    /// is also kept as one, so its specifications can be asked for.
    pub(super) fn find(&self, tac: &str) -> Option<ProductFacts> {
        let (brand, model) = self.models.get(tac)?;
        let mut facts = ProductFacts::from_title(Some(brand), model, Some(ItemKind::Device));
        if let Some(code) = model_code(model) {
            facts.add_specification(MODEL_NUMBER, &code);
        }
        Some(facts)
    }
}

struct Columns {
    tac: usize,
    brand: usize,
    model: usize,
}

impl Columns {
    fn from_header(record: &[String]) -> Option<Self> {
        let names: Vec<String> = record
            .iter()
            .map(|name| name.trim().to_ascii_lowercase().replace(' ', "_"))
            .collect();
        let position = |wanted: &[&str]| {
            names
                .iter()
                .position(|name| wanted.contains(&name.as_str()))
        };
        let tac = position(&["tac"])?;
        let plain_names: Vec<usize> = names
            .iter()
            .enumerate()
            .filter_map(|(index, name)| (name == "name").then_some(index))
            .collect();
        let brand = position(&["brand", "make", "manufacturer", "vendor"])
            .or_else(|| plain_names.first().copied())?;
        let model = position(&["model", "marketing_name", "model_name", "device"])
            .or_else(|| plain_names.iter().copied().find(|index| *index != brand))?;
        Some(Self { tac, brand, model })
    }
}

/// CSV records: commas, double-quoted fields with `""` escapes, quoted
/// line breaks, and `\n` or `\r\n` line ends.
struct Records<'a> {
    characters: std::iter::Peekable<std::str::Chars<'a>>,
}

impl<'a> Records<'a> {
    fn new(text: &'a str) -> Self {
        Self {
            characters: text.trim_start_matches('\u{feff}').chars().peekable(),
        }
    }
}

impl Iterator for Records<'_> {
    type Item = Vec<String>;

    fn next(&mut self) -> Option<Vec<String>> {
        self.characters.peek()?;
        let mut record = Vec::new();
        let mut field = String::new();
        let mut quoted = false;
        while let Some(character) = self.characters.next() {
            match character {
                '"' if quoted => {
                    if self.characters.peek() == Some(&'"') {
                        self.characters.next();
                        field.push('"');
                    } else {
                        quoted = false;
                    }
                }
                '"' if field.is_empty() => quoted = true,
                ',' if !quoted => record.push(std::mem::take(&mut field)),
                '\n' if !quoted => break,
                '\r' if !quoted => {}
                character => field.push(character),
            }
        }
        record.push(field);
        Some(record)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OSMOCOM: &str = "Osmocom TAC database under CC-BY-SA v3.0 (c) Harald Welte 2016\n\
tac,name,name,contributor,comment,gsmarena,gsmarena,aka\n\
01194800,Apple,iPhone 3GS,,,http://www.gsmarena.com/apple_iphone_3gs-2826.php,,\"iPhone 3GS 16GB,iPhone 3GS 32GB\"\n\
35332411,Samsung,Galaxy S7 edge,,,,,\n\
35298307,Samsung,SM-G935F/DS,,,,,\n\
bad,Samsung,Galaxy,,,,,\n";

    #[test]
    fn reads_the_osmocom_export_after_its_licence_line() {
        let table = TacTable::parse(OSMOCOM).unwrap();
        assert_eq!(table.len(), 3);
        let found = table.find("01194800").unwrap();
        assert_eq!(found.brand.as_deref(), Some("Apple"));
        assert_eq!(found.name.as_deref(), Some("iPhone 3GS"));
        assert_eq!(found.kind, Some(ItemKind::Device));
        assert_eq!(
            table.find("35332411").unwrap().name.as_deref(),
            Some("Galaxy S7 edge")
        );
        assert!(table.find("99999999").is_none());
        assert_eq!(table.find("35332411").unwrap().model_number(), None);
        assert_eq!(
            table.find("35298307").unwrap().model_number(),
            Some("SM-G935F")
        );
    }

    #[test]
    fn reads_named_brand_and_model_columns_and_quoted_fields() {
        let table =
            TacTable::parse("TAC,Make,Model\r\n35391012,Samsung,\"Galaxy S25 Ultra, 5G\"\r\n")
                .unwrap();
        let found = table.find("35391012").unwrap();
        assert_eq!(found.brand.as_deref(), Some("Samsung"));
        assert_eq!(found.name.as_deref(), Some("Galaxy S25 Ultra"));
        assert_eq!(found.title.as_deref(), Some("Galaxy S25 Ultra, 5G"));
    }

    #[test]
    fn refuses_a_file_without_a_header_or_rows() {
        assert!(TacTable::parse("35391012,Samsung,Galaxy\n").is_err());
        assert!(TacTable::parse("tac,brand,model\n").is_err());
    }
}

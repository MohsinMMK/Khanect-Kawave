use std::collections::{HashMap, HashSet};

use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgConnection, PgPool, Row};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::parse_money;

use super::catalog::{CatalogAttribute, normalize_attributes, normalize_barcode};
use super::catalog_units::{MAX_PACK_NAME_CHARS, MAX_PACK_SYMBOL_CHARS};
use super::ledger::{hash_payload, require_idempotency_key};

const MAX_IMPORT_ROWS: usize = 500;
const MAX_VARIATIONS: usize = 3;
const MAX_VARIATION_NAME_CHARS: usize = 40;
const MAX_VARIATION_VALUE_CHARS: usize = 60;
type ExistingProduct = (String, Option<String>, Vec<CatalogAttribute>);

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CatalogImportRow {
    pub row_number: usize,
    pub product_name: String,
    #[serde(default)]
    pub brand: String,
    #[serde(default)]
    pub category: String,
    pub sku: String,
    #[serde(default)]
    pub barcode: String,
    pub variant_name: String,
    pub tracking_mode: String,
    pub condition_default: String,
    #[serde(default)]
    pub required_identifier_kind: String,
    #[serde(default)]
    pub base_unit_symbol: String,
    #[serde(default)]
    pub stock_precision_class: String,
    #[serde(default)]
    pub pack_name: String,
    #[serde(default)]
    pub pack_symbol: String,
    #[serde(default)]
    pub stock_numerator: String,
    #[serde(default)]
    pub stock_denominator: String,
    #[serde(default)]
    pub trim: String,
    #[serde(default)]
    pub base_selling_price: String,
    #[serde(default)]
    pub attributes: Vec<CatalogAttribute>,
    /// What this item differs by, such as Size: M. Left out of the payload
    /// hash when empty, so an older file's hash stays the same.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub variations: Vec<ImportVariation>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ImportVariation {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ServiceImportRow {
    pub row_number: usize,
    pub name: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub base_selling_price: String,
}

#[derive(Debug, Deserialize)]
pub struct CatalogImportPreviewRequest {
    pub rows: Vec<CatalogImportRow>,
    #[serde(default)]
    pub services: Vec<ServiceImportRow>,
}

#[derive(Debug, Deserialize)]
pub struct CatalogImportCommitRequest {
    pub idempotency_key: String,
    pub preview_token: String,
    pub rows: Vec<CatalogImportRow>,
    #[serde(default)]
    pub services: Vec<ServiceImportRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogImportIssue {
    pub row_number: usize,
    pub field: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogImportPreviewRow {
    pub row_number: usize,
    pub product_action: String,
    pub variant_action: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogImportPreview {
    pub preview_token: String,
    pub row_count: usize,
    pub product_create_count: usize,
    pub variant_create_count: usize,
    pub service_create_count: usize,
    pub error_count: usize,
    pub rows: Vec<CatalogImportPreviewRow>,
    pub issues: Vec<CatalogImportIssue>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogImportCommitResult {
    pub imported_rows: usize,
    pub products_created: usize,
    pub variants_created: usize,
    #[serde(default)]
    pub trims_created: usize,
    #[serde(default)]
    pub services_created: usize,
    pub replayed: bool,
}

#[derive(Debug, Clone)]
struct NormalizedRow {
    product_name: String,
    brand: String,
    category_id: Option<String>,
    trim: Option<String>,
    sku: String,
    barcode: Option<String>,
    variant_name: String,
    tracking_mode: String,
    condition_default: String,
    required_identifier_kind: Option<String>,
    base_unit_id: Option<String>,
    stock_precision_class: Option<String>,
    base_selling_price: Option<Decimal>,
    pack: Option<ImportPack>,
    attributes: Vec<CatalogAttribute>,
    variations: Vec<ImportVariation>,
    product_key: String,
    existing_product_id: Option<String>,
}

#[derive(Debug, Clone)]
struct ImportPack {
    name: String,
    symbol: String,
    stock_numerator: i64,
    stock_denominator: i64,
}

impl NormalizedRow {
    fn variation(&self, index: usize) -> Option<&str> {
        self.variations.get(index).map(|entry| entry.value.as_str())
    }
}

/// The row's variations trimmed, or the reason they can't be saved.
fn normalize_variations(entries: &[ImportVariation]) -> Result<Vec<ImportVariation>, &'static str> {
    if entries.len() > MAX_VARIATIONS {
        return Err("An item can differ by at most 3 things.");
    }
    let mut names = HashSet::new();
    let mut clean = Vec::with_capacity(entries.len());
    for entry in entries {
        let (name, value) = (entry.name.trim(), entry.value.trim());
        if name.is_empty() || name.chars().count() > MAX_VARIATION_NAME_CHARS {
            return Err("Each variation name must be 1 to 40 characters.");
        }
        if value.is_empty() || value.chars().count() > MAX_VARIATION_VALUE_CHARS {
            return Err("Each variation must be 1 to 60 characters.");
        }
        if !names.insert(name.to_lowercase()) {
            return Err("Each variation needs a different name.");
        }
        clean.push(ImportVariation {
            name: name.to_owned(),
            value: value.to_owned(),
        });
    }
    Ok(clean)
}

/// The same item twice: one product, edition, condition and mix of values.
fn variation_key(trim: &str, condition: &str, values: &[String]) -> String {
    let values: Vec<String> = values.iter().map(|value| value.to_lowercase()).collect();
    format!(
        "{}\u{0}{condition}\u{0}{}",
        trim.to_lowercase(),
        values.join("\u{0}")
    )
}

fn same_names(left: &[String], right: &[String]) -> bool {
    left.len() == right.len()
        && left
            .iter()
            .zip(right)
            .all(|(left, right)| left.to_lowercase() == right.to_lowercase())
}

struct Validation {
    preview: CatalogImportPreview,
    normalized: Vec<NormalizedRow>,
    normalized_services: Vec<NormalizedService>,
}

#[derive(Debug, Clone)]
struct NormalizedService {
    name: String,
    notes: String,
    base_selling_price: Option<Decimal>,
}

fn pack_text_fits(name: &str, symbol: &str) -> bool {
    name.chars().count() <= MAX_PACK_NAME_CHARS && symbol.chars().count() <= MAX_PACK_SYMBOL_CHARS
}

fn positive_i64(
    value: &str,
    field: &str,
    row_number: usize,
    issues: &mut Vec<CatalogImportIssue>,
) -> Option<i64> {
    match value.trim().parse::<i64>() {
        Ok(number) if number > 0 => Some(number),
        _ => {
            add_issue(
                issues,
                row_number,
                field,
                format!("{field} must be a positive integer"),
            );
            None
        }
    }
}

fn import_token(rows: &[CatalogImportRow], services: &[ServiceImportRow]) -> String {
    hash_payload(&json!((rows, services)))
}

fn add_issue(
    issues: &mut Vec<CatalogImportIssue>,
    row_number: usize,
    field: &str,
    message: impl Into<String>,
) {
    issues.push(CatalogImportIssue {
        row_number,
        field: field.to_owned(),
        message: message.into(),
    });
}

fn required(value: &str, field: &str, row_number: usize, issues: &mut Vec<CatalogImportIssue>) {
    if value.trim().is_empty() || value.trim().chars().count() > 200 {
        add_issue(
            issues,
            row_number,
            field,
            format!("{field} must be 1 to 200 characters"),
        );
    }
}

fn positive_price(
    raw: &str,
    row_number: usize,
    field: &str,
    issues: &mut Vec<CatalogImportIssue>,
) -> Option<Decimal> {
    match parse_money(raw.trim()) {
        Ok(amount)
            if amount > Decimal::ZERO && amount < Decimal::new(1_000_000_000_000_000_000, 0) =>
        {
            Some(amount)
        }
        _ => {
            add_issue(
                issues,
                row_number,
                field,
                "Enter a selling price above zero.",
            );
            None
        }
    }
}

async fn validate_import(
    connection: &mut PgConnection,
    rows: &[CatalogImportRow],
    services: &[ServiceImportRow],
    lock_settings: bool,
) -> Result<Validation, AppError> {
    let token = import_token(rows, services);
    let mut issues = Vec::new();
    // A commit holds the switch for its whole transaction, so tracking can't
    // be turned off between this check and the serial items it creates.
    let device_identity = super::capabilities::Capability::DeviceIdentity;
    let devices_on = if lock_settings {
        super::capabilities::is_enabled_locked(&mut *connection, device_identity).await?
    } else {
        super::capabilities::is_enabled(&mut *connection, device_identity).await?
    };
    if rows.is_empty() && services.is_empty() {
        add_issue(
            &mut issues,
            0,
            "rows",
            "Add at least one item or service row.",
        );
    }
    if rows.len() > MAX_IMPORT_ROWS {
        add_issue(
            &mut issues,
            0,
            "rows",
            format!("An import can have at most {MAX_IMPORT_ROWS} rows."),
        );
    }
    if services.len() > MAX_IMPORT_ROWS {
        add_issue(
            &mut issues,
            0,
            "services",
            format!("An import can have at most {MAX_IMPORT_ROWS} services."),
        );
    }

    let category_rows = sqlx::query("SELECT id, name FROM catalog_categories WHERE is_active")
        .fetch_all(&mut *connection)
        .await?;
    let categories: HashMap<String, String> = category_rows
        .into_iter()
        .map(|row| {
            let name: String = row.get("name");
            (name.to_lowercase(), row.get("id"))
        })
        .collect();
    let base_unit_rows = sqlx::query("SELECT id, symbol FROM catalog_base_units WHERE is_active")
        .fetch_all(&mut *connection)
        .await?;
    let base_units: HashMap<String, String> = base_unit_rows
        .into_iter()
        .map(|row| {
            let symbol: String = row.get("symbol");
            (symbol.to_lowercase(), row.get("id"))
        })
        .collect();
    let brand_optional = crate::domain::catalog::brand_optional(&mut *connection).await?;
    let inactive_brands: HashSet<String> =
        sqlx::query_scalar("SELECT lower(name) FROM brands WHERE NOT is_active")
            .fetch_all(&mut *connection)
            .await?
            .into_iter()
            .collect();
    let product_rows = sqlx::query(
        "SELECT p.id, p.name, COALESCE(b.name, p.brand) AS brand, c.name AS category_name, p.attributes
         FROM products p LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN catalog_categories c ON c.id = p.category_id",
    )
    .fetch_all(&mut *connection)
    .await?;
    let mut products: HashMap<String, Vec<ExistingProduct>> = HashMap::new();
    for row in product_rows {
        let name: String = row.get("name");
        let brand: String = row.get("brand");
        let attributes: serde_json::Value = row.get("attributes");
        products
            .entry(format!(
                "{}\u{0}{}",
                name.to_lowercase(),
                brand.to_lowercase()
            ))
            .or_default()
            .push((
                row.get("id"),
                row.get("category_name"),
                serde_json::from_value(attributes).map_err(|_| AppError::internal())?,
            ));
    }
    let existing_trims: HashMap<(String, String), bool> =
        sqlx::query("SELECT product_id, lower(name) AS name, is_active FROM product_trims")
            .fetch_all(&mut *connection)
            .await?
            .into_iter()
            .map(|row| {
                let product_id: String = row.get("product_id");
                let name: String = row.get("name");
                let active: bool = row.get("is_active");
                ((product_id, name), active)
            })
            .collect();
    let existing_skus: HashSet<String> = sqlx::query_scalar("SELECT lower(sku) FROM variants")
        .fetch_all(&mut *connection)
        .await?
        .into_iter()
        .collect();
    let existing_barcodes: HashSet<String> =
        sqlx::query_scalar("SELECT barcode FROM variants WHERE barcode IS NOT NULL")
            .fetch_all(&mut *connection)
            .await?
            .into_iter()
            .collect();

    let saved_variation_names: HashMap<String, Vec<String>> = sqlx::query_as(
        "SELECT id, variation_names FROM products WHERE cardinality(variation_names) > 0",
    )
    .fetch_all(&mut *connection)
    .await?
    .into_iter()
    .collect();
    let mut saved_variations: HashSet<(String, String)> = HashSet::new();
    for row in sqlx::query(
        "SELECT v.product_id, COALESCE(t.name, '') AS trim, v.condition_default,
                ARRAY_REMOVE(ARRAY[v.variation_1, v.variation_2, v.variation_3], NULL) AS variation_values
         FROM variants v LEFT JOIN product_trims t ON t.id = v.trim_id
         WHERE v.variation_1 IS NOT NULL AND v.is_active",
    )
    .fetch_all(&mut *connection)
    .await?
    {
        let values: Vec<String> = row.get("variation_values");
        saved_variations.insert((
            row.get("product_id"),
            variation_key(row.get("trim"), row.get("condition_default"), &values),
        ));
    }

    let mut group_variations: HashMap<String, Vec<String>> = HashMap::new();
    let mut seen_variations = HashSet::new();
    let mut seen_rows = HashSet::new();
    let mut seen_skus = HashSet::new();
    let mut seen_barcodes = HashSet::new();
    let mut group_metadata: HashMap<String, (String, Vec<CatalogAttribute>)> = HashMap::new();
    let mut normalized = Vec::new();
    let mut preview_rows = Vec::new();

    for row in rows.iter().take(MAX_IMPORT_ROWS) {
        if !seen_rows.insert(row.row_number) {
            add_issue(
                &mut issues,
                row.row_number,
                "row_number",
                "Each row number must be different.",
            );
        }
        required(
            &row.product_name,
            "product_name",
            row.row_number,
            &mut issues,
        );
        required(&row.sku, "sku", row.row_number, &mut issues);
        if !brand_optional {
            required(&row.brand, "brand", row.row_number, &mut issues);
        }
        required(
            &row.variant_name,
            "variant_name",
            row.row_number,
            &mut issues,
        );
        let product_name = row.product_name.trim().to_owned();
        let brand = row.brand.trim().to_owned();
        if inactive_brands.contains(&brand.to_lowercase()) {
            add_issue(
                &mut issues,
                row.row_number,
                "brand",
                "This brand is not active. Turn it on in Manage brands first.",
            );
        }
        let category = row.category.trim().to_owned();
        let sku = row.sku.trim().to_owned();
        let barcode = if row.barcode.trim().is_empty() {
            None
        } else {
            match normalize_barcode(Some(&row.barcode)) {
                Ok(value) => value,
                Err(error) => {
                    add_issue(&mut issues, row.row_number, "barcode", error.message);
                    None
                }
            }
        };
        let variant_name = row.variant_name.trim().to_owned();
        let tracking_mode = row.tracking_mode.trim().to_lowercase();
        let condition_default = row.condition_default.trim().to_lowercase();
        let identifier = row.required_identifier_kind.trim().to_lowercase();
        let base_unit_symbol = row.base_unit_symbol.trim().to_lowercase();

        if !seen_skus.insert(sku.to_lowercase()) {
            add_issue(&mut issues, row.row_number, "sku", "duplicate SKU in file");
        } else if existing_skus.contains(&sku.to_lowercase()) {
            add_issue(&mut issues, row.row_number, "sku", "SKU already exists");
        }
        if let Some(barcode) = barcode.as_ref() {
            if !seen_barcodes.insert(barcode.clone()) {
                add_issue(
                    &mut issues,
                    row.row_number,
                    "barcode",
                    "This barcode appears more than once in the file.",
                );
            } else if existing_barcodes.contains(barcode) {
                add_issue(
                    &mut issues,
                    row.row_number,
                    "barcode",
                    "This barcode is already used by another item.",
                );
            }
        }
        if tracking_mode != "serialized" && tracking_mode != "quantity" {
            add_issue(
                &mut issues,
                row.row_number,
                "tracking_mode",
                "tracking_mode must be serialized (a device) or quantity (an accessory)",
            );
        }
        if tracking_mode == "serialized" && !devices_on {
            add_issue(
                &mut issues,
                row.row_number,
                "tracking_mode",
                "IMEI and serial number tracking is turned off, so import this row as quantity. An owner can turn tracking on in Settings, Features.",
            );
        }
        if !matches!(condition_default.as_str(), "new" | "used" | "refurbished") {
            add_issue(
                &mut issues,
                row.row_number,
                "condition_default",
                "condition_default must be new, used, or refurbished",
            );
        }
        let required_identifier_kind = if identifier.is_empty() {
            None
        } else {
            Some(identifier)
        };
        if tracking_mode == "serialized"
            && !matches!(required_identifier_kind.as_deref(), Some("imei" | "serial"))
        {
            add_issue(
                &mut issues,
                row.row_number,
                "required_identifier_kind",
                "A device must require imei or serial.",
            );
        }
        if tracking_mode == "quantity" && required_identifier_kind.is_some() {
            add_issue(
                &mut issues,
                row.row_number,
                "required_identifier_kind",
                "An accessory cannot require an IMEI or serial number.",
            );
        }
        let base_unit_id = if base_unit_symbol.is_empty() {
            None
        } else if tracking_mode != "quantity" {
            add_issue(
                &mut issues,
                row.row_number,
                "base_unit_symbol",
                "A device cannot have a unit.",
            );
            None
        } else {
            match base_units.get(&base_unit_symbol) {
                Some(id) => Some(id.clone()),
                None => {
                    add_issue(
                        &mut issues,
                        row.row_number,
                        "base_unit_symbol",
                        "The unit symbol must match an active unit.",
                    );
                    None
                }
            }
        };
        let stock_precision_class = match row.stock_precision_class.trim().to_lowercase().as_str() {
            "" => None,
            "whole" | "measured" if tracking_mode == "quantity" && base_unit_id.is_some() => {
                Some(row.stock_precision_class.trim().to_lowercase())
            }
            "whole" | "measured" => {
                add_issue(
                    &mut issues,
                    row.row_number,
                    "stock_precision_class",
                    "Stock precision needs an accessory with an active unit.",
                );
                None
            }
            _ => {
                add_issue(
                    &mut issues,
                    row.row_number,
                    "stock_precision_class",
                    "stock_precision_class must be whole or measured",
                );
                None
            }
        };
        let pack_fields = [
            row.pack_name.trim(),
            row.pack_symbol.trim(),
            row.stock_numerator.trim(),
            row.stock_denominator.trim(),
        ];
        let pack = if pack_fields.iter().all(|value| value.is_empty()) {
            None
        } else if pack_fields.iter().any(|value| value.is_empty()) {
            add_issue(
                &mut issues,
                row.row_number,
                "pack",
                "pack_name, pack_symbol, stock_numerator, and stock_denominator must be supplied together",
            );
            None
        } else if stock_precision_class.is_none() {
            add_issue(
                &mut issues,
                row.row_number,
                "pack",
                "pack requires stock_precision_class whole or measured",
            );
            None
        } else {
            let name = row.pack_name.trim();
            let symbol = row.pack_symbol.trim();
            if name.chars().count() > MAX_PACK_NAME_CHARS {
                add_issue(
                    &mut issues,
                    row.row_number,
                    "pack_name",
                    "pack_name must be 1 to 80 characters",
                );
            }
            if symbol.chars().count() > MAX_PACK_SYMBOL_CHARS {
                add_issue(
                    &mut issues,
                    row.row_number,
                    "pack_symbol",
                    "pack_symbol must be 1 to 20 characters",
                );
            }
            match (
                positive_i64(
                    &row.stock_numerator,
                    "stock_numerator",
                    row.row_number,
                    &mut issues,
                ),
                positive_i64(
                    &row.stock_denominator,
                    "stock_denominator",
                    row.row_number,
                    &mut issues,
                ),
            ) {
                (Some(stock_numerator), Some(stock_denominator))
                    if pack_text_fits(name, symbol) =>
                {
                    Some(ImportPack {
                        name: name.to_owned(),
                        symbol: symbol.to_owned(),
                        stock_numerator,
                        stock_denominator,
                    })
                }
                _ => None,
            }
        };
        let attributes = match normalize_attributes(row.attributes.clone()) {
            Ok(value) => value,
            Err(error) => {
                add_issue(&mut issues, row.row_number, "attributes", error.message);
                Vec::new()
            }
        };
        let category_id = if category.is_empty() {
            None
        } else if let Some(id) = categories.get(&category.to_lowercase()) {
            Some(id.clone())
        } else {
            add_issue(
                &mut issues,
                row.row_number,
                "category",
                "category does not exist or is inactive",
            );
            None
        };
        let trim = row.trim.trim();
        if !trim.is_empty() && trim.chars().count() > 200 {
            add_issue(
                &mut issues,
                row.row_number,
                "trim",
                "edition must be 1 to 200 characters",
            );
        }
        let base_selling_price = match row.base_selling_price.trim() {
            "" => None,
            raw => positive_price(raw, row.row_number, "base_selling_price", &mut issues),
        };
        let product_key = format!(
            "{}\u{0}{}",
            product_name.to_lowercase(),
            brand.to_lowercase()
        );
        let existing = products.get(&product_key);
        let existing_product_id = match existing {
            Some(matches) if matches.len() > 1 => {
                add_issue(
                    &mut issues,
                    row.row_number,
                    "product_name",
                    "More than one product has this name and brand.",
                );
                None
            }
            Some(matches) => {
                let (id, existing_category, existing_attributes) = &matches[0];
                if !category.is_empty()
                    && existing_category.as_deref().map(str::to_lowercase)
                        != Some(category.to_lowercase())
                {
                    add_issue(
                        &mut issues,
                        row.row_number,
                        "category",
                        "category does not match the existing product",
                    );
                }
                if !attributes.is_empty() && existing_attributes != &attributes {
                    add_issue(
                        &mut issues,
                        row.row_number,
                        "attributes",
                        "attributes do not match the existing product",
                    );
                }
                Some(id.clone())
            }
            None => None,
        };
        if existing_product_id.is_none() {
            if let Some((group_category, group_attributes)) = group_metadata.get(&product_key) {
                if group_category != &category || group_attributes != &attributes {
                    add_issue(
                        &mut issues,
                        row.row_number,
                        "product_name",
                        "repeated product rows must use the same category and attributes",
                    );
                }
            } else {
                group_metadata.insert(product_key.clone(), (category.clone(), attributes.clone()));
            }
        }
        if !trim.is_empty()
            && let Some(product_id) = existing_product_id.as_ref()
            && existing_trims.get(&(product_id.clone(), trim.to_lowercase())) == Some(&false)
        {
            add_issue(
                &mut issues,
                row.row_number,
                "trim",
                "edition is not active for this product",
            );
        }
        let variations = match normalize_variations(&row.variations) {
            Ok(entries) => entries,
            Err(message) => {
                add_issue(&mut issues, row.row_number, "variations", message);
                Vec::new()
            }
        };
        if !variations.is_empty() {
            let names: Vec<String> = variations.iter().map(|entry| entry.name.clone()).collect();
            let values: Vec<String> = variations.iter().map(|entry| entry.value.clone()).collect();
            let saved_names = existing_product_id
                .as_ref()
                .and_then(|id| saved_variation_names.get(id));
            let group_names = group_variations
                .entry(product_key.clone())
                .or_insert_with(|| saved_names.unwrap_or(&names).clone());
            if !same_names(group_names, &names) {
                add_issue(
                    &mut issues,
                    row.row_number,
                    "variations",
                    format!("This product's items differ by {}.", group_names.join(", ")),
                );
            }
            let key = variation_key(trim, &condition_default, &values);
            if !seen_variations.insert((product_key.clone(), key.clone()))
                || existing_product_id
                    .as_ref()
                    .is_some_and(|id| saved_variations.contains(&(id.clone(), key)))
            {
                add_issue(
                    &mut issues,
                    row.row_number,
                    "variations",
                    format!("This product already has {}.", values.join(" · ")),
                );
            }
        }
        preview_rows.push(CatalogImportPreviewRow {
            row_number: row.row_number,
            product_action: if existing_product_id.is_some() {
                "use_existing"
            } else {
                "create"
            }
            .to_owned(),
            variant_action: "create".to_owned(),
        });
        normalized.push(NormalizedRow {
            product_name,
            brand,
            category_id,
            trim: if trim.is_empty() {
                None
            } else {
                Some(trim.to_owned())
            },
            sku,
            barcode,
            variant_name,
            tracking_mode,
            condition_default,
            required_identifier_kind,
            base_unit_id,
            stock_precision_class,
            base_selling_price,
            pack,
            attributes,
            variations,
            product_key,
            existing_product_id,
        });
    }

    let existing_services: HashSet<String> = sqlx::query_scalar("SELECT lower(name) FROM services")
        .fetch_all(&mut *connection)
        .await?
        .into_iter()
        .collect();
    let mut seen_services = HashSet::new();
    let mut normalized_services = Vec::new();
    for service in services {
        let name = service.name.trim().to_owned();
        if name.is_empty() || name.chars().count() > 200 {
            add_issue(
                &mut issues,
                service.row_number,
                "name",
                "service name must be 1 to 200 characters",
            );
        }
        if !seen_services.insert(name.to_lowercase()) {
            add_issue(
                &mut issues,
                service.row_number,
                "name",
                "This service appears more than once in the file.",
            );
        } else if existing_services.contains(&name.to_lowercase()) {
            add_issue(
                &mut issues,
                service.row_number,
                "name",
                "This service already exists.",
            );
        }
        let service_price = match service.base_selling_price.trim() {
            "" => None,
            raw => positive_price(raw, service.row_number, "base_selling_price", &mut issues),
        };
        normalized_services.push(NormalizedService {
            name,
            notes: service.notes.trim().to_owned(),
            base_selling_price: service_price,
        });
    }

    issues.sort_by_key(|issue| issue.row_number);
    let new_products = normalized
        .iter()
        .filter(|row| row.existing_product_id.is_none())
        .map(|row| row.product_key.as_str())
        .collect::<HashSet<_>>()
        .len();
    Ok(Validation {
        preview: CatalogImportPreview {
            preview_token: token,
            row_count: rows.len(),
            product_create_count: new_products,
            variant_create_count: normalized.len(),
            service_create_count: normalized_services.len(),
            error_count: issues.len(),
            rows: preview_rows,
            issues,
        },
        normalized,
        normalized_services,
    })
}

pub async fn preview_import(
    pool: &PgPool,
    request: CatalogImportPreviewRequest,
) -> Result<CatalogImportPreview, AppError> {
    let mut connection = pool.acquire().await?;
    let validated =
        validate_import(&mut connection, &request.rows, &request.services, false).await?;
    Ok(validated.preview)
}

pub async fn commit_import(
    pool: &PgPool,
    actor_id: &str,
    request: CatalogImportCommitRequest,
) -> Result<CatalogImportCommitResult, AppError> {
    let key = request.idempotency_key.trim();
    require_idempotency_key(key)?;
    let payload_hash = import_token(&request.rows, &request.services);
    if payload_hash != request.preview_token {
        return Err(AppError::conflict(
            "The rows changed since the preview. Preview the file again.",
        ));
    }

    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))")
        .bind(actor_id)
        .bind(key)
        .execute(&mut *tx)
        .await?;
    if let Some(row) = sqlx::query(
        "SELECT payload_hash, result FROM catalog_import_commits
         WHERE actor_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?
    {
        let previous_hash: String = row.get("payload_hash");
        if previous_hash != payload_hash {
            // Pre-trim payloads hashed variant rows only; honor them as replays.
            let legacy_hash = hash_payload(&json!(&request.rows));
            if previous_hash != legacy_hash {
                return Err(AppError::idempotency_mismatch());
            }
        }
        let mut result: CatalogImportCommitResult =
            serde_json::from_value(row.get("result")).map_err(|_| AppError::internal())?;
        result.replayed = true;
        tx.commit().await?;
        return Ok(result);
    }

    // The product limit's lock comes before the table lock, as in create.
    crate::domain::plan_limits::lock_limit_tx(&mut tx, crate::domain::plan_limits::Limit::Products)
        .await?;
    sqlx::query(
        "LOCK TABLE products, variants, product_trims, services, brands, catalog_categories, catalog_base_units IN SHARE ROW EXCLUSIVE MODE",
    )
        .execute(&mut *tx)
        .await?;
    let validation = validate_import(&mut tx, &request.rows, &request.services, true).await?;
    if validation.preview.error_count > 0 {
        return Err(AppError::conflict(
            "This import is out of date. Preview the file again.",
        ));
    }

    let mut seen_products = HashSet::new();
    let new_products = validation
        .normalized
        .iter()
        .filter(|row| seen_products.insert(&row.product_key) && row.existing_product_id.is_none())
        .count();
    crate::domain::plan_limits::ensure_room_here_tx(
        &mut tx,
        crate::domain::plan_limits::Limit::Products,
        i64::try_from(new_products).map_err(|_| AppError::internal())?,
    )
    .await?;

    let mut imported_brands = HashSet::new();
    for row in &validation.normalized {
        if !row.brand.is_empty() && imported_brands.insert(row.brand.to_lowercase()) {
            sqlx::query(
                "INSERT INTO brands (id, name, created_by_user_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
            )
            .bind(new_id())
            .bind(&row.brand)
            .bind(actor_id)
            .execute(&mut *tx)
            .await?;
        }
    }
    let mut product_ids: HashMap<String, String> = HashMap::new();
    let mut products_created = 0;
    for row in &validation.normalized {
        if let Some(existing_id) = row.existing_product_id.as_ref() {
            sqlx::query(
                "UPDATE products SET brand_id = (SELECT id FROM brands WHERE lower(name) = lower($2) AND is_active), updated_at = now() WHERE id = $1 AND brand_id IS NULL",
            )
            .bind(existing_id)
            .bind(&row.brand)
            .execute(&mut *tx)
            .await?;
            product_ids.insert(row.product_key.clone(), existing_id.clone());
            continue;
        }
        if product_ids.contains_key(&row.product_key) {
            continue;
        }
        let product_id = new_id();
        sqlx::query(
            "INSERT INTO products (id, name, brand, brand_id, category_id, attributes, created_by_user_id)
             VALUES ($1,$2,$3,(SELECT id FROM brands WHERE lower(name) = lower($3) AND is_active),$4,$5,$6)",
        )
        .bind(&product_id)
        .bind(&row.product_name)
        .bind(&row.brand)
        .bind(row.category_id.as_deref())
        .bind(json!(row.attributes))
        .bind(actor_id)
        .execute(&mut *tx)
        .await?;
        product_ids.insert(row.product_key.clone(), product_id);
        products_created += 1;
    }
    // A product takes its variation names from the first item that has them.
    let mut named_products = HashSet::new();
    for row in &validation.normalized {
        if row.variations.is_empty() || !named_products.insert(&row.product_key) {
            continue;
        }
        let names: Vec<&str> = row
            .variations
            .iter()
            .map(|entry| entry.name.as_str())
            .collect();
        sqlx::query(
            "UPDATE products SET variation_names = $2, updated_at = now()
             WHERE id = $1 AND cardinality(variation_names) = 0",
        )
        .bind(
            product_ids
                .get(&row.product_key)
                .ok_or_else(AppError::internal)?,
        )
        .bind(&names)
        .execute(&mut *tx)
        .await?;
    }
    let mut trim_ids: HashMap<(String, String), Option<String>> = HashMap::new();
    let mut trims_created = 0;
    for row in &validation.normalized {
        let Some(trim_name) = row.trim.as_ref() else {
            continue;
        };
        let product_id = product_ids
            .get(&row.product_key)
            .ok_or_else(AppError::internal)?;
        let key = (product_id.clone(), trim_name.to_lowercase());
        if trim_ids.contains_key(&key) {
            continue;
        }
        let existing: Option<(String, bool)> = sqlx::query_as(
            "SELECT id, is_active FROM product_trims WHERE product_id = $1 AND lower(name) = lower($2)",
        )
        .bind(product_id)
        .bind(trim_name)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some((id, active)) = existing {
            if !active {
                return Err(AppError::conflict(
                    "This edition is not active for the product.",
                ));
            }
            trim_ids.insert(key, Some(id));
            continue;
        }
        let trim_id = new_id();
        sqlx::query(
            "INSERT INTO product_trims (id, product_id, name, position)
             VALUES ($1,$2,$3,(SELECT COALESCE(max(position),-1)+1 FROM product_trims WHERE product_id = $2))",
        )
        .bind(&trim_id)
        .bind(product_id)
        .bind(trim_name)
        .execute(&mut *tx)
        .await?;
        trim_ids.insert(key, Some(trim_id));
        trims_created += 1;
    }
    for row in &validation.normalized {
        let product_id = product_ids
            .get(&row.product_key)
            .ok_or_else(AppError::internal)?;
        let trim_id: Option<String> = match row.trim.as_ref() {
            Some(trim_name) => trim_ids
                .get(&(product_id.clone(), trim_name.to_lowercase()))
                .and_then(|id| id.clone()),
            None => None,
        };
        let variant_id = new_id();
        sqlx::query(
            // Each row gets its own time (not the transaction's), so a
            // product's sizes list in the order the file gives them.
            "INSERT INTO variants (id, product_id, trim_id, sku, barcode, name, tracking_mode,
             condition_default, required_identifier_kind, base_unit_id, stock_precision_class,
             base_selling_price, unit_configuration_version, variation_1, variation_2, variation_3,
             created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,clock_timestamp())",
        )
        .bind(&variant_id)
        .bind(product_id)
        .bind(trim_id)
        .bind(&row.sku)
        .bind(row.barcode.as_deref())
        .bind(&row.variant_name)
        .bind(&row.tracking_mode)
        .bind(&row.condition_default)
        .bind(row.required_identifier_kind.as_deref())
        .bind(row.base_unit_id.as_deref())
        .bind(row.stock_precision_class.as_deref())
        .bind(row.base_selling_price)
        .bind(if row.stock_precision_class.is_some() {
            1
        } else {
            0
        })
        .bind(row.variation(0))
        .bind(row.variation(1))
        .bind(row.variation(2))
        .execute(&mut *tx)
        .await?;
        if let Some(pack) = &row.pack {
            sqlx::query(
                "INSERT INTO catalog_pack_versions (
                    id, pack_key, version, variant_id, name, symbol,
                    stock_numerator, stock_denominator, created_by_user_id
                 ) VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8)",
            )
            .bind(new_id())
            .bind(new_id())
            .bind(&variant_id)
            .bind(&pack.name)
            .bind(&pack.symbol)
            .bind(pack.stock_numerator)
            .bind(pack.stock_denominator)
            .bind(actor_id)
            .execute(&mut *tx)
            .await?;
        }
    }
    let mut services_created = 0;
    for service in &validation.normalized_services {
        let service_id = new_id();
        sqlx::query(
            "INSERT INTO services (id, name, notes, base_selling_price, created_by_user_id)
             VALUES ($1,$2,$3,$4,$5)",
        )
        .bind(&service_id)
        .bind(&service.name)
        .bind(&service.notes)
        .bind(service.base_selling_price)
        .bind(actor_id)
        .execute(&mut *tx)
        .await?;
        services_created += 1;
    }
    let result = CatalogImportCommitResult {
        imported_rows: validation.normalized.len(),
        products_created,
        variants_created: validation.normalized.len(),
        trims_created,
        services_created,
        replayed: false,
    };
    sqlx::query(
        "INSERT INTO catalog_import_commits
         (actor_user_id, idempotency_key, payload_hash, result) VALUES ($1,$2,$3,$4)",
    )
    .bind(actor_id)
    .bind(key)
    .bind(&payload_hash)
    .bind(json!(result))
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,'catalog_import_committed','catalog_import',$3,$4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(key)
    .bind(json!(result))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn import_pack_text_counts_characters_not_utf8_bytes() {
        assert!(pack_text_fits("حزمة", "وووووووووووووووووووو"));
        assert!(!pack_text_fits("حزمة", "ووووووووووووووووووووو"));
    }

    #[test]
    fn import_token_changes_with_payload() {
        let row = CatalogImportRow {
            row_number: 2,
            product_name: "Phone".to_owned(),
            brand: "Acme".to_owned(),
            category: String::new(),
            sku: "PHONE-1".to_owned(),
            barcode: "00123".to_owned(),
            variant_name: "Black".to_owned(),
            tracking_mode: "serialized".to_owned(),
            condition_default: "new".to_owned(),
            required_identifier_kind: "imei".to_owned(),
            base_unit_symbol: String::new(),
            stock_precision_class: String::new(),
            pack_name: String::new(),
            pack_symbol: String::new(),
            stock_numerator: String::new(),
            stock_denominator: String::new(),
            trim: String::new(),
            base_selling_price: String::new(),
            attributes: Vec::new(),
            variations: Vec::new(),
        };
        // A file without variations keeps the hash it had before 0131.
        assert!(!json!(row).to_string().contains("variations"));
        let first = import_token(std::slice::from_ref(&row), &[]);
        let mut changed = row;
        changed.sku = "PHONE-2".to_owned();
        assert_ne!(first, import_token(&[changed], &[]));
    }
}

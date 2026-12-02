//! The shop's label printers (migrations 0099 and 0104): each printer's
//! brand, model and print width with the label rolls loaded in it, shared by
//! every computer and staff member. Adding one takes a request key, so a
//! retry returns the printer already added. Descriptive only; nothing financial or
//! stock-related reads them, and printing stays in the browser.
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

/// At most this many printers per shop.
pub const LABEL_PRINTERS_MAX: i64 = 20;
/// At most this many rolls per printer (matches `label_printer_rolls_position_valid`).
pub const LABEL_ROLLS_MAX: usize = 20;

const BRAND_MAX_CHARS: usize = 60;
const MODEL_MAX_CHARS: usize = 80;
/// The widest row of labels a page can hold, as the label print dialog allows.
const ROW_MAX_MM: f64 = 120.0;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LabelRoll {
    pub width_mm: f64,
    pub height_mm: f64,
    pub gap_mm: f64,
    pub across: i16,
}

#[derive(Debug, Clone, Serialize)]
pub struct LabelPrinter {
    pub id: String,
    pub brand: String,
    pub model: Option<String>,
    pub print_width_mm: Option<f64>,
    pub rolls: Vec<LabelRoll>,
    pub version: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LabelPrinterWrite {
    pub brand: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub print_width_mm: Option<f64>,
    pub rolls: Vec<LabelRoll>,
    /// One key per new printer, reused on retry: the same key with the same
    /// request returns the printer already added.
    #[serde(default)]
    pub idempotency_key: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LabelPrinterReplace {
    pub expected_version: i32,
    pub brand: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub print_width_mm: Option<f64>,
    pub rolls: Vec<LabelRoll>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LabelPrinterRemove {
    pub expected_version: i32,
}

/// A checked write: trimmed names and two-decimal millimetres.
struct CheckedPrinter {
    brand: String,
    model: Option<String>,
    print_width_mm: Option<Decimal>,
    rolls: Vec<(Decimal, Decimal, Decimal, i16)>,
}

/// Millimetres with at most two decimals inside `min..=max`.
fn millimetres(value: f64, label: &str, min: f64, max: f64) -> Result<Decimal, AppError> {
    let hundredths = (value * 100.0).round();
    if !value.is_finite() || (value * 100.0 - hundredths).abs() > 1e-6 {
        return Err(AppError::validation(format!(
            "{label} must be a number with at most 2 decimals."
        )));
    }
    if value < min || value > max {
        return Err(AppError::validation(format!(
            "{label} must be from {min} to {max} mm."
        )));
    }
    Decimal::from_f64(hundredths / 100.0)
        .map(|decimal| decimal.round_dp(2))
        .ok_or_else(|| AppError::validation(format!("{label} is not a valid number.")))
}

fn check_write(
    brand: &str,
    model: Option<&str>,
    print_width_mm: Option<f64>,
    rolls: &[LabelRoll],
) -> Result<CheckedPrinter, AppError> {
    let brand = brand.trim();
    if brand.is_empty() {
        return Err(AppError::validation("Enter the printer brand."));
    }
    if brand.chars().count() > BRAND_MAX_CHARS {
        return Err(AppError::validation(format!(
            "Use at most {BRAND_MAX_CHARS} characters for the brand."
        )));
    }
    let model = model.map(str::trim).filter(|value| !value.is_empty());
    if model.is_some_and(|value| value.chars().count() > MODEL_MAX_CHARS) {
        return Err(AppError::validation(format!(
            "Use at most {MODEL_MAX_CHARS} characters for the model."
        )));
    }
    let print_width = print_width_mm
        .map(|value| millimetres(value, "Print width", 20.0, ROW_MAX_MM))
        .transpose()?;
    if rolls.is_empty() {
        return Err(AppError::validation("Add at least one roll size."));
    }
    if rolls.len() > LABEL_ROLLS_MAX {
        return Err(AppError::validation(format!(
            "A printer can list at most {LABEL_ROLLS_MAX} roll sizes."
        )));
    }
    let mut checked = Vec::with_capacity(rolls.len());
    for roll in rolls {
        let width = millimetres(roll.width_mm, "Label width", 15.0, 120.0)?;
        let height = millimetres(roll.height_mm, "Label height", 10.0, 150.0)?;
        let gap = millimetres(roll.gap_mm, "Label gap", 0.0, 20.0)?;
        if !(1..=4).contains(&roll.across) {
            return Err(AppError::validation("Labels across must be from 1 to 4."));
        }
        let across = Decimal::from(roll.across);
        let row = width * across + gap * (across - Decimal::ONE);
        if row > Decimal::from(120) {
            return Err(AppError::validation(
                "A row of labels can be at most 120 mm wide.",
            ));
        }
        if print_width.is_some_and(|limit| row > limit) {
            return Err(AppError::validation(
                "A roll is wider than the printer's print width.",
            ));
        }
        let entry = (width, height, gap, roll.across);
        if checked.contains(&entry) {
            return Err(AppError::validation("The same roll size is listed twice."));
        }
        checked.push(entry);
    }
    Ok(CheckedPrinter {
        brand: brand.to_owned(),
        model: model.map(str::to_owned),
        print_width_mm: print_width,
        rolls: checked,
    })
}

pub async fn list_label_printers(pool: &PgPool) -> Result<Vec<LabelPrinter>, AppError> {
    let mut conn = pool.acquire().await?;
    let printers = sqlx::query(
        "SELECT id, brand, model, print_width_mm::float8 AS print_width_mm, version,
                created_at, updated_at
         FROM label_printers
         ORDER BY created_at, id",
    )
    .fetch_all(&mut *conn)
    .await?;
    let rolls = sqlx::query(
        "SELECT printer_id, width_mm::float8 AS width_mm, height_mm::float8 AS height_mm,
                gap_mm::float8 AS gap_mm, across
         FROM label_printer_rolls
         ORDER BY printer_id, position",
    )
    .fetch_all(&mut *conn)
    .await?;
    printers
        .into_iter()
        .map(|row| {
            let id: String = row.try_get("id")?;
            let printer_rolls = rolls
                .iter()
                .filter(|roll| roll.get::<String, _>("printer_id") == id)
                .map(map_roll)
                .collect::<Result<Vec<_>, _>>()?;
            map_printer(row, printer_rolls)
        })
        .collect()
}

pub async fn create_label_printer(
    pool: &PgPool,
    actor_id: &str,
    write: LabelPrinterWrite,
) -> Result<LabelPrinter, AppError> {
    super::ledger::require_idempotency_key(&write.idempotency_key)?;
    let key = write.idempotency_key.trim();
    let checked = check_write(
        &write.brand,
        write.model.as_deref(),
        write.print_width_mm,
        &write.rolls,
    )?;
    let hash = create_hash(&checked);
    let id = new_id();
    let mut tx = pool.begin().await?;
    // The printers lock also serializes two tries with the same key.
    lock_printers(&mut tx).await?;
    let saved: Option<(String, String)> = sqlx::query_as(
        "SELECT id, request_hash FROM label_printers
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((saved_id, saved_hash)) = saved {
        if saved_hash != hash {
            return Err(AppError::idempotency_mismatch());
        }
        let printer = load_printer(&mut tx, &saved_id).await?;
        tx.commit().await?;
        return Ok(printer);
    }
    // The key may belong to a printer added and then removed: its row is
    // gone but its create audit keeps the key, so a late retry does not add
    // the printer again.
    let removed_hash: Option<String> = sqlx::query_scalar(
        "SELECT payload ->> 'request_hash' FROM audit_events
         WHERE entity_type = 'label_printer' AND action = 'label_printer.create'
           AND actor_user_id = $1 AND payload ->> 'idempotency_key' = $2
         LIMIT 1",
    )
    .bind(actor_id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?
    .flatten();
    if let Some(removed_hash) = removed_hash {
        if removed_hash != hash {
            return Err(AppError::idempotency_mismatch());
        }
        return Err(AppError::conflict(
            "This printer was added and has since been removed. Add it again as a new printer.",
        ));
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM label_printers")
        .fetch_one(&mut *tx)
        .await?;
    if count >= LABEL_PRINTERS_MAX {
        return Err(AppError::validation(format!(
            "A shop can list at most {LABEL_PRINTERS_MAX} label printers."
        )));
    }
    sqlx::query(
        "INSERT INTO label_printers (
            id, brand, model, print_width_mm, created_by_user_id, updated_by_user_id,
            idempotency_key, request_hash
         ) VALUES ($1, $2, $3, $4, $5, $5, $6, $7)",
    )
    .bind(&id)
    .bind(&checked.brand)
    .bind(&checked.model)
    .bind(checked.print_width_mm)
    .bind(actor_id)
    .bind(key)
    .bind(&hash)
    .execute(&mut *tx)
    .await?;
    insert_rolls(&mut tx, &id, &checked.rolls).await?;
    let printer = load_printer(&mut tx, &id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "label_printer.create",
        &id,
        serde_json::json!({ "after": printer, "idempotency_key": key, "request_hash": hash }),
    )
    .await?;
    tx.commit().await?;
    Ok(printer)
}

pub async fn replace_label_printer(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: LabelPrinterReplace,
) -> Result<LabelPrinter, AppError> {
    let checked = check_write(
        &write.brand,
        write.model.as_deref(),
        write.print_width_mm,
        &write.rolls,
    )?;
    let mut tx = pool.begin().await?;
    lock_printers(&mut tx).await?;
    let before = load_printer(&mut tx, id).await?;
    if before.version != write.expected_version {
        return Err(changed_elsewhere());
    }
    sqlx::query(
        "UPDATE label_printers
         SET brand = $2, model = $3, print_width_mm = $4, version = version + 1,
             updated_at = now(), updated_by_user_id = $5
         WHERE id = $1",
    )
    .bind(id)
    .bind(&checked.brand)
    .bind(&checked.model)
    .bind(checked.print_width_mm)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM label_printer_rolls WHERE printer_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    insert_rolls(&mut tx, id, &checked.rolls).await?;
    let after = load_printer(&mut tx, id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "label_printer.update",
        id,
        serde_json::json!({ "before": before, "after": after }),
    )
    .await?;
    tx.commit().await?;
    Ok(after)
}

pub async fn remove_label_printer(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: LabelPrinterRemove,
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    lock_printers(&mut tx).await?;
    let before = load_printer(&mut tx, id).await?;
    if before.version != write.expected_version {
        return Err(changed_elsewhere());
    }
    sqlx::query("DELETE FROM label_printers WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    write_audit(
        &mut tx,
        actor_id,
        "label_printer.remove",
        id,
        serde_json::json!({ "before": before }),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

fn changed_elsewhere() -> AppError {
    AppError::conflict("This printer was changed on another screen. Reload to see the latest.")
}

/// The new printer's facts for idempotency, compared on a retry with the
/// same key.
fn create_hash(checked: &CheckedPrinter) -> String {
    let rolls: Vec<[String; 4]> = checked
        .rolls
        .iter()
        .map(|(width, height, gap, across)| {
            [
                width.normalize().to_string(),
                height.normalize().to_string(),
                gap.normalize().to_string(),
                across.to_string(),
            ]
        })
        .collect();
    super::ledger::hash_payload(&serde_json::json!({
        "route": "label_printer_create",
        "brand": checked.brand,
        "model": checked.model,
        "print_width_mm": checked.print_width_mm.map(|width| width.normalize().to_string()),
        "rolls": rolls,
    }))
}

async fn lock_printers(tx: &mut Transaction<'_, Postgres>) -> Result<(), AppError> {
    sqlx::query(
        "SELECT pg_advisory_xact_lock(hashtext(current_schema()), hashtext('label_printers'))",
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn insert_rolls(
    tx: &mut Transaction<'_, Postgres>,
    printer_id: &str,
    rolls: &[(Decimal, Decimal, Decimal, i16)],
) -> Result<(), AppError> {
    for (position, (width, height, gap, across)) in rolls.iter().enumerate() {
        sqlx::query(
            "INSERT INTO label_printer_rolls (
                printer_id, width_mm, height_mm, gap_mm, across, position
             ) VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(printer_id)
        .bind(width)
        .bind(height)
        .bind(gap)
        .bind(across)
        .bind(i16::try_from(position).map_err(|_| AppError::internal())?)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

async fn load_printer(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<LabelPrinter, AppError> {
    let row = sqlx::query(
        "SELECT id, brand, model, print_width_mm::float8 AS print_width_mm, version,
                created_at, updated_at
         FROM label_printers
         WHERE id = $1
         FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Label printer not found."))?;
    let rolls = sqlx::query(
        "SELECT width_mm::float8 AS width_mm, height_mm::float8 AS height_mm,
                gap_mm::float8 AS gap_mm, across
         FROM label_printer_rolls
         WHERE printer_id = $1
         ORDER BY position",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?
    .iter()
    .map(map_roll)
    .collect::<Result<Vec<_>, _>>()?;
    map_printer(row, rolls)
}

fn map_roll(row: &sqlx::postgres::PgRow) -> Result<LabelRoll, AppError> {
    Ok(LabelRoll {
        width_mm: row.try_get("width_mm")?,
        height_mm: row.try_get("height_mm")?,
        gap_mm: row.try_get("gap_mm")?,
        across: row.try_get("across")?,
    })
}

fn map_printer(
    row: sqlx::postgres::PgRow,
    rolls: Vec<LabelRoll>,
) -> Result<LabelPrinter, AppError> {
    Ok(LabelPrinter {
        id: row.try_get("id")?,
        brand: row.try_get("brand")?,
        model: row.try_get("model")?,
        print_width_mm: row.try_get("print_width_mm")?,
        rolls,
        version: row.try_get("version")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

async fn write_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    entity_id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, 'label_printer', $4, $5)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(entity_id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{LabelRoll, check_write};

    fn roll(width_mm: f64, height_mm: f64, gap_mm: f64, across: i16) -> LabelRoll {
        LabelRoll {
            width_mm,
            height_mm,
            gap_mm,
            across,
        }
    }

    #[test]
    fn accepts_a_four_inch_printer_with_single_and_multi_rolls() {
        let checked = check_write(
            "  Xprinter ",
            Some(" XP-420B "),
            Some(108.0),
            &[roll(100.0, 50.0, 3.0, 1), roll(32.0, 25.0, 2.0, 3)],
        )
        .unwrap();
        assert_eq!(checked.brand, "Xprinter");
        assert_eq!(checked.model.as_deref(), Some("XP-420B"));
        assert_eq!(checked.rolls.len(), 2);
    }

    #[test]
    fn blank_model_is_none() {
        let checked = check_write("Zebra", Some("   "), None, &[roll(60.0, 40.0, 3.0, 1)]).unwrap();
        assert_eq!(checked.model, None);
    }

    #[test]
    fn refuses_bad_printers_and_rolls() {
        let one = [roll(60.0, 40.0, 3.0, 1)];
        assert!(check_write(" ", None, None, &one).is_err());
        assert!(check_write(&"x".repeat(61), None, None, &one).is_err());
        assert!(check_write("Xprinter", None, None, &[]).is_err());
        assert!(check_write("Xprinter", None, Some(19.0), &one).is_err());
        // Two decimals at most.
        assert!(check_write("Xprinter", None, None, &[roll(60.125, 40.0, 3.0, 1)]).is_err());
        // Below and above the label limits.
        assert!(check_write("Xprinter", None, None, &[roll(14.0, 20.0, 2.0, 1)]).is_err());
        assert!(check_write("Xprinter", None, None, &[roll(50.0, 9.5, 2.0, 1)]).is_err());
        assert!(check_write("Xprinter", None, None, &[roll(100.0, 151.0, 3.0, 1)]).is_err());
        // Across 1..=4.
        assert!(check_write("Xprinter", None, None, &[roll(25.0, 20.0, 2.0, 5)]).is_err());
        // A row wider than 120 mm.
        assert!(check_write("Xprinter", None, None, &[roll(60.0, 40.0, 3.0, 2)]).is_err());
        // A row wider than the printer's print width.
        assert!(check_write("Xprinter", None, Some(54.0), &[roll(60.0, 40.0, 3.0, 1)]).is_err());
        // The same roll twice.
        assert!(check_write("Xprinter", None, None, &[one[0], one[0]]).is_err());
        let many: Vec<_> = (0..21)
            .map(|i| roll(25.0 + f64::from(i), 20.0, 2.0, 1))
            .collect();
        assert!(check_write("Xprinter", None, None, &many).is_err());
    }
}

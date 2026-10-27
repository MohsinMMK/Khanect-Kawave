use std::collections::HashMap;

use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::round_money;

use super::ledger::{
    account_by_purpose, chart_account, credit, debit, load_purpose_chart, parse_money_field,
    parse_qty_field,
};
use super::posting::BalancedLine;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SettlementInput {
    pub method: String,
    pub amount: String,
    pub terminal_reference: Option<String>,
    pub cash_session_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct IdentifierInput {
    pub identifier_type: String,
    pub value: String,
    pub manufacturer_scope: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct DeviceIntake {
    pub variant_id: String,
    pub condition: String,
    pub unit_cost: String,
    pub identifiers: Vec<IdentifierInput>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AccessoryIntake {
    pub variant_id: String,
    pub quantity: String,
    pub unit_cost: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pack_version_id: Option<String>,
    /// Opt-in lot/expiry facts (L1=A). Required only when the variant has
    /// lot tracking enabled; otherwise ignored.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supplier_lot_code: Option<String>,
    /// Calendar date `YYYY-MM-DD`. Required only for expiry-tracked variants.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expiry_date: Option<chrono::NaiveDate>,
    /// Explicit supplier for non-purchase intake (opening, surplus).
    /// Purchase intake defaults to the document party.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supplier_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AllocationInput {
    pub document_id: String,
    pub amount: String,
}

#[derive(Debug, Clone)]
pub struct ParsedSettlement {
    pub method: String,
    pub amount: Decimal,
    pub terminal_reference: Option<String>,
    pub cash_session_id: Option<String>,
}

pub fn parse_condition(value: &str) -> Result<&str, AppError> {
    match value {
        "new" | "used" | "refurbished" => Ok(value),
        _ => Err(AppError::validation("Choose new, used or refurbished.")),
    }
}

pub fn parse_identifiers(
    required_kind: &str,
    identifiers: &[IdentifierInput],
) -> Result<Vec<IdentifierInput>, AppError> {
    if identifiers.is_empty() {
        return Err(AppError::validation(
            "Enter an IMEI or serial number for each device.",
        ));
    }
    let mut parsed: Vec<IdentifierInput> = Vec::new();
    let mut has_required = false;
    for item in identifiers {
        let value = item.value.trim();
        if value.is_empty() || value.len() > 64 {
            return Err(AppError::validation("Enter the IMEI or serial number."));
        }
        match item.identifier_type.as_str() {
            "imei" => {
                if !value.chars().all(|ch| ch.is_ascii_digit())
                    || value.len() < 8
                    || value.len() > 16
                {
                    return Err(AppError::validation("An IMEI must be 8 to 16 digits."));
                }
                if item
                    .manufacturer_scope
                    .as_ref()
                    .is_some_and(|s| !s.is_empty())
                {
                    return Err(AppError::validation(
                        "An IMEI does not need a manufacturer. Remove it.",
                    ));
                }
                // A dual-SIM phone has two different IMEIs; the same one twice
                // is a scan or typing slip.
                if parsed
                    .iter()
                    .any(|other| other.identifier_type == "imei" && other.value == value)
                {
                    return Err(AppError::validation(
                        "IMEI 1 and IMEI 2 are the same. Enter the second IMEI.",
                    ));
                }
                if required_kind == "imei" {
                    has_required = true;
                }
                parsed.push(IdentifierInput {
                    identifier_type: "imei".into(),
                    value: value.to_string(),
                    manufacturer_scope: None,
                });
            }
            "serial" => {
                let scope = item
                    .manufacturer_scope
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .ok_or_else(|| {
                        AppError::validation(
                            "A serial number needs the make or brand it belongs to.",
                        )
                    })?;
                if required_kind == "serial" {
                    has_required = true;
                }
                parsed.push(IdentifierInput {
                    identifier_type: "serial".into(),
                    value: value.to_string(),
                    manufacturer_scope: Some(scope.to_string()),
                });
            }
            _ => {
                return Err(AppError::validation("Choose IMEI or serial number."));
            }
        }
    }
    if !has_required {
        let needed = if required_kind == "imei" {
            "an IMEI"
        } else {
            "a serial number"
        };
        return Err(AppError::validation(format!("This device needs {needed}.")));
    }
    Ok(parsed)
}

pub fn parse_settlements(input: &[SettlementInput]) -> Result<Vec<ParsedSettlement>, AppError> {
    if input.is_empty() {
        return Err(AppError::validation("Add at least one payment."));
    }
    let mut parsed = Vec::new();
    let mut total = Decimal::ZERO;
    for item in input {
        let amount = parse_money_field(&item.amount, "settlement amount")?;
        if amount <= Decimal::ZERO {
            return Err(AppError::validation("Each payment must be above zero."));
        }
        match item.method.as_str() {
            "cash" | "bank_transfer" | "on_account" | "card_terminal" => {}
            _ => {
                return Err(AppError::validation(
                    "Choose cash, card, bank transfer or on account for each payment.",
                ));
            }
        }
        if item.method == "card_terminal" {
            let reference = item
                .terminal_reference
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| {
                    AppError::validation(
                        "Enter the card terminal reference. Do not enter the card number.",
                    )
                })?;
            if reference.len() > 80 {
                return Err(AppError::validation(
                    "The card terminal reference is too long.",
                ));
            }
        }
        total += amount;
        parsed.push(ParsedSettlement {
            method: item.method.clone(),
            amount,
            terminal_reference: item
                .terminal_reference
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string),
            cash_session_id: item
                .cash_session_id
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string),
        });
    }
    let _ = total;
    Ok(parsed)
}

pub fn settlements_total(items: &[ParsedSettlement]) -> Decimal {
    items
        .iter()
        .fold(Decimal::ZERO, |sum, item| sum + item.amount)
}

pub async fn require_open_cash_session(
    tx: &mut Transaction<'_, Postgres>,
    session_id: &str,
) -> Result<(), AppError> {
    let status: Option<String> =
        sqlx::query_scalar("SELECT status FROM cash_sessions WHERE id = $1 FOR UPDATE")
            .bind(session_id)
            .fetch_optional(&mut **tx)
            .await?;
    match status.as_deref() {
        Some("open") => Ok(()),
        Some(_) => Err(AppError::conflict("This till is closed.")),
        None => Err(AppError::not_found("Till not found.")),
    }
}

/// The till to use for cash that arrived without one: the only open till, locked so
/// it cannot close underneath the posting. With no open till, or several, cash stays
/// unattributed as before.
async fn sole_open_cash_session(
    tx: &mut Transaction<'_, Postgres>,
) -> Result<Option<String>, AppError> {
    let open: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM cash_sessions WHERE status = 'open' ORDER BY opened_at LIMIT 2 FOR UPDATE",
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(if open.len() == 1 {
        open.into_iter().next()
    } else {
        None
    })
}

/// Interim guard: card money already settled to the bank cannot be refunded to the
/// card. Runs after the journal is posted and under the `card_clearing` lock, so the
/// card clearing balance already includes this document's lines.
async fn refuse_card_refund_after_settlement(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<(), AppError> {
    let clearing = account_by_purpose(tx, "card_clearing").await?;
    let row = sqlx::query(
        "SELECT COALESCE(SUM(jl.debit_amount - jl.credit_amount), 0) AS balance,
                COALESCE(SUM(jl.debit_amount - jl.credit_amount)
                         FILTER (WHERE j.document_id = $2), 0) AS this_document
         FROM journal_lines jl JOIN journals j ON j.id = jl.journal_id
         WHERE jl.account_id = $1",
    )
    .bind(&clearing)
    .bind(document_id)
    .fetch_one(&mut **tx)
    .await?;
    let balance: Decimal = row.try_get("balance")?;
    let this_document: Decimal = row.try_get("this_document")?;
    if this_document < Decimal::ZERO && balance < Decimal::ZERO {
        return Err(AppError::conflict(
            "This card payment was already settled to the bank. Refund it as cash or bank transfer instead.",
        ));
    }
    Ok(())
}

pub async fn record_settlements(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    actor_id: &str,
    items: &[ParsedSettlement],
) -> Result<(), AppError> {
    let has_card = items.iter().any(|item| item.method == "card_terminal");
    if has_card {
        super::business_lock::lock_business_key(tx, "card_clearing").await?;
    }
    let mut default_session: Option<Option<String>> = None;
    for item in items {
        if item.method == "on_account" {
            continue;
        }
        let mut cash_session_id = item.cash_session_id.clone();
        if let Some(session_id) = item.cash_session_id.as_deref() {
            if item.method != "cash" {
                return Err(AppError::validation(
                    "A till can only be chosen for cash payments.",
                ));
            }
            require_open_cash_session(tx, session_id).await?;
        } else if item.method == "cash" {
            if default_session.is_none() {
                default_session = Some(sole_open_cash_session(tx).await?);
            }
            cash_session_id = default_session.clone().flatten();
        }
        sqlx::query(
            "INSERT INTO recorded_settlements (
                id, document_id, method, amount, terminal_reference, cash_session_id,
                created_by_user_id
             ) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        )
        .bind(new_id())
        .bind(document_id)
        .bind(&item.method)
        .bind(item.amount)
        .bind(&item.terminal_reference)
        .bind(&cash_session_id)
        .bind(actor_id)
        .execute(&mut **tx)
        .await?;
    }
    if has_card {
        refuse_card_refund_after_settlement(tx, document_id).await?;
    }
    Ok(())
}

pub async fn settlement_gl_lines(
    tx: &mut Transaction<'_, Postgres>,
    items: &[ParsedSettlement],
    party_id: Option<&str>,
    inbound: bool,
    on_account_purpose: &str,
) -> Result<(Vec<BalancedLine>, Decimal), AppError> {
    let chart = load_purpose_chart(tx).await?;
    settlement_gl_lines_from_chart(&chart, items, party_id, inbound, on_account_purpose)
}

pub fn settlement_gl_lines_from_chart(
    chart: &HashMap<String, String>,
    items: &[ParsedSettlement],
    party_id: Option<&str>,
    inbound: bool,
    on_account_purpose: &str,
) -> Result<(Vec<BalancedLine>, Decimal), AppError> {
    let mut lines = Vec::new();
    let mut on_account = Decimal::ZERO;
    for item in items {
        let purpose = match item.method.as_str() {
            "cash" => "cash",
            "bank_transfer" => "bank",
            "card_terminal" => "card_clearing",
            "on_account" => on_account_purpose,
            _ => unreachable!(),
        };
        let account_id = chart_account(chart, purpose)?;
        if item.method == "on_account" {
            on_account += item.amount;
        }
        let party = if item.method == "on_account" {
            party_id.map(str::to_string)
        } else {
            None
        };
        if inbound {
            lines.push(debit(account_id, item.amount, party, &item.method));
        } else {
            lines.push(credit(account_id, item.amount, party, &item.method));
        }
    }
    Ok((lines, on_account))
}

pub async fn load_party_flags(
    tx: &mut Transaction<'_, Postgres>,
    party_id: &str,
) -> Result<(bool, bool, bool), AppError> {
    let row = sqlx::query("SELECT is_customer, is_supplier, is_active FROM parties WHERE id = $1")
        .bind(party_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::validation("Customer or supplier not found."))?;
    let active: bool = row.try_get("is_active")?;
    if !active {
        return Err(AppError::validation(
            "This customer or supplier is archived.",
        ));
    }
    Ok((
        row.try_get("is_customer")?,
        row.try_get("is_supplier")?,
        active,
    ))
}

pub async fn require_service(
    tx: &mut Transaction<'_, Postgres>,
    service_id: &str,
) -> Result<(), AppError> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM services WHERE id = $1 AND is_active = TRUE)",
    )
    .bind(service_id)
    .fetch_one(&mut **tx)
    .await?;
    if exists {
        Ok(())
    } else {
        Err(AppError::validation("Service not found."))
    }
}

pub fn reject_duplicate_values<'a>(
    values: impl IntoIterator<Item = &'a str>,
    field: &str,
) -> Result<(), AppError> {
    let mut seen = std::collections::HashSet::new();
    for value in values {
        if value.is_empty() {
            continue;
        }
        if !seen.insert(value) {
            return Err(AppError::validation(format!(
                "The same {field} is entered more than once.",
                field = crate::error::field_label(field)
            )));
        }
    }
    Ok(())
}

pub fn accessory_qty(value: &str) -> Result<Decimal, AppError> {
    let qty = parse_qty_field(value, "quantity")?;
    if qty <= Decimal::ZERO {
        return Err(AppError::validation("Enter a quantity above zero."));
    }
    Ok(qty)
}

pub fn money_positive(value: &str, field: &str) -> Result<Decimal, AppError> {
    let amount = parse_money_field(value, field)?;
    if amount < Decimal::ZERO {
        return Err(AppError::validation(format!(
            "The {field} cannot be below zero.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(round_money(amount))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settlements_must_be_positive() {
        let error = parse_settlements(&[SettlementInput {
            method: "cash".into(),
            amount: "0.00".into(),
            terminal_reference: None,
            cash_session_id: None,
        }])
        .unwrap_err();
        assert_eq!(error.code, "validation_failed");
    }

    #[test]
    fn rejects_duplicate_ids_in_request() {
        let error = reject_duplicate_values(["a", "b", "a"], "device_id").unwrap_err();
        assert_eq!(error.code, "validation_failed");
        assert!(error.message.contains("device"));
        assert!(!error.message.contains("device_id"));
        reject_duplicate_values(["a", "b"], "device_id").unwrap();
    }

    #[test]
    fn a_device_takes_two_different_imeis() {
        let imei = |value: &str| IdentifierInput {
            identifier_type: "imei".into(),
            value: value.into(),
            manufacturer_scope: None,
        };
        let parsed =
            parse_identifiers("imei", &[imei("490154203237518"), imei("356938035643809")]).unwrap();
        assert_eq!(parsed.len(), 2);
        let error = parse_identifiers("imei", &[imei("490154203237518"), imei(" 490154203237518")])
            .unwrap_err();
        assert_eq!(error.code, "validation_failed");
        assert!(error.message.contains("the same"));
    }

    #[test]
    fn card_requires_reference_not_pan() {
        let error = parse_settlements(&[SettlementInput {
            method: "card_terminal".into(),
            amount: "10.00".into(),
            terminal_reference: None,
            cash_session_id: None,
        }])
        .unwrap_err();
        assert!(error.message.contains("terminal reference"));
    }
}

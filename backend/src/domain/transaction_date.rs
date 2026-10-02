//! Immutable economic dates. The root admits BEFORE economic reads/locks.
//! Context lives in the schema-local locked cursor, bound to this DB transaction;
//! nested operations inherit it, and insertion triggers bind/advance on effects.
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Transaction};

use crate::error::AppError;

#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct DateInput {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_present_date"
    )]
    pub transaction_date: Option<NaiveDate>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_present_reason"
    )]
    pub backdate_reason: Option<String>,
}

fn deserialize_present_date<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<NaiveDate>, D::Error> {
    let text = String::deserialize(deserializer)?;
    let bytes = text.as_bytes();
    if bytes.len() != 10
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || bytes
            .iter()
            .enumerate()
            .any(|(i, b)| i != 4 && i != 7 && !b.is_ascii_digit())
    {
        return Err(serde::de::Error::custom(
            "transaction_date must be YYYY-MM-DD",
        ));
    }
    NaiveDate::parse_from_str(&text, "%Y-%m-%d")
        .map(Some)
        .map_err(serde::de::Error::custom)
}

fn deserialize_present_reason<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<String>, D::Error> {
    String::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, Serialize)]
pub struct DateContext {
    pub transaction_date: NaiveDate,
    pub transaction_sequence: i64,
    pub transaction_date_source: String,
    pub backdate_reason: Option<String>,
    pub actor_id: String,
}

#[derive(Debug, Serialize)]
pub struct DateReadiness {
    pub timezone: &'static str,
    pub today: NaiveDate,
    pub earliest_transaction_date: Option<NaiveDate>,
    pub can_post_historical: bool,
    pub historical_posting_enabled: bool,
    pub reason_max_length: usize,
    pub reason_length_unit: &'static str,
    pub historical_money_operations: [&'static str; 4],
}

/// Add only supplied fields: an absent date must preserve old payload hashes.
#[cfg_attr(not(test), allow(dead_code))]
pub fn dated_payload(
    mut payload: serde_json::Value,
    input: &DateInput,
) -> Result<serde_json::Value, AppError> {
    let object = payload.as_object_mut().ok_or_else(AppError::internal)?;
    if let Some(date) = input.transaction_date {
        object.insert("transaction_date".into(), serde_json::json!(date));
    }
    if let Some(reason) = &input.backdate_reason {
        object.insert("backdate_reason".into(), serde_json::json!(reason));
    }
    Ok(payload)
}

pub fn validate_date(
    input: &DateInput,
    today: NaiveDate,
    last: Option<NaiveDate>,
    role: &str,
    historical_supported: bool,
) -> Result<NaiveDate, AppError> {
    let date = input.transaction_date.unwrap_or(today);
    if date > today {
        return Err(AppError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "transaction_date_future",
            "transaction_date cannot be in the future (Asia/Qatar)",
        ));
    }
    if date < today {
        if !matches!(role, "owner" | "accountant") {
            return Err(AppError::forbidden());
        }
        if !historical_supported {
            return Err(AppError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "transaction_date_unsupported",
                "historical transaction_date is unsupported for this operation",
            ));
        }
        let reason = input.backdate_reason.as_deref().unwrap_or("");
        if reason.trim().is_empty() || reason.chars().count() > 500 {
            return Err(AppError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "transaction_date_reason_invalid",
                "backdate_reason requires non-whitespace text and at most 500 Unicode scalar values",
            ));
        }
    } else if input.backdate_reason.is_some() {
        return Err(AppError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "transaction_date_reason_invalid",
            "backdate_reason is only valid for a past transaction_date",
        ));
    }
    if last.is_some_and(|last| date < last) {
        return Err(AppError::new(
            axum::http::StatusCode::CONFLICT,
            "transaction_date_before_activity",
            "transaction_date precedes existing financial or stock activity; historical recosting is unsupported",
        ));
    }
    Ok(date)
}

pub async fn current(tx: &mut Transaction<'_, Postgres>) -> Result<Option<DateContext>, AppError> {
    let row: Option<(NaiveDate, i64, String, Option<String>, String)> = sqlx::query_as(
        "SELECT admitted_date, admitted_sequence, admitted_source, admitted_reason, admitted_actor
         FROM transaction_date_cursor WHERE singleton AND admitted_txid = txid_current()",
    )
    .fetch_optional(&mut **tx)
    .await?;
    Ok(
        row.map(|(date, sequence, source, reason, actor)| DateContext {
            transaction_date: date,
            transaction_sequence: sequence,
            transaction_date_source: source,
            backdate_reason: reason,
            actor_id: actor,
        }),
    )
}

pub async fn require(tx: &mut Transaction<'_, Postgres>) -> Result<DateContext, AppError> {
    current(tx).await?.ok_or_else(|| {
        AppError::conflict(
            "economic posting requires an admitted transaction date before financial reads",
        )
    })
}

pub async fn admit_today(
    tx: &mut Transaction<'_, Postgres>,
    actor: &str,
) -> Result<DateContext, AppError> {
    admit(tx, actor, &DateInput::default(), false).await
}

/// Replay must already be resolved. Trusted route authority precedes this;
/// local active actor FOR SHARE precedes cursor, then all business locks.
pub async fn admit(
    tx: &mut Transaction<'_, Postgres>,
    actor: &str,
    input: &DateInput,
    historical_supported: bool,
) -> Result<DateContext, AppError> {
    if let Some(context) = current(tx).await? {
        if context.actor_id != actor
            || input
                .transaction_date
                .is_some_and(|d| d != context.transaction_date)
            || input
                .backdate_reason
                .as_ref()
                .is_some_and(|r| Some(r) != context.backdate_reason.as_ref())
        {
            return Err(AppError::conflict(
                "nested posting transaction date context mismatch",
            ));
        }
        return Ok(context);
    }
    let row: Option<(String, bool)> =
        sqlx::query_as("SELECT role, is_active FROM users WHERE id=$1 FOR SHARE")
            .bind(actor)
            .fetch_optional(&mut **tx)
            .await?;
    let (role, active) = row.ok_or_else(AppError::unauthenticated)?;
    if !active {
        return Err(AppError::unauthenticated());
    }
    // Singleton is created by migration; never insert-if-absent without a lock.
    let (last, sequence): (Option<NaiveDate>, i64) = sqlx::query_as(
        "SELECT last_date, last_sequence FROM transaction_date_cursor WHERE singleton FOR UPDATE",
    )
    .fetch_one(&mut **tx)
    .await?;
    // Read clock after waiting: omitted input means current business date.
    let today: NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date")
            .fetch_one(&mut **tx)
            .await?;
    let date = validate_date(input, today, last, &role, historical_supported)?;
    let source = if input.transaction_date.is_some() {
        "explicit"
    } else {
        "server_today"
    };
    let next = sequence.checked_add(1).ok_or_else(AppError::internal)?;
    sqlx::query("UPDATE transaction_date_cursor SET admitted_txid=txid_current(), admitted_date=$1, admitted_sequence=$2, admitted_source=$3, admitted_reason=$4, admitted_actor=$5 WHERE singleton")
        .bind(date).bind(next).bind(source).bind(&input.backdate_reason).bind(actor)
        .execute(&mut **tx).await?;
    require(tx).await
}

pub async fn readiness(pool: &PgPool, actor: &str) -> Result<DateReadiness, AppError> {
    let (today, last): (NaiveDate, Option<NaiveDate>) = sqlx::query_as(
        "SELECT (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date, last_date FROM transaction_date_cursor WHERE singleton",
    ).fetch_one(pool).await?;
    let (role, active): (String, bool) =
        sqlx::query_as("SELECT role,is_active FROM users WHERE id=$1")
            .bind(actor)
            .fetch_optional(pool)
            .await?
            .ok_or_else(AppError::unauthenticated)?;
    if !active {
        return Err(AppError::unauthenticated());
    }
    Ok(DateReadiness {
        can_post_historical: matches!(role.as_str(), "owner" | "accountant"),
        historical_posting_enabled: false,
        reason_max_length: 500,
        reason_length_unit: "unicode_scalar_values",
        timezone: "Asia/Qatar",
        today,
        earliest_transaction_date: last,
        historical_money_operations: [
            "customer_receipt",
            "supplier_payment",
            "customer_deposit",
            "supplier_advance",
        ],
    })
}

#[cfg(test)]
#[path = "transaction_date_tests.rs"]
mod tests;

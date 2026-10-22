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

/// Typed HTTP envelope; removes only date keys before the existing strict DTO.
/// Existing AuthUser extraction/capability/redaction stays in each handler.
pub struct DatedRequest<T> {
    pub command: T,
    pub date: DateInput,
}

impl<T: serde::de::DeserializeOwned> DatedRequest<T> {
    pub fn from_value(mut value: serde_json::Value) -> Result<Self, AppError> {
        let fields = value.as_object_mut().ok_or_else(|| {
            AppError::validation("This request could not be read. Reload and try again.")
        })?;
        let mut dates = serde_json::Map::new();
        for key in ["transaction_date", "backdate_reason"] {
            if let Some(value) = fields.remove(key) {
                dates.insert(key.to_owned(), value);
            }
        }
        let date = serde_json::from_value(serde_json::Value::Object(dates)).map_err(|_| {
            AppError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "transaction_date_invalid",
                "Enter the date as year-month-day and the reason as text.",
            )
        })?;
        if contains_date_fields(&value) {
            return Err(AppError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "transaction_date_invalid",
                "Something went wrong with the date. Reload and try again.",
            ));
        }
        let command = serde_json::from_value(value).map_err(|_| {
            AppError::validation("This request could not be read. Reload and try again.")
        })?;
        Ok(Self { command, date })
    }
}

fn contains_date_fields(value: &serde_json::Value) -> bool {
    match value {
        serde_json::Value::Object(fields) => {
            fields.contains_key("transaction_date")
                || fields.contains_key("backdate_reason")
                || fields.values().any(contains_date_fields)
        }
        serde_json::Value::Array(items) => items.iter().any(contains_date_fields),
        _ => false,
    }
}

impl<S, T> axum::extract::FromRequest<S> for DatedRequest<T>
where
    S: Send + Sync,
    T: serde::de::DeserializeOwned + Send,
{
    type Rejection = AppError;
    async fn from_request(
        request: axum::extract::Request,
        state: &S,
    ) -> Result<Self, Self::Rejection> {
        let axum::Json(value) =
            <axum::Json<serde_json::Value> as axum::extract::FromRequest<S>>::from_request(
                request, state,
            )
            .await
            .map_err(|_| {
                AppError::validation("This request could not be read. Reload and try again.")
            })?;
        Self::from_value(value)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DateContext {
    pub transaction_date: NaiveDate,
    pub transaction_sequence: i64,
    pub transaction_date_source: String,
    pub backdate_reason: Option<String>,
    pub actor_id: String,
    pub is_historical: bool,
}

#[derive(Debug, Serialize)]
pub struct DateReadiness {
    pub timezone: String,
    pub today: NaiveDate,
    pub earliest_transaction_date: Option<NaiveDate>,
    pub can_post_historical: bool,
    pub historical_posting_enabled: bool,
    pub reason_max_length: usize,
    pub reason_length_unit: &'static str,
    pub historical_money_operations: [&'static str; 4],
}

/// Add only supplied fields: an absent date must preserve old payload hashes.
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

/// Role-default form kept for callers and tests that have no per-person
/// adjustments: owner/accountant may back-date, a cashier may not.
#[cfg(test)]
pub fn validate_date(
    input: &DateInput,
    today: NaiveDate,
    last: Option<NaiveDate>,
    role: &str,
    historical_supported: bool,
) -> Result<NaiveDate, AppError> {
    validate_date_for(
        input,
        today,
        last,
        matches!(role, "owner" | "accountant"),
        historical_supported,
    )
}

/// `may_backdate` is the effective `backdate` permission: the role default
/// adjusted by the person's stored adjustment (migration 0083).
pub fn validate_date_for(
    input: &DateInput,
    today: NaiveDate,
    last: Option<NaiveDate>,
    may_backdate: bool,
    historical_supported: bool,
) -> Result<NaiveDate, AppError> {
    let date = input.transaction_date.unwrap_or(today);
    if date > today {
        return Err(AppError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "transaction_date_future",
            "The date cannot be in the future (shop time).",
        ));
    }
    if date < today {
        if !may_backdate {
            return Err(AppError::forbidden());
        }
        if !historical_supported {
            return Err(AppError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "transaction_date_unsupported",
                "This cannot be back-dated.",
            ));
        }
        let reason = input.backdate_reason.as_deref().unwrap_or("");
        if reason.trim().is_empty() || reason.chars().count() > 500 {
            return Err(AppError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "transaction_date_reason_invalid",
                "Give a reason of up to 500 characters for a back-dated entry.",
            ));
        }
    } else if input.backdate_reason.is_some() {
        return Err(AppError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "transaction_date_reason_invalid",
            "A reason is only needed for a date in the past.",
        ));
    }
    if last.is_some_and(|last| date < last) {
        return Err(AppError::new(
            axum::http::StatusCode::CONFLICT,
            "transaction_date_before_activity",
            "This date is before existing sales, purchases or stock changes, so it cannot be back-dated.",
        ));
    }
    Ok(date)
}

pub async fn current(tx: &mut Transaction<'_, Postgres>) -> Result<Option<DateContext>, AppError> {
    let row: Option<(NaiveDate, i64, String, Option<String>, String, bool)> = sqlx::query_as(
        "SELECT admitted_date, admitted_sequence, admitted_source, admitted_reason, admitted_actor, admitted_date < admitted_today
         FROM transaction_date_cursor WHERE singleton AND admitted_txid = txid_current()",
    )
    .fetch_optional(&mut **tx)
    .await?;
    Ok(row.map(
        |(date, sequence, source, reason, actor, historical)| DateContext {
            transaction_date: date,
            transaction_sequence: sequence,
            transaction_date_source: source,
            backdate_reason: reason,
            actor_id: actor,
            is_historical: historical,
        },
    ))
}

pub async fn require(tx: &mut Transaction<'_, Postgres>) -> Result<DateContext, AppError> {
    current(tx).await?.ok_or_else(|| {
        AppError::conflict("Something went wrong with the date. Reload and try again.")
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
                "Something went wrong with the date. Reload and try again.",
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
    // Read after the actor row lock in its own statement, so a concurrent
    // owner permission change (which updates this row) is either fully
    // before or fully after this admission.
    let may_backdate = may_backdate(&mut **tx, actor, &role).await?;
    // Singleton is created by migration; never insert-if-absent without a lock.
    let (last, sequence): (Option<NaiveDate>, i64) = sqlx::query_as(
        "SELECT last_date, last_sequence FROM transaction_date_cursor WHERE singleton FOR UPDATE",
    )
    .fetch_one(&mut **tx)
    .await?;
    // Read clock after waiting: omitted input means current business date.
    let today: NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&mut **tx)
            .await?;
    let date = validate_date_for(input, today, last, may_backdate, historical_supported)?;
    let source = if input.transaction_date.is_some() {
        "explicit"
    } else {
        "server_today"
    };
    let next = sequence.checked_add(1).ok_or_else(AppError::internal)?;
    sqlx::query("UPDATE transaction_date_cursor SET admitted_txid=txid_current(), admitted_date=$1, admitted_sequence=$2, admitted_source=$3, admitted_reason=$4, admitted_actor=$5, admitted_today=$6 WHERE singleton")
        .bind(date).bind(next).bind(source).bind(&input.backdate_reason).bind(actor).bind(today)
        .execute(&mut **tx).await?;
    require(tx).await
}

/// Effective `backdate` permission for the server-stored role.
async fn may_backdate(
    executor: impl sqlx::PgExecutor<'_>,
    actor: &str,
    role: &str,
) -> Result<bool, AppError> {
    let role = crate::auth::extract::Role::parse(role)?;
    let overrides = super::staff_permissions::load_overrides(executor, actor).await?;
    Ok(crate::auth::capabilities::Capability::Backdate.effective(role, &overrides))
}

pub async fn readiness(pool: &PgPool, actor: &str) -> Result<DateReadiness, AppError> {
    // One snapshot, so the role and the person's adjustments always agree.
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let (today, last, timezone): (NaiveDate, Option<NaiveDate>, String) = sqlx::query_as(
        "SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date, last_date, business_time_zone() FROM transaction_date_cursor WHERE singleton",
    ).fetch_one(&mut *tx).await?;
    let (role, active): (String, bool) =
        sqlx::query_as("SELECT role,is_active FROM users WHERE id=$1")
            .bind(actor)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(AppError::unauthenticated)?;
    if !active {
        return Err(AppError::unauthenticated());
    }
    let can_post_historical = may_backdate(&mut *tx, actor, &role).await?;
    tx.commit().await?;
    Ok(DateReadiness {
        can_post_historical,
        historical_posting_enabled: true,
        reason_max_length: 500,
        reason_length_unit: "unicode_scalar_values",
        timezone,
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

pub fn historical_tenders(
    settlements: &[super::commerce::SettlementInput],
    allow_on_account: bool,
) -> Result<(), AppError> {
    if settlements.iter().any(|s| {
        (s.method != "bank_transfer" && !(allow_on_account && s.method == "on_account"))
            || s.cash_session_id.is_some()
    }) {
        return Err(AppError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "transaction_date_unsupported",
            "A back-dated entry can only be paid by bank transfer, or left on account for sales and purchases. Cash and card are not available.",
        ));
    }
    Ok(())
}

pub async fn reject_historical_lot(
    tx: &mut Transaction<'_, Postgres>,
    variant: &str,
) -> Result<(), AppError> {
    if !require(tx).await?.is_historical {
        return Ok(());
    }
    let settings = super::lots::get_settings(tx, variant).await?;
    if settings.lot_tracking
        || settings.expiry_tracking
        || super::lots::lot_history_exists(tx, variant).await?
    {
        return Err(AppError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "transaction_date_unsupported",
            "Back-dated entries cannot be made for items that track batches.",
        ));
    }
    Ok(())
}

pub async fn validate_sources(
    tx: &mut Transaction<'_, Postgres>,
    documents: &[String],
) -> Result<(), AppError> {
    if documents.is_empty() {
        return Ok(());
    }
    let context = require(tx).await?;
    let dates: Vec<Option<NaiveDate>> = sqlx::query_scalar("SELECT COALESCE(transaction_date,(posted_at AT TIME ZONE business_time_zone())::date) FROM documents WHERE id=ANY($1)")
        .bind(documents).fetch_all(&mut **tx).await?;
    let unique: std::collections::BTreeSet<_> = documents.iter().collect();
    if dates.len() != unique.len() {
        return Err(AppError::not_found("Original document not found."));
    }
    if dates
        .into_iter()
        .flatten()
        .any(|d| d > context.transaction_date)
    {
        return Err(AppError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "transaction_date_before_source",
            "The date cannot be before the document it is based on.",
        ));
    }
    Ok(())
}

#[cfg(test)]
#[path = "transaction_date_tests.rs"]
mod tests;

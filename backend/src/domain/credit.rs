use axum::http::StatusCode;
use rust_decimal::Decimal;
use sqlx::{Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_money};

#[derive(Debug, Clone)]
pub struct CreditDecision {
    pub limit: Option<Decimal>,
    pub exposure: Decimal,
    pub proposed: Decimal,
    pub override_reason: Option<String>,
}

pub fn parse_limit(value: Option<&str>, field: &str) -> Result<Option<Decimal>, AppError> {
    value
        .map(|value| {
            let value = parse_money(value).map_err(|_| {
                AppError::validation(format!(
                    "The {field} can have {places}.",
                    field = crate::error::field_label(field),
                    places = crate::money::decimal_places_rule()
                ))
            })?;
            if value < Decimal::ZERO {
                return Err(AppError::validation(format!(
                    "The {field} cannot be below zero.",
                    field = crate::error::field_label(field)
                )));
            }
            Ok(value)
        })
        .transpose()
}

pub async fn lock_credit_truth(tx: &mut Transaction<'_, Postgres>) -> Result<(), AppError> {
    super::business_lock::lock_business_key(tx, "khanect.credit.policy").await
}

fn override_reason(value: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(value) = value else { return Ok(None) };
    let value = value.trim();
    if value.is_empty() || value.chars().count() > 500 {
        return Err(AppError::validation(
            "The reason must be 1 to 500 characters.",
        ));
    }
    Ok(Some(value.to_owned()))
}

/// Locks party before reading open AR. Caller must already hold current-location
/// state; this establishes location -> credit-policy -> party -> stock ordering.
pub async fn decide(
    tx: &mut Transaction<'_, Postgres>,
    party_id: &str,
    proposed: Decimal,
    requested_override_reason: Option<&str>,
    can_override: bool,
) -> Result<CreditDecision, AppError> {
    if proposed <= Decimal::ZERO {
        return Ok(CreditDecision {
            limit: None,
            exposure: Decimal::ZERO,
            proposed,
            override_reason: None,
        });
    }
    lock_credit_truth(tx).await?;
    let row = sqlx::query(
        "SELECT p.is_customer,
                COALESCE(p.customer_credit_limit, cg.credit_limit) AS credit_limit
         FROM parties p
         LEFT JOIN customer_groups cg ON cg.id = p.customer_group_id
         WHERE p.id = $1 FOR UPDATE OF p",
    )
    .bind(party_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Customer or supplier not found."))?;
    if !row.try_get::<bool, _>("is_customer")? {
        return Err(AppError::validation(
            "Choose a customer to put this sale on account.",
        ));
    }
    let limit: Option<Decimal> = row.try_get("credit_limit")?;
    let exposure: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(open_amount), 0)
         FROM subledger_entries
         WHERE party_id = $1 AND entry_kind = 'receivable' AND open_amount > 0",
    )
    .bind(party_id)
    .fetch_one(&mut **tx)
    .await?;
    let reason = override_reason(requested_override_reason)?;
    let breached = limit.is_some_and(|limit| exposure + proposed > limit);
    if !breached && reason.is_some() {
        return Err(AppError::validation(
            "A reason is only needed when the sale is over the credit limit.",
        ));
    }
    if breached {
        if !can_override {
            return Err(AppError::new(
                StatusCode::CONFLICT,
                "credit_limit_exceeded",
                format!(
                    "This is over the customer's credit limit. Available credit is {}.",
                    money_string((limit.unwrap_or_default() - exposure).max(Decimal::ZERO))
                ),
            ));
        }
        if reason.is_none() {
            return Err(AppError::new(
                StatusCode::BAD_REQUEST,
                "credit_reason_required",
                "Give a reason for going over the credit limit.",
            ));
        }
    }
    Ok(CreditDecision {
        limit,
        exposure,
        proposed,
        override_reason: reason,
    })
}

pub async fn record_override(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    party_id: &str,
    actor_id: &str,
    decision: &CreditDecision,
) -> Result<(), AppError> {
    let Some(reason) = decision.override_reason.as_deref() else {
        return Ok(());
    };
    let limit = decision.limit.ok_or_else(AppError::internal)?;
    sqlx::query(
        "INSERT INTO credit_limit_overrides (
            id, document_id, party_id, actor_user_id, reason, credit_limit,
            open_exposure, proposed_on_account
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    )
    .bind(new_id())
    .bind(document_id)
    .bind(party_id)
    .bind(actor_id)
    .bind(reason)
    .bind(limit)
    .bind(decision.exposure)
    .bind(decision.proposed)
    .execute(&mut **tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,'credit_limit.override','document',$3,
          jsonb_build_object('party_id',$4::text,'reason',$5::text,'credit_limit',$6::text,
             'open_exposure',$7::text,'proposed_on_account',$8::text))",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(document_id)
    .bind(party_id)
    .bind(reason)
    .bind(money_string(limit))
    .bind(money_string(decision.exposure))
    .bind(money_string(decision.proposed))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::parse_limit;

    #[test]
    fn limits_are_exact_nonnegative_money_or_unlimited() {
        assert!(parse_limit(None, "limit").unwrap().is_none());
        assert_eq!(
            parse_limit(Some("0.00"), "limit")
                .unwrap()
                .unwrap()
                .to_string(),
            "0.00"
        );
        assert!(parse_limit(Some("1.001"), "limit").is_err());
        assert!(parse_limit(Some("-1.00"), "limit").is_err());
    }
}

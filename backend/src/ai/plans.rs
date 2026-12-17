//! Kawave AI plans (`docs/specs/ai.md`, Questions and allowances): what is
//! sold, an owner's request to pay, payments, reversals and gifts, and the
//! months a payment gives.

use chrono::{DateTime, Duration, Months, NaiveDate, NaiveDateTime, Utc};
use rust_decimal::Decimal;
use serde::Serialize;
use serde_json::json;
use sqlx::PgConnection;

use super::ledger::{self, Allowance};
use super::{Payer, settings};
use crate::domain::ledger::{hash_payload, require_idempotency_key};
use crate::error::AppError;
use crate::ids::new_id;

/// A term this close to its end with nothing paid after it is ending.
pub(crate) const ENDING_DAYS: i64 = 14;
/// An ended plan stays on the owner's page this long.
const ENDED_DAYS: i64 = 90;
const EXTRA_MONTHS: u32 = 12;
pub(crate) const MAX_GIFT_QUESTIONS: i32 = 100_000;
pub(crate) const MAX_GIFT_DAYS: i32 = 366;

/// The most decimals an amount in this currency has.
pub(crate) fn money_places(currency: &str) -> u32 {
    crate::locale::countries()
        .iter()
        .find(|country| country.currency == currency)
        .map_or(2, |country| country.minor_units)
}

/// An amount as a decimal string at its currency's own decimals.
pub(crate) fn money_text(amount: Decimal, currency: &str) -> String {
    let mut amount = amount.normalize();
    let places = money_places(currency);
    if amount.scale() < places {
        amount.rescale(places);
    }
    amount.to_string()
}

/// The moment month `n` of a term begins, in the shop's own time: always
/// counted from the first start, so a short month never moves the day.
pub(crate) fn month_start(first: NaiveDateTime, n: u32) -> Option<NaiveDateTime> {
    first.checked_add_months(Months::new(n))
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub(crate) struct Plan {
    pub(crate) plan_id: String,
    pub(crate) kind: String,
    pub(crate) name: String,
    pub(crate) questions: i32,
    pub(crate) currency: String,
    pub(crate) price_1: Option<Decimal>,
    pub(crate) price_6: Option<Decimal>,
    pub(crate) price_12: Option<Decimal>,
    pub(crate) offered: bool,
    pub(crate) position: i32,
    pub(crate) version: i32,
}

impl Plan {
    pub(crate) fn is_extra(&self) -> bool {
        self.kind == "extra"
    }

    /// The price of a length; `None` when it is not offered.
    fn price(&self, months: i32) -> Option<Decimal> {
        match months {
            1 => self.price_1,
            6 => self.price_6,
            12 => self.price_12,
            _ => None,
        }
    }
}

/// What an owner can choose.
#[derive(Debug, Serialize)]
pub(crate) struct Offer {
    id: String,
    kind: String,
    name: String,
    questions: i32,
    currency: String,
    price_1: Option<String>,
    price_6: Option<String>,
    price_12: Option<String>,
}

impl From<Plan> for Offer {
    fn from(plan: Plan) -> Self {
        let text = |price: Option<Decimal>| price.map(|one| money_text(one, &plan.currency));
        Self {
            price_1: text(plan.price_1),
            price_6: text(plan.price_6),
            price_12: text(plan.price_12),
            id: plan.plan_id,
            kind: plan.kind,
            name: plan.name,
            questions: plan.questions,
            currency: plan.currency,
        }
    }
}

/// Every plan and pack in the order shown.
pub(crate) async fn list(conn: &mut PgConnection) -> Result<Vec<Plan>, AppError> {
    Ok(sqlx::query_as(
        "SELECT plan_id, kind, name, questions, currency, price_1, price_6, price_12, offered,
                position, version
         FROM kawave_control.ai_plans ORDER BY position, lower(name), plan_id",
    )
    .fetch_all(conn)
    .await?)
}

/// What this shop can buy. One whose own plan includes questions adds to
/// them with extra questions, not with a second monthly plan.
pub(crate) async fn offers(
    conn: &mut PgConnection,
    has_included: bool,
) -> Result<Vec<Offer>, AppError> {
    Ok(list(conn)
        .await?
        .into_iter()
        .filter(|plan| plan.offered && (plan.is_extra() || !has_included))
        .map(Offer::from)
        .collect())
}

/// One plan, held as it is until the transaction ends.
pub(crate) async fn lock_plan(
    conn: &mut PgConnection,
    plan_id: &str,
) -> Result<Option<Plan>, AppError> {
    Ok(sqlx::query_as(
        "SELECT plan_id, kind, name, questions, currency, price_1, price_6, price_12, offered,
                position, version
         FROM kawave_control.ai_plans WHERE plan_id = $1 FOR UPDATE",
    )
    .bind(plan_id)
    .fetch_optional(conn)
    .await?)
}

/// One paid plan and the span its months cover. A reversed one has none.
#[derive(Debug, Clone, sqlx::FromRow)]
pub(crate) struct Term {
    pub(crate) business_id: String,
    pub(crate) payment_id: String,
    pub(crate) plan_name: String,
    pub(crate) months: i32,
    pub(crate) starts_at: DateTime<Utc>,
    pub(crate) ends_at: DateTime<Utc>,
}

macro_rules! term_select {
    ($where:literal) => {
        concat!(
            "SELECT p.business_id, p.payment_id, p.plan_name, p.months,
                    min(a.starts_at) AS starts_at, max(a.ends_at) AS ends_at
             FROM kawave_control.ai_payments p
             JOIN kawave_control.ai_allowances a
               ON a.payment_id = p.payment_id AND a.source = 'plan' AND a.cancelled_at IS NULL ",
            $where,
            " GROUP BY p.payment_id ORDER BY starts_at, p.payment_id"
        )
    };
}

pub(crate) async fn terms(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<Vec<Term>, AppError> {
    Ok(sqlx::query_as(term_select!("WHERE p.business_id = $1"))
        .bind(business_id)
        .fetch_all(conn)
        .await?)
}

pub(crate) async fn every_term(conn: &mut PgConnection) -> Result<Vec<Term>, AppError> {
    Ok(sqlx::query_as(term_select!("")).fetch_all(conn).await?)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PlanState {
    Active,
    Ending,
    Ended,
}

/// The plan a shop is on, or the one that ended last.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct PlanNow {
    pub(crate) name: String,
    pub(crate) months: i32,
    pub(crate) starts_at: DateTime<Utc>,
    pub(crate) ends_at: DateTime<Utc>,
    pub(crate) resets_at: DateTime<Utc>,
    pub(crate) questions: i32,
    pub(crate) used: i64,
    pub(crate) state: PlanState,
    pub(crate) next_starts_at: Option<DateTime<Utc>>,
}

/// `None` when no term was ever paid, or every one was reversed.
pub(crate) fn plan_now(terms: &[Term], all: &[Allowance], now: DateTime<Utc>) -> Option<PlanNow> {
    let running = ledger::plan_month(all, now);
    let term = match running {
        Some(month) => terms
            .iter()
            .find(|term| Some(&term.payment_id) == month.payment_id.as_ref())?,
        // The one that ended last, or the first still to start.
        None => terms
            .iter()
            .filter(|term| term.ends_at <= now)
            .max_by_key(|term| term.ends_at)
            .or_else(|| terms.first())?,
    };
    let month = running.or_else(|| {
        all.iter()
            .filter(|one| {
                one.cancelled_at.is_none() && one.payment_id.as_ref() == Some(&term.payment_id)
            })
            .max_by_key(|one| one.ends_at)
    })?;
    let next_starts_at = terms
        .iter()
        .filter(|other| other.payment_id != term.payment_id || running.is_none())
        .map(|other| other.starts_at)
        .filter(|start| *start > now)
        .min();
    let paid_after = terms.iter().any(|other| other.ends_at > term.ends_at);
    let state = if running.is_none() {
        PlanState::Ended
    } else if !paid_after && term.ends_at - now <= Duration::days(ENDING_DAYS) {
        PlanState::Ending
    } else {
        PlanState::Active
    };
    Some(PlanNow {
        name: term.plan_name.clone(),
        months: term.months,
        starts_at: term.starts_at,
        ends_at: term.ends_at,
        resets_at: month.ends_at,
        questions: month.questions,
        used: month.used,
        state,
        next_starts_at,
    })
}

/// The owner's page shows an ended plan for a while only.
pub(crate) fn still_shown(plan: &PlanNow, now: DateTime<Utc>) -> bool {
    plan.state != PlanState::Ended
        || plan.next_starts_at.is_some()
        || now - plan.ends_at <= Duration::days(ENDED_DAYS)
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub(crate) struct OpenRequest {
    pub(crate) request_id: String,
    pub(crate) business_id: String,
    pub(crate) code: String,
    pub(crate) plan_id: String,
    pub(crate) kind: String,
    pub(crate) plan_name: String,
    pub(crate) months: i32,
    pub(crate) questions: i32,
    pub(crate) amount: Decimal,
    pub(crate) currency: String,
    pub(crate) requested_at: DateTime<Utc>,
}

macro_rules! request_select {
    () => {
        "SELECT request_id, business_id, code, plan_id, kind, plan_name, months, questions,
                amount, currency, requested_at
         FROM kawave_control.ai_requests WHERE status = 'open'"
    };
}

pub(crate) async fn open_request(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<Option<OpenRequest>, AppError> {
    Ok(
        sqlx::query_as(concat!(request_select!(), " AND business_id = $1"))
            .bind(business_id)
            .fetch_optional(conn)
            .await?,
    )
}

pub(crate) async fn every_open_request(
    conn: &mut PgConnection,
) -> Result<Vec<OpenRequest>, AppError> {
    Ok(sqlx::query_as(concat!(
        request_select!(),
        " ORDER BY requested_at, request_id"
    ))
    .fetch_all(conn)
    .await?)
}

pub(crate) async fn cancel_open_request(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.ai_requests
         SET status = 'cancelled', closed_at = clock_timestamp()
         WHERE business_id = $1 AND status = 'open'",
    )
    .bind(business_id)
    .execute(conn)
    .await?;
    Ok(())
}

/// Ask to pay for a plan or extra questions, in place of an earlier open
/// request. It starts nothing. `false` for a repeat of the same request.
pub(crate) async fn create_request(
    conn: &mut PgConnection,
    business_id: &str,
    user_id: &str,
    plan_id: &str,
    months: i32,
    idempotency_key: &str,
) -> Result<bool, AppError> {
    require_idempotency_key(idempotency_key)?;
    if !super::sells_to(business_id) {
        return Err(super::Refusal::Paused.error(true, json!({})));
    }
    let hash = hash_payload(&json!({ "plan_id": plan_id, "months": months }));
    ledger::lock_settings(conn, business_id).await?;
    let earlier: Option<String> = sqlx::query_scalar(
        "SELECT request_hash FROM kawave_control.ai_requests
         WHERE business_id = $1 AND idempotency_key = $2",
    )
    .bind(business_id)
    .bind(idempotency_key)
    .fetch_optional(&mut *conn)
    .await?;
    if let Some(earlier) = earlier {
        return if earlier == hash {
            Ok(false)
        } else {
            Err(AppError::idempotency_mismatch())
        };
    }
    let has_included = ledger::plan_with_questions(conn, business_id)
        .await?
        .is_some();
    let plan = lock_plan(conn, plan_id)
        .await?
        .filter(|plan| plan.offered && (plan.is_extra() || !has_included))
        .ok_or_else(|| AppError::not_found("This is not offered now. Choose another."))?;
    let amount = plan
        .price(months)
        .ok_or_else(|| AppError::validation("This length is not offered. Choose another."))?;
    cancel_open_request(conn, business_id).await?;
    let request_id = new_id();
    sqlx::query(
        "INSERT INTO kawave_control.ai_requests
             (request_id, business_id, code, plan_id, kind, plan_name, months, questions, amount,
              currency, requested_by, idempotency_key, request_hash)
         VALUES ($1, $2, 'AI-' || nextval('kawave_control.ai_payment_code_seq'), $3, $4, $5, $6,
                 $7, $8, $9, $10, $11, $12)",
    )
    .bind(&request_id)
    .bind(business_id)
    .bind(&plan.plan_id)
    .bind(&plan.kind)
    .bind(&plan.name)
    .bind(months)
    .bind(plan.questions)
    .bind(amount)
    .bind(&plan.currency)
    .bind(user_id)
    .bind(idempotency_key)
    .bind(&hash)
    .execute(&mut *conn)
    .await?;
    settings::audit(
        conn,
        user_id,
        "ai_request.create",
        "ai_request",
        &request_id,
        json!({ "plan": plan.name, "months": months, "amount": money_text(amount, &plan.currency),
                "currency": plan.currency }),
    )
    .await?;
    Ok(true)
}

/// Cancel the owner's request. Cancelling it again changes nothing.
pub(crate) async fn cancel_request(
    conn: &mut PgConnection,
    business_id: &str,
    user_id: &str,
    request_id: &str,
) -> Result<(), AppError> {
    ledger::lock_settings(conn, business_id).await?;
    let status: Option<String> = sqlx::query_scalar(
        "SELECT status FROM kawave_control.ai_requests
         WHERE request_id = $1 AND business_id = $2",
    )
    .bind(request_id)
    .bind(business_id)
    .fetch_optional(&mut *conn)
    .await?;
    match status.as_deref() {
        None => Err(AppError::not_found("Request not found.")),
        Some("cancelled") => Ok(()),
        Some("paid") => Err(AppError::conflict("This request is already paid.")),
        Some(_) => {
            cancel_open_request(conn, business_id).await?;
            settings::audit(
                conn,
                user_id,
                "ai_request.cancel",
                "ai_request",
                request_id,
                json!({}),
            )
            .await
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Method {
    BankTransfer,
    Cash,
    Card,
    Other,
}

impl Method {
    fn as_str(self) -> &'static str {
        match self {
            Method::BankTransfer => "bank_transfer",
            Method::Cash => "cash",
            Method::Card => "card",
            Method::Other => "other",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Start {
    AfterCurrent,
    Now,
}

/// Money received, as the operator records it.
#[derive(Debug, Clone)]
pub(crate) struct Received<'a> {
    pub(crate) plan_id: &'a str,
    pub(crate) months: i32,
    pub(crate) amount: Decimal,
    pub(crate) currency: &'a str,
    pub(crate) method: Method,
    pub(crate) reference: &'a str,
    pub(crate) received_on: NaiveDate,
    pub(crate) request_id: Option<&'a str>,
    pub(crate) start: Start,
}

/// What a payment gave.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Given {
    pub(crate) payment_id: String,
    pub(crate) starts_at: DateTime<Utc>,
    pub(crate) ends_at: DateTime<Utc>,
}

/// A plan month that still stands, and what its term's later months are
/// counted from.
#[derive(Debug, Clone, PartialEq, Eq, sqlx::FromRow)]
struct PlanMonth {
    payment_id: String,
    starts_at: DateTime<Utc>,
    ends_at: DateTime<Utc>,
    first_start: DateTime<Utc>,
    month_no: i32,
}

/// The last month of the plan that runs now: through every month that
/// follows without a gap. `None` when nothing runs. `months` are in the
/// order they start.
fn last_joined(months: &[PlanMonth], now: DateTime<Utc>) -> Option<&PlanMonth> {
    let mut last: Option<&PlanMonth> = None;
    for month in months.iter().filter(|month| month.ends_at > now) {
        if month.starts_at > last.map_or(now, |last| last.ends_at) {
            break;
        }
        if last.is_none_or(|last| month.ends_at > last.ends_at) {
            last = Some(month);
        }
    }
    last
}

async fn standing_months(
    conn: &mut PgConnection,
    business_id: &str,
    now: DateTime<Utc>,
) -> Result<Vec<PlanMonth>, AppError> {
    Ok(sqlx::query_as(
        "SELECT payment_id, starts_at, ends_at, first_start, month_no
         FROM kawave_control.ai_allowances
         WHERE business_id = $1 AND source = 'plan' AND cancelled_at IS NULL AND ends_at > $2
         ORDER BY starts_at, ends_at, allowance_id",
    )
    .bind(business_id)
    .bind(now)
    .fetch_all(conn)
    .await?)
}

/// Record a payment and give its questions. `conn` is the shop's own
/// connection (months are counted in its time zone) and holds the shop row.
/// Turns Kawave AI on when the shop had nothing.
pub(crate) async fn record_payment(
    conn: &mut PgConnection,
    business_id: &str,
    operator_id: &str,
    received: &Received<'_>,
) -> Result<Given, AppError> {
    let shop = ledger::lock_settings(conn, business_id).await?;
    let mut plan = lock_plan(conn, received.plan_id)
        .await?
        .ok_or_else(|| AppError::not_found("Plan not found."))?;
    let months_fit = if plan.is_extra() {
        received.months == 1
    } else {
        matches!(received.months, 1 | 6 | 12)
    };
    if !months_fit {
        return Err(AppError::validation(
            "A plan is paid for 1, 6 or 12 months; extra questions once.",
        ));
    }
    if let Some(request_id) = received.request_id {
        let request = open_request(conn, business_id)
            .await?
            .filter(|request| request.request_id == request_id)
            .ok_or_else(|| {
                AppError::conflict("This request is no longer open. Reload and try again.")
            })?;
        if request.kind != plan.kind {
            return Err(AppError::validation(
                "The owner asked for something else. Choose a plan for a plan, and extra \
                 questions for extra questions.",
            ));
        }
        // A plan changed after the owner asked still gives what they were
        // shown.
        if request.plan_id == plan.plan_id && request.months == received.months {
            plan.questions = request.questions;
            plan.name = request.plan_name;
        }
    }
    let payment_id = new_id();
    sqlx::query(
        "INSERT INTO kawave_control.ai_payments
             (payment_id, business_id, kind, plan_id, plan_name, months, questions, amount,
              currency, method, reference, received_on, request_id, operator_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
    )
    .bind(&payment_id)
    .bind(business_id)
    .bind(&plan.kind)
    .bind(&plan.plan_id)
    .bind(&plan.name)
    .bind(received.months)
    .bind(plan.questions)
    .bind(received.amount)
    .bind(received.currency)
    .bind(received.method.as_str())
    .bind(received.reference)
    .bind(received.received_on)
    .bind(received.request_id)
    .bind(operator_id)
    .execute(&mut *conn)
    .await?;
    let zone: String = sqlx::query_scalar("SELECT business_time_zone()")
        .fetch_one(&mut *conn)
        .await?;
    let now = ledger::db_now(conn).await?;
    let (starts_at, ends_at) = if plan.is_extra() {
        give_extra(conn, business_id, &payment_id, plan.questions, &zone, now).await?
    } else {
        let standing = match received.start {
            Start::AfterCurrent => standing_months(conn, business_id, now).await?,
            Start::Now => Vec::new(),
        };
        let term = PaidTerm {
            payment_id: &payment_id,
            months: received.months,
            questions: plan.questions,
        };
        let after = last_joined(&standing, now);
        span_of(&give_months(conn, business_id, &term, after, &zone, now).await?)?
    };
    if let Some(request_id) = received.request_id {
        sqlx::query(
            "UPDATE kawave_control.ai_requests
             SET status = 'paid', closed_at = clock_timestamp()
             WHERE request_id = $1 AND status = 'open'",
        )
        .bind(request_id)
        .execute(&mut *conn)
        .await?;
    }
    if Payer::stored(&shop.payer) == Payer::Off {
        sqlx::query(
            "UPDATE kawave_control.ai_settings
             SET payer = 'kawave', version = version + 1, updated_by = NULL,
                 updated_at = clock_timestamp()
             WHERE business_id = $1",
        )
        .bind(business_id)
        .execute(conn)
        .await?;
    }
    Ok(Given {
        payment_id,
        starts_at,
        ends_at,
    })
}

async fn give_extra(
    conn: &mut PgConnection,
    business_id: &str,
    payment_id: &str,
    questions: i32,
    zone: &str,
    now: DateTime<Utc>,
) -> Result<(DateTime<Utc>, DateTime<Utc>), AppError> {
    let local = in_shop_time(conn, now, zone).await?;
    let end = month_start(local, EXTRA_MONTHS).ok_or_else(AppError::internal)?;
    Ok(sqlx::query_as(
        "INSERT INTO kawave_control.ai_allowances
             (allowance_id, business_id, source, questions, starts_at, ends_at, payment_id)
         VALUES ($1, $2, 'extra', $3, $4, $5::timestamp AT TIME ZONE $6, $7)
         RETURNING starts_at, ends_at",
    )
    .bind(new_id())
    .bind(business_id)
    .bind(questions)
    .bind(now)
    .bind(end)
    .bind(zone)
    .bind(payment_id)
    .fetch_one(conn)
    .await?)
}

async fn in_shop_time(
    conn: &mut PgConnection,
    at: DateTime<Utc>,
    zone: &str,
) -> Result<NaiveDateTime, AppError> {
    Ok(sqlx::query_scalar("SELECT $1::timestamptz AT TIME ZONE $2")
        .bind(at)
        .bind(zone)
        .fetch_one(conn)
        .await?)
}

/// What a plan payment gives: questions for each of its months.
struct PaidTerm<'a> {
    payment_id: &'a str,
    months: i32,
    questions: i32,
}

/// One allowance per month paid for, in the shop's time zone. A term that
/// follows on from a running one keeps counting from that one's first start;
/// without one it starts now.
async fn give_months(
    conn: &mut PgConnection,
    business_id: &str,
    term: &PaidTerm<'_>,
    after: Option<&PlanMonth>,
    zone: &str,
    now: DateTime<Utc>,
) -> Result<Vec<PlanMonth>, AppError> {
    let (first_start, first_month, begin) = match after {
        Some(last) => (last.first_start, last.month_no + 1, last.ends_at),
        None => (now, 0, now),
    };
    let first_local = in_shop_time(conn, first_start, zone).await?;
    let mut given: Vec<PlanMonth> = Vec::new();
    for month_no in first_month..first_month + term.months {
        let next = u32::try_from(month_no + 1).map_err(|_| AppError::internal())?;
        let end = month_start(first_local, next).ok_or_else(AppError::internal)?;
        let month = sqlx::query_as(
            "INSERT INTO kawave_control.ai_allowances
                 (allowance_id, business_id, source, questions, starts_at, ends_at, first_start,
                  month_no, payment_id)
             VALUES ($1, $2, 'plan', $3, $4, $5::timestamp AT TIME ZONE $6, $7, $8, $9)
             RETURNING payment_id, starts_at, ends_at, first_start, month_no",
        )
        .bind(new_id())
        .bind(business_id)
        .bind(term.questions)
        .bind(given.last().map_or(begin, |month| month.ends_at))
        .bind(end)
        .bind(zone)
        .bind(first_start)
        .bind(month_no)
        .bind(term.payment_id)
        .fetch_one(&mut *conn)
        .await?;
        given.push(month);
    }
    Ok(given)
}

fn span_of(months: &[PlanMonth]) -> Result<(DateTime<Utc>, DateTime<Utc>), AppError> {
    match (months.first(), months.last()) {
        (Some(first), Some(last)) => Ok((first.starts_at, last.ends_at)),
        _ => Err(AppError::internal()),
    }
}

async fn cancel_allowances(conn: &mut PgConnection, payment_id: &str) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.ai_allowances SET cancelled_at = clock_timestamp()
         WHERE payment_id = $1 AND cancelled_at IS NULL",
    )
    .bind(payment_id)
    .execute(conn)
    .await?;
    Ok(())
}

/// A reversal, and the paid terms it moved forward with their new dates.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Reversed {
    pub(crate) payment_id: String,
    pub(crate) reverses_payment_id: String,
    pub(crate) moved: Vec<Given>,
}

/// Correct a mistyped payment: a row with the amount taken back, and its
/// questions stop from now. Plans paid after it that have not started move
/// forward. `zone` is the shop's: `conn` need not be the shop's own, so a
/// closed shop's payment can be reversed too.
pub(crate) async fn reverse_payment(
    conn: &mut PgConnection,
    business_id: &str,
    operator_id: &str,
    payment_id: &str,
    zone: &str,
) -> Result<Reversed, AppError> {
    ledger::lock_settings(conn, business_id).await?;
    let kind: Option<String> = sqlx::query_scalar(
        "SELECT kind FROM kawave_control.ai_payments WHERE payment_id = $1 AND business_id = $2",
    )
    .bind(payment_id)
    .bind(business_id)
    .fetch_optional(&mut *conn)
    .await?;
    match kind.as_deref() {
        None => return Err(AppError::not_found("Payment not found.")),
        Some("reversal") => {
            return Err(AppError::conflict("A reversal cannot be reversed."));
        }
        Some(_) => {}
    }
    let reversal_id = new_id();
    sqlx::query(
        "INSERT INTO kawave_control.ai_payments
             (payment_id, business_id, kind, plan_id, plan_name, months, questions, amount,
              currency, method, reference, received_on, operator_id, reverses_payment_id)
         SELECT $1, business_id, 'reversal', plan_id, plan_name, months, questions, -amount,
                currency, method, reference, received_on, $2, payment_id
         FROM kawave_control.ai_payments WHERE payment_id = $3",
    )
    .bind(&reversal_id)
    .bind(operator_id)
    .bind(payment_id)
    .execute(&mut *conn)
    .await
    .map_err(|error| match &error {
        sqlx::Error::Database(db) if db.constraint() == Some("ai_payments_reversed_once") => {
            AppError::conflict("This payment is already reversed.")
        }
        _ => AppError::from(error),
    })?;
    // Extra questions have no months, so nothing waits behind them.
    let started: Option<DateTime<Utc>> = sqlx::query_scalar(
        "SELECT min(starts_at) FROM kawave_control.ai_allowances
         WHERE payment_id = $1 AND source = 'plan' AND cancelled_at IS NULL",
    )
    .bind(payment_id)
    .fetch_one(&mut *conn)
    .await?;
    cancel_allowances(conn, payment_id).await?;
    let moved = match started {
        Some(started) => move_forward(conn, business_id, started, zone).await?,
        None => Vec::new(),
    };
    Ok(Reversed {
        payment_id: reversal_id,
        reverses_payment_id: payment_id.to_owned(),
        moved,
    })
}

/// Close the gap a reversed term left: each term paid for after it that has
/// not started begins when the one before it ends, or now when nothing
/// runs. The order, length and questions stay; the payments are not touched.
async fn move_forward(
    conn: &mut PgConnection,
    business_id: &str,
    reversed_start: DateTime<Utc>,
    zone: &str,
) -> Result<Vec<Given>, AppError> {
    let now = ledger::db_now(conn).await?;
    let months = standing_months(conn, business_id, now).await?;
    let stays: Vec<String> = months
        .iter()
        .filter(|month| month.starts_at <= now || month.starts_at < reversed_start)
        .map(|month| month.payment_id.clone())
        .collect();
    let (mut standing, waiting): (Vec<PlanMonth>, Vec<PlanMonth>) = months
        .into_iter()
        .partition(|month| stays.contains(&month.payment_id));
    let mut order: Vec<String> = Vec::new();
    for month in &waiting {
        if !order.contains(&month.payment_id) {
            order.push(month.payment_id.clone());
        }
    }
    let mut moved = Vec::new();
    for payment_id in order {
        let after = last_joined(&standing, now).cloned();
        let begin = after.as_ref().map_or(now, |last| last.ends_at);
        let term = waiting
            .iter()
            .filter(|month| month.payment_id == payment_id);
        if term.clone().all(|month| month.starts_at > begin) {
            let given = reissue(conn, business_id, &payment_id, after.as_ref(), zone, now).await?;
            let (starts_at, ends_at) = span_of(&given)?;
            standing.extend(given);
            moved.push(Given {
                payment_id,
                starts_at,
                ends_at,
            });
        } else {
            standing.extend(term.cloned());
        }
        standing.sort_by_key(|month| (month.starts_at, month.ends_at));
    }
    Ok(moved)
}

/// The same paid months from another start.
async fn reissue(
    conn: &mut PgConnection,
    business_id: &str,
    payment_id: &str,
    after: Option<&PlanMonth>,
    zone: &str,
    now: DateTime<Utc>,
) -> Result<Vec<PlanMonth>, AppError> {
    let (months, questions): (i32, i32) = sqlx::query_as(
        "SELECT months, questions FROM kawave_control.ai_payments WHERE payment_id = $1",
    )
    .bind(payment_id)
    .fetch_one(&mut *conn)
    .await?;
    cancel_allowances(conn, payment_id).await?;
    let term = PaidTerm {
        payment_id,
        months,
        questions,
    };
    give_months(conn, business_id, &term, after, zone, now).await
}

/// Questions from Kawave for a number of days from now. They change nothing
/// about who pays.
pub(crate) async fn give(
    conn: &mut PgConnection,
    business_id: &str,
    operator_id: &str,
    questions: i32,
    days: i32,
) -> Result<(String, DateTime<Utc>), AppError> {
    ledger::lock_settings(conn, business_id).await?;
    Ok(sqlx::query_as(
        "INSERT INTO kawave_control.ai_allowances
             (allowance_id, business_id, source, questions, starts_at, ends_at, operator_id)
         SELECT $1, $2, 'gift', $3, at, at + make_interval(days => $4), $5
         FROM (SELECT clock_timestamp() AS at) now
         RETURNING allowance_id, ends_at",
    )
    .bind(new_id())
    .bind(business_id)
    .bind(questions)
    .bind(days)
    .bind(operator_id)
    .fetch_one(conn)
    .await?)
}

#[cfg(test)]
mod tests {
    use std::str::FromStr;

    use super::*;

    fn at(year: i32, month: u32, day: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(year, month, day)
            .unwrap()
            .and_hms_opt(9, 30, 0)
            .unwrap()
    }

    #[test]
    fn months_are_counted_from_the_first_start() {
        let first = at(2027, 1, 31);
        let starts: Vec<_> = (0..=13).map(|n| month_start(first, n).unwrap()).collect();
        assert_eq!(starts[0], first);
        assert_eq!(starts[1], at(2027, 2, 28));
        assert_eq!(starts[2], at(2027, 3, 31), "the 31st comes back");
        assert_eq!(starts[3], at(2027, 4, 30));
        assert_eq!(starts[12], at(2028, 1, 31));
        assert_eq!(starts[13], at(2028, 2, 29));
    }

    #[test]
    fn a_leap_day_and_a_year() {
        let first = at(2028, 2, 29);
        assert_eq!(month_start(first, 1).unwrap(), at(2028, 3, 29));
        assert_eq!(month_start(first, 12).unwrap(), at(2029, 2, 28));
        assert_eq!(month_start(first, 48).unwrap(), at(2032, 2, 29));
    }

    #[test]
    fn money_has_its_currency_decimals() {
        let money = |value: &str, currency| money_text(Decimal::from_str(value).unwrap(), currency);
        assert_eq!(money("5.000", "QAR"), "5.00");
        assert_eq!(money("5.500", "KWD"), "5.500");
        assert_eq!(money("5.000", "JPY"), "5");
    }

    fn day(n: i64) -> DateTime<Utc> {
        DateTime::<Utc>::UNIX_EPOCH + Duration::days(n)
    }

    fn term(id: &str, from: i64, to: i64) -> Term {
        Term {
            business_id: "shop".into(),
            payment_id: id.into(),
            plan_name: id.into(),
            months: 1,
            starts_at: day(from),
            ends_at: day(to),
        }
    }

    fn month(id: &str, from: i64, to: i64) -> Allowance {
        Allowance {
            allowance_id: format!("{id}-{from}"),
            business_id: "shop".into(),
            source: "plan".into(),
            questions: 10,
            starts_at: day(from),
            ends_at: day(to),
            payment_id: Some(id.into()),
            cancelled_at: None,
            used: 0,
            renews_at: None,
        }
    }

    #[test]
    fn a_plan_is_active_then_ending_then_ended() {
        let (terms, all) = ([term("a", 0, 30)], [month("a", 0, 30)]);
        let state = |n| plan_now(&terms, &all, day(n)).unwrap().state;
        assert_eq!(state(1), PlanState::Active);
        assert_eq!(state(16), PlanState::Ending);
        assert_eq!(state(30), PlanState::Ended);
        let ended = plan_now(&terms, &all, day(120)).unwrap();
        assert!(still_shown(&ended, day(120)));
        assert!(!still_shown(&ended, day(121)));
        assert!(plan_now(&[], &[], day(1)).is_none());
    }

    #[test]
    fn a_term_follows_only_what_runs_now_without_a_gap() {
        let month = |id: &str, from: i64, to: i64| PlanMonth {
            payment_id: id.into(),
            starts_at: day(from),
            ends_at: day(to),
            first_start: day(from),
            month_no: 0,
        };
        let last = |months: &[PlanMonth], now| {
            last_joined(months, day(now)).map(|month| month.payment_id.clone())
        };
        let joined = [month("a", 0, 30), month("b", 30, 60), month("c", 60, 90)];
        assert_eq!(last(&joined, 10).as_deref(), Some("c"));
        assert_eq!(last(&joined, 30).as_deref(), Some("c"));
        assert_eq!(last(&joined, 90), None);
        let gap = [month("a", 0, 30), month("far", 31, 60)];
        assert_eq!(last(&gap, 10).as_deref(), Some("a"));
        assert_eq!(last(&gap, 30), None, "it has not started");
        assert_eq!(last(&[month("far", 31, 60)], 10), None);
        // A long term runs beside a short one; the next waits for both.
        let beside = [month("long", 0, 90), month("short", 5, 35)];
        assert_eq!(last(&beside, 10).as_deref(), Some("long"));
    }

    #[test]
    fn a_later_paid_term_keeps_the_plan_active() {
        let terms = [term("a", 0, 30), term("b", 30, 60)];
        let all = [month("a", 0, 30), month("b", 30, 60)];
        let plan = plan_now(&terms, &all, day(29)).unwrap();
        assert_eq!(plan.state, PlanState::Active);
        assert_eq!(plan.name, "a");
        assert_eq!(plan.next_starts_at, Some(day(30)));
        let plan = plan_now(&terms, &all, day(31)).unwrap();
        assert_eq!(plan.name, "b");
        assert_eq!(plan.next_starts_at, None);
    }
}

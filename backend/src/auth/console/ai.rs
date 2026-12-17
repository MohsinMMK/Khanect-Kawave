//! Console AI (`docs/specs/ai.md`, Console): the Kawave AI service, what
//! shops can buy, payments, reversals and gifts. Any operator reads; every
//! change is super-admin only and follows the Console write pattern
//! (`auth::console::plans`). No route here knows any key.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Duration, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};

use crate::AppState;
use crate::ai::ledger::{self, Allowance};
use crate::ai::plans::{self, Method, OpenRequest, Plan, PlanState, Received, Start, Term};
use crate::ai::{Payer, sells_to};
use crate::auth::console::audit::{Entry, TableAction};
use crate::auth::console::canonical_business_id;
use crate::auth::console::overview::TOTALS_ZONE;
use crate::auth::console::session::ConsoleSession;
use crate::auth::console::shop_actions::{Begun, begin, begin_on, lock_shop_tx};
use crate::db::require_pool;
use crate::domain::plan_limits::ai_questions_by_shop;
use crate::error::AppError;
use crate::ids::new_id;

const MAX_DAILY: i32 = 1_000_000;
const MAX_QUESTIONS: i32 = 1_000_000;

#[derive(Debug, Serialize)]
pub struct ServiceView {
    paused: bool,
    how_to_pay: String,
    daily_questions: i32,
    version: i32,
    kawave_key_set: bool,
    seal_key_set: bool,
    asked_today: i64,
}

#[derive(Debug, Serialize)]
pub struct AiPlanView {
    id: String,
    kind: String,
    name: String,
    questions: i32,
    currency: String,
    price_1: Option<String>,
    price_6: Option<String>,
    price_12: Option<String>,
    offered: bool,
    position: i32,
    version: i32,
}

impl From<Plan> for AiPlanView {
    fn from(plan: Plan) -> Self {
        let text = |price: Option<Decimal>| price.map(|one| plans::money_text(one, &plan.currency));
        Self {
            price_1: text(plan.price_1),
            price_6: text(plan.price_6),
            price_12: text(plan.price_12),
            id: plan.plan_id,
            kind: plan.kind,
            name: plan.name,
            questions: plan.questions,
            currency: plan.currency,
            offered: plan.offered,
            position: plan.position,
            version: plan.version,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct RequestRow {
    id: String,
    business_id: String,
    shop_name: String,
    code: String,
    plan_id: String,
    kind: String,
    plan_name: String,
    months: i32,
    questions: i32,
    amount: String,
    currency: String,
    requested_at: DateTime<Utc>,
}

impl RequestRow {
    fn of(request: OpenRequest, shop_name: String) -> Self {
        Self {
            amount: plans::money_text(request.amount, &request.currency),
            id: request.request_id,
            business_id: request.business_id,
            shop_name,
            code: request.code,
            plan_id: request.plan_id,
            kind: request.kind,
            plan_name: request.plan_name,
            months: request.months,
            questions: request.questions,
            currency: request.currency,
            requested_at: request.requested_at,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum ShopStatus {
    Active,
    Ending,
    Ended,
    OwnKey,
    /// Answers from the questions in its own shop plan.
    Included,
    Waiting,
    None,
}

#[derive(Debug, Serialize)]
pub struct ShopAiRow {
    business_id: String,
    shop_name: String,
    payer: Payer,
    plan_name: Option<String>,
    months: Option<i32>,
    starts_at: Option<DateTime<Utc>>,
    /// The end of the last term paid for.
    ends_at: Option<DateTime<Utc>>,
    left: Option<i64>,
    questions: Option<i32>,
    status: ShopStatus,
}

/// Answered questions, and what they and the failed ones cost Kawave, so far
/// this UTC month. A shop's own key costs Kawave nothing.
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct MonthUse {
    questions: i64,
    cost_micros: i64,
}

#[derive(Debug, Serialize)]
pub struct AiOverview {
    service: ServiceView,
    plans: Vec<AiPlanView>,
    requests: Vec<RequestRow>,
    shops: Vec<ShopAiRow>,
    month: MonthUse,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct AllowanceRow {
    id: String,
    source: String,
    plan_name: Option<String>,
    questions: i32,
    used: i64,
    starts_at: DateTime<Utc>,
    ends_at: DateTime<Utc>,
    payment_id: Option<String>,
    cancelled_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct PaymentRow {
    id: String,
    kind: String,
    plan_id: String,
    plan_name: String,
    months: i32,
    questions: i32,
    amount: String,
    currency: String,
    method: String,
    reference: String,
    received_on: NaiveDate,
    operator_name: String,
    created_at: DateTime<Utc>,
    reverses_payment_id: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct IncludedUse {
    plan_name: String,
    questions: i32,
    used: i64,
}

#[derive(Debug, Serialize)]
pub struct ShopAi {
    payer: Payer,
    /// Plan months follow it. `None` when the shop's records are gone.
    time_zone: Option<String>,
    /// The questions in its shop plan; `None` when it has none.
    included: Option<IncludedUse>,
    allowances: Vec<AllowanceRow>,
    payments: Vec<PaymentRow>,
    request: Option<RequestRow>,
    month: MonthUse,
}

async fn snapshot(pool: &PgPool) -> Result<sqlx::Transaction<'static, sqlx::Postgres>, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}

macro_rules! month_use_sql {
    ($shop:literal) => {
        concat!(
            "SELECT count(*) FILTER (WHERE status = 'answered') AS questions,
                    COALESCE(sum(cost_micros) FILTER (WHERE payer = 'kawave'), 0)::bigint
                        AS cost_micros
             FROM kawave_control.ai_usage
             WHERE ",
            $shop,
            "taken_at >= (SELECT date_trunc('month', clock_timestamp() AT TIME ZONE $1)
                                 AT TIME ZONE $1)"
        )
    };
}

/// Two statements, so that each finds its own index. The moment is a
/// subquery because a bare `clock_timestamp()` is never compared with one.
pub(crate) const MONTH_OF_ALL: &str = month_use_sql!("");
pub(crate) const MONTH_OF_SHOP: &str = month_use_sql!("business_id = $2 AND ");

async fn month_of_all(conn: &mut PgConnection) -> Result<MonthUse, AppError> {
    Ok(sqlx::query_as(MONTH_OF_ALL)
        .bind(TOTALS_ZONE)
        .fetch_one(conn)
        .await?)
}

async fn month_of_shop(conn: &mut PgConnection, business_id: &str) -> Result<MonthUse, AppError> {
    Ok(sqlx::query_as(MONTH_OF_SHOP)
        .bind(TOTALS_ZONE)
        .bind(business_id)
        .fetch_one(conn)
        .await?)
}

async fn shop_names(conn: &mut PgConnection) -> Result<BTreeMap<String, String>, AppError> {
    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT business_id, display_name FROM kawave_control.businesses")
            .fetch_all(conn)
            .await?;
    Ok(rows.into_iter().collect())
}

/// Included questions used in the month that runs now.
fn included_used(all: &[Allowance], now: DateTime<Utc>) -> i64 {
    all.iter()
        .filter(|one| one.is_included() && one.runs_at(now))
        .map(|one| one.used)
        .sum()
}

fn shop_row(
    business_id: &str,
    shop_name: String,
    payer: Payer,
    waiting: bool,
    included: Option<&(String, i32)>,
    all: &[Allowance],
    terms: &[Term],
    now: DateTime<Utc>,
) -> ShopAiRow {
    let plan = plans::plan_now(terms, all, now);
    let running = plan.as_ref().filter(|plan| plan.state != PlanState::Ended);
    let status = match (payer, plan.as_ref().map(|plan| plan.state)) {
        (Payer::OwnKey, _) => ShopStatus::OwnKey,
        (_, Some(PlanState::Active)) => ShopStatus::Active,
        (_, Some(PlanState::Ending)) => ShopStatus::Ending,
        (Payer::Kawave, _) if included.is_some() && !waiting => ShopStatus::Included,
        _ if waiting => ShopStatus::Waiting,
        (_, Some(PlanState::Ended)) => ShopStatus::Ended,
        (_, None) => ShopStatus::None,
    };
    if status == ShopStatus::Included
        && let Some((name, questions)) = included
    {
        return ShopAiRow {
            business_id: business_id.to_string(),
            shop_name,
            payer,
            plan_name: Some(name.clone()),
            months: None,
            starts_at: None,
            ends_at: None,
            left: Some((i64::from(*questions) - included_used(all, now)).max(0)),
            questions: Some(*questions),
            status,
        };
    }
    ShopAiRow {
        business_id: business_id.to_string(),
        shop_name,
        payer,
        left: running.map(|plan| (i64::from(plan.questions) - plan.used).max(0)),
        questions: running.map(|plan| plan.questions),
        ends_at: terms.iter().map(|term| term.ends_at).max(),
        plan_name: plan.as_ref().map(|plan| plan.name.clone()),
        months: plan.as_ref().map(|plan| plan.months),
        starts_at: plan.as_ref().map(|plan| plan.starts_at),
        status,
    }
}

async fn service(state: &AppState, conn: &mut PgConnection) -> Result<ServiceView, AppError> {
    let (paused, how_to_pay, daily_questions, version) = sqlx::query_as(
        "SELECT paused, how_to_pay, daily_questions, version FROM kawave_control.ai_service",
    )
    .fetch_one(&mut *conn)
    .await?;
    Ok(ServiceView {
        paused,
        how_to_pay,
        daily_questions,
        version,
        kawave_key_set: state.ai.kawave_key_set(),
        seal_key_set: state.ai.seal_key_set(),
        asked_today: ledger::asked_today(conn).await?,
    })
}

fn by_shop<T>(rows: Vec<T>, id: impl Fn(&T) -> &str) -> BTreeMap<String, Vec<T>> {
    let mut grouped: BTreeMap<String, Vec<T>> = BTreeMap::new();
    for row in rows {
        grouped.entry(id(&row).to_string()).or_default().push(row);
    }
    grouped
}

pub async fn overview(state: &AppState) -> Result<AiOverview, AppError> {
    let mut tx = snapshot(require_pool(&state.control)?).await?;
    let now = ledger::db_now(&mut tx).await?;
    let names = shop_names(&mut tx).await?;
    let name_of = |id: &str| names.get(id).cloned().unwrap_or_else(|| id.to_string());
    let payers: BTreeMap<String, String> =
        sqlx::query_as("SELECT business_id, payer FROM kawave_control.ai_settings")
            .fetch_all(&mut *tx)
            .await?
            .into_iter()
            .filter(|(id, _): &(String, String)| sells_to(id))
            .collect();
    let allowances = by_shop(ledger::every_allowance(&mut tx, now).await?, |one| {
        &one.business_id
    });
    let included: BTreeMap<String, (String, i32)> = ai_questions_by_shop(&mut tx)
        .await?
        .into_iter()
        .map(|(id, name, questions)| (id, (name, questions)))
        .collect();
    let terms = by_shop(plans::every_term(&mut tx).await?, |one| &one.business_id);
    let requests: Vec<RequestRow> = plans::every_open_request(&mut tx)
        .await?
        .into_iter()
        .filter(|request| sells_to(&request.business_id))
        .map(|request| {
            let shop_name = name_of(&request.business_id);
            RequestRow::of(request, shop_name)
        })
        .collect();
    // A shop that uses, used or asked for AI; one that only saved limits
    // has nothing to show.
    let ids: BTreeSet<&str> = payers
        .iter()
        .filter(|(_, payer)| payer.as_str() != "off")
        .map(|(id, _)| id.as_str())
        .chain(
            allowances
                .keys()
                .map(String::as_str)
                .filter(|id| sells_to(id)),
        )
        .chain(requests.iter().map(|one| one.business_id.as_str()))
        .collect();
    let mut shops: Vec<ShopAiRow> = ids
        .into_iter()
        .map(|id| {
            shop_row(
                id,
                name_of(id),
                Payer::stored(payers.get(id).map_or("off", String::as_str)),
                requests.iter().any(|one| one.business_id == id),
                included.get(id),
                allowances.get(id).map_or(&[][..], Vec::as_slice),
                terms.get(id).map_or(&[][..], Vec::as_slice),
                now,
            )
        })
        .collect();
    shops.sort_by_key(|shop| (shop.shop_name.to_lowercase(), shop.business_id.clone()));
    Ok(AiOverview {
        service: service(state, &mut tx).await?,
        plans: plans::list(&mut tx)
            .await?
            .into_iter()
            .map(AiPlanView::from)
            .collect(),
        requests,
        shops,
        month: month_of_all(&mut tx).await?,
    })
}

#[derive(sqlx::FromRow)]
struct StoredPayment {
    payment_id: String,
    kind: String,
    plan_id: String,
    plan_name: String,
    months: i32,
    questions: i32,
    amount: Decimal,
    currency: String,
    method: String,
    reference: String,
    received_on: NaiveDate,
    operator_name: String,
    created_at: DateTime<Utc>,
    reverses_payment_id: Option<String>,
}

/// What `business_time_zone()` gives a shop without settings.
const UNSET_TIME_ZONE: &str = "Asia/Qatar";

async fn time_zone(conn: &mut PgConnection, schema: &str) -> Result<Option<String>, AppError> {
    crate::tenancy::validate_tenant_schema(schema)?;
    let there: bool = sqlx::query_scalar("SELECT to_regclass($1) IS NOT NULL")
        .bind(format!("\"{schema}\".shop_settings"))
        .fetch_one(&mut *conn)
        .await?;
    if !there {
        return Ok(None);
    }
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT time_zone FROM \"{schema}\".shop_settings WHERE id = 1"
    )))
    .fetch_optional(conn)
    .await?)
}

/// One shop's AI, newest first.
pub async fn shop(state: &AppState, raw_business_id: &str) -> Result<ShopAi, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let mut tx = snapshot(require_pool(&state.control)?).await?;
    let (shop_name, schema): (String, String) = sqlx::query_as(
        "SELECT display_name, schema_name FROM kawave_control.businesses WHERE business_id = $1",
    )
    .bind(&business_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Shop not found."))?;
    let mut allowances: Vec<AllowanceRow> = sqlx::query_as(
        "SELECT a.allowance_id AS id, a.source, p.plan_name, a.questions,
                (SELECT count(*) FROM kawave_control.ai_usage u
                  WHERE u.allowance_id = a.allowance_id
                    AND u.status IN ('held', 'answered')) AS used,
                a.starts_at, a.ends_at, a.payment_id, a.cancelled_at
         FROM kawave_control.ai_allowances a
         LEFT JOIN kawave_control.ai_payments p ON p.payment_id = a.payment_id
         WHERE a.business_id = $1
         ORDER BY a.starts_at DESC, a.allowance_id DESC",
    )
    .bind(&business_id)
    .fetch_all(&mut *tx)
    .await?;
    let payments: Vec<StoredPayment> = sqlx::query_as(
        "SELECT p.payment_id, p.kind, p.plan_id, p.plan_name, p.months, p.questions, p.amount,
                p.currency, p.method, p.reference, p.received_on,
                COALESCE(NULLIF(btrim(o.display_name), ''), o.email_normalized) AS operator_name,
                p.created_at, p.reverses_payment_id
         FROM kawave_control.ai_payments p
         JOIN kawave_control.console_operators o ON o.operator_id = p.operator_id
         WHERE p.business_id = $1
         ORDER BY p.created_at DESC, p.payment_id DESC",
    )
    .bind(&business_id)
    .fetch_all(&mut *tx)
    .await?;
    let settings = ledger::read_settings(&mut tx, &business_id).await?;
    let now = ledger::db_now(&mut tx).await?;
    let mut used = 0;
    let plan = ledger::plan_with_questions(&mut tx, &business_id).await?;
    if plan.is_none() {
        // The plan that included this month's is gone, and they with it.
        allowances.retain(|one| one.source != "included" || one.ends_at <= now);
    }
    for month in allowances
        .iter_mut()
        .filter(|one| one.source == "included" && one.starts_at <= now && now < one.ends_at)
    {
        used += month.used;
        // The stored number waits for the next question; the plan's counts.
        if let Some(plan) = &plan {
            month.questions = plan.ai_questions_per_month;
        }
    }
    Ok(ShopAi {
        included: plan.map(|plan| IncludedUse {
            questions: plan.ai_questions_per_month,
            plan_name: plan.name,
            used,
        }),
        payer: Payer::stored(&settings.payer),
        time_zone: time_zone(&mut tx, &schema).await?,
        allowances,
        payments: payments
            .into_iter()
            .map(|one| PaymentRow {
                amount: plans::money_text(one.amount, &one.currency),
                id: one.payment_id,
                kind: one.kind,
                plan_id: one.plan_id,
                plan_name: one.plan_name,
                months: one.months,
                questions: one.questions,
                currency: one.currency,
                method: one.method,
                reference: one.reference,
                received_on: one.received_on,
                operator_name: one.operator_name,
                created_at: one.created_at,
                reverses_payment_id: one.reverses_payment_id,
            })
            .collect(),
        request: plans::open_request(&mut tx, &business_id)
            .await?
            .map(|request| RequestRow::of(request, shop_name)),
        month: month_of_shop(&mut tx, &business_id).await?,
    })
}

#[derive(Debug, Clone)]
pub struct ServiceWrite {
    pub paused: bool,
    pub how_to_pay: String,
    pub daily_questions: i32,
    pub expected_version: i32,
}

pub async fn set_service(
    state: &AppState,
    session: &ConsoleSession,
    write: &ServiceWrite,
    action: &TableAction,
) -> Result<Value, AppError> {
    let how_to_pay = write.how_to_pay.trim();
    if how_to_pay.chars().count() > 2000 || how_to_pay.chars().any(|c| c.is_control() && c != '\n')
    {
        return Err(AppError::validation(
            "Keep the text on how to pay under 2000 characters.",
        ));
    }
    if !(0..=MAX_DAILY).contains(&write.daily_questions) {
        return Err(AppError::validation(
            "Questions a day is a whole number from 0 to 1000000.",
        ));
    }
    let mut tx = match begin(
        state,
        session,
        "ai",
        &action.idempotency_key,
        "ai.service_update",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let (paused, before_text, daily, version): (bool, String, i32, i32) = sqlx::query_as(
        "SELECT paused, how_to_pay, daily_questions, version
         FROM kawave_control.ai_service FOR UPDATE",
    )
    .fetch_one(&mut *tx)
    .await?;
    if version != write.expected_version {
        return Err(AppError::version_conflict(version));
    }
    sqlx::query(
        "UPDATE kawave_control.ai_service
         SET paused = $1, how_to_pay = $2, daily_questions = $3, version = version + 1,
             updated_at = clock_timestamp()",
    )
    .bind(write.paused)
    .bind(how_to_pay)
    .bind(write.daily_questions)
    .execute(&mut *tx)
    .await?;
    let response = json!({
        "paused": write.paused,
        "how_to_pay": how_to_pay,
        "daily_questions": write.daily_questions,
        "version": version + 1,
    });
    Entry::by(session, "ai.service_update")
        .target("ai_service", "ai")
        .reason(&action.reason)
        .before(json!({ "paused": paused, "how_to_pay": before_text, "daily_questions": daily }))
        .after(response.clone())
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanKind {
    Plan,
    Extra,
}

impl PlanKind {
    fn as_str(self) -> &'static str {
        match self {
            PlanKind::Plan => "plan",
            PlanKind::Extra => "extra",
        }
    }
}

/// A plan or pack as the Console writes it.
#[derive(Debug, Clone, Deserialize)]
pub struct AiPlanWrite {
    pub kind: PlanKind,
    pub name: String,
    pub questions: i32,
    pub currency: String,
    pub price_1: Option<String>,
    pub price_6: Option<String>,
    pub price_12: Option<String>,
    pub offered: bool,
    pub position: i32,
}

struct CheckedPlan {
    name: String,
    prices: [Option<Decimal>; 3],
}

/// An amount above zero with the currency's decimals at most.
fn amount(raw: &str, currency: &str) -> Result<Decimal, AppError> {
    let places = plans::money_places(currency);
    crate::money::parse_decimal_scale(raw.trim(), places)
        .ok()
        .filter(|value| *value > Decimal::ZERO && *value < Decimal::from(1_000_000_000_i64))
        .ok_or_else(|| {
            AppError::validation(format!(
                "An amount in {currency} is above zero, with {places} decimals at most."
            ))
        })
}

fn known_currency(currency: &str) -> Result<(), AppError> {
    if crate::locale::countries()
        .iter()
        .any(|country| country.currency == currency)
    {
        Ok(())
    } else {
        Err(AppError::validation("Choose a currency from the list."))
    }
}

fn checked(write: &AiPlanWrite) -> Result<CheckedPlan, AppError> {
    let name = write.name.trim();
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err(AppError::validation("Give it a short name."));
    }
    if !(1..=MAX_QUESTIONS).contains(&write.questions) {
        return Err(AppError::validation(
            "Questions is a whole number from 1 to 1000000.",
        ));
    }
    if !(0..=10_000).contains(&write.position) {
        return Err(AppError::validation(
            "Position is a whole number from 0 to 10000.",
        ));
    }
    known_currency(&write.currency)?;
    let price = |raw: &Option<String>| {
        raw.as_deref()
            .map(|raw| amount(raw, &write.currency))
            .transpose()
    };
    let prices = [
        price(&write.price_1)?,
        price(&write.price_6)?,
        price(&write.price_12)?,
    ];
    if write.kind == PlanKind::Extra && (prices[1].is_some() || prices[2].is_some()) {
        return Err(AppError::validation("Extra questions have one price."));
    }
    if write.offered && prices.iter().all(Option::is_none) {
        return Err(AppError::validation(
            "Set a price before owners can choose it.",
        ));
    }
    Ok(CheckedPlan {
        name: name.to_string(),
        prices,
    })
}

fn name_taken(error: sqlx::Error) -> AppError {
    match &error {
        sqlx::Error::Database(db) if db.constraint() == Some("ai_plans_name_key") => {
            AppError::conflict("Another plan has this name.")
        }
        _ => AppError::from(error),
    }
}

async fn plan_json(conn: &mut PgConnection, plan_id: &str) -> Result<Value, AppError> {
    let plan = plans::lock_plan(conn, plan_id)
        .await?
        .ok_or_else(|| AppError::not_found("Plan not found."))?;
    serde_json::to_value(AiPlanView::from(plan)).map_err(|_| AppError::internal())
}

pub async fn create_plan(
    state: &AppState,
    session: &ConsoleSession,
    write: &AiPlanWrite,
    action: &TableAction,
) -> Result<Value, AppError> {
    let plan = checked(write)?;
    let mut tx = match begin(
        state,
        session,
        "ai_plans",
        &action.idempotency_key,
        "ai.plan_create",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let plan_id = new_id();
    sqlx::query(
        "INSERT INTO kawave_control.ai_plans
             (plan_id, kind, name, questions, currency, price_1, price_6, price_12, offered,
              position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(&plan_id)
    .bind(write.kind.as_str())
    .bind(&plan.name)
    .bind(write.questions)
    .bind(&write.currency)
    .bind(plan.prices[0])
    .bind(plan.prices[1])
    .bind(plan.prices[2])
    .bind(write.offered)
    .bind(write.position)
    .execute(&mut *tx)
    .await
    .map_err(name_taken)?;
    let response = plan_json(&mut tx, &plan_id).await?;
    Entry::by(session, "ai.plan_create")
        .target("ai_plans", "ai_plans")
        .reason(&action.reason)
        .after(response.clone())
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Change what is sold from now on. Payments, requests and questions given
/// keep their own copy.
pub async fn update_plan(
    state: &AppState,
    session: &ConsoleSession,
    plan_id: &str,
    write: &AiPlanWrite,
    expected_version: i32,
    action: &TableAction,
) -> Result<Value, AppError> {
    let plan = checked(write)?;
    let mut tx = match begin(
        state,
        session,
        plan_id,
        &action.idempotency_key,
        "ai.plan_update",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let before = plans::lock_plan(&mut tx, plan_id)
        .await?
        .ok_or_else(|| AppError::not_found("Plan not found."))?;
    if before.version != expected_version {
        return Err(AppError::version_conflict(before.version));
    }
    if before.kind != write.kind.as_str() {
        return Err(AppError::validation(
            "A plan cannot become extra questions, or the other way. Add a new one.",
        ));
    }
    let before =
        serde_json::to_value(AiPlanView::from(before)).map_err(|_| AppError::internal())?;
    sqlx::query(
        "UPDATE kawave_control.ai_plans
         SET name = $2, questions = $3, currency = $4, price_1 = $5, price_6 = $6, price_12 = $7,
             offered = $8, position = $9, version = version + 1, updated_at = clock_timestamp()
         WHERE plan_id = $1",
    )
    .bind(plan_id)
    .bind(&plan.name)
    .bind(write.questions)
    .bind(&write.currency)
    .bind(plan.prices[0])
    .bind(plan.prices[1])
    .bind(plan.prices[2])
    .bind(write.offered)
    .bind(write.position)
    .execute(&mut *tx)
    .await
    .map_err(name_taken)?;
    let response = plan_json(&mut tx, plan_id).await?;
    Entry::by(session, "ai.plan_update")
        .target("ai_plan", plan_id)
        .reason(&action.reason)
        .before(before)
        .after(response.clone())
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct PaymentWrite {
    pub(crate) plan_id: String,
    pub(crate) months: i32,
    pub(crate) amount: String,
    pub(crate) currency: String,
    pub(crate) method: Method,
    pub(crate) reference: String,
    pub(crate) received_on: NaiveDate,
    pub(crate) request_id: Option<String>,
    pub(crate) start: Start,
}

fn closed_shop() -> AppError {
    AppError::conflict("This shop is closed.")
}

/// Record money received. Runs on the shop's own pinned connection, because
/// its months are counted in its time zone.
pub(crate) async fn record_payment(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    write: &PaymentWrite,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    known_currency(&write.currency)?;
    let paid = amount(&write.amount, &write.currency)?;
    let reference = write.reference.trim();
    if reference.chars().count() > 120 || reference.chars().any(char::is_control) {
        return Err(AppError::validation("Keep the reference short."));
    }
    // The operator's today can be a day ahead of UTC.
    if write.received_on > Utc::now().date_naive() + Duration::days(1) {
        return Err(AppError::validation("The date cannot be in the future."));
    }
    let lease = crate::tenancy::resolve_registered_business(state, &business_id).await?;
    let mut tx = match begin_on(
        state,
        lease.pool(),
        session,
        &business_id,
        &action.idempotency_key,
        "ai.payment_record",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    if lock_shop_tx(&mut tx, &business_id).await?.closed {
        return Err(closed_shop());
    }
    let given = plans::record_payment(
        &mut tx,
        &business_id,
        &session.operator.operator_id,
        &Received {
            plan_id: &write.plan_id,
            months: write.months,
            amount: paid,
            currency: &write.currency,
            method: write.method,
            reference,
            received_on: write.received_on,
            request_id: write.request_id.as_deref(),
            start: write.start,
        },
    )
    .await?;
    let response = serde_json::to_value(&given).map_err(|_| AppError::internal())?;
    Entry::by(session, "ai.payment_record")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .after(json!({
            "payment_id": given.payment_id,
            "plan_id": write.plan_id,
            "months": write.months,
            "amount": plans::money_text(paid, &write.currency),
            "currency": write.currency,
            "method": write.method,
            "reference": reference,
            "received_on": write.received_on,
            "request_id": write.request_id,
            "starts_at": given.starts_at,
            "ends_at": given.ends_at,
        }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Runs on the control pool, so a closed shop's payment can be corrected
/// too. The answer says which paid plans moved forward, with their dates.
pub(crate) async fn reverse_payment(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    payment_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let mut tx = match begin(
        state,
        session,
        payment_id,
        &action.idempotency_key,
        "ai.payment_reverse",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    lock_shop_tx(&mut tx, &business_id).await?;
    let schema: String = sqlx::query_scalar(
        "SELECT schema_name FROM kawave_control.businesses WHERE business_id = $1",
    )
    .bind(&business_id)
    .fetch_one(&mut *tx)
    .await?;
    let zone = time_zone(&mut tx, &schema)
        .await?
        .unwrap_or_else(|| UNSET_TIME_ZONE.to_owned());
    let reversed = plans::reverse_payment(
        &mut tx,
        &business_id,
        &session.operator.operator_id,
        payment_id,
        &zone,
    )
    .await?;
    let response = serde_json::to_value(&reversed).map_err(|_| AppError::internal())?;
    Entry::by(session, "ai.payment_reverse")
        .target("ai_payment", payment_id)
        .business(&business_id)
        .reason(&action.reason)
        .after(response.clone())
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

pub(crate) async fn gift(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    questions: i32,
    days: i32,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    if !(1..=plans::MAX_GIFT_QUESTIONS).contains(&questions)
        || !(1..=plans::MAX_GIFT_DAYS).contains(&days)
    {
        return Err(AppError::validation(
            "Give 1 to 100000 questions for 1 to 366 days.",
        ));
    }
    let mut tx = match begin(
        state,
        session,
        &business_id,
        &action.idempotency_key,
        "ai.gift",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    if lock_shop_tx(&mut tx, &business_id).await?.closed {
        return Err(closed_shop());
    }
    let (allowance_id, ends_at) = plans::give(
        &mut tx,
        &business_id,
        &session.operator.operator_id,
        questions,
        days,
    )
    .await?;
    let response = json!({ "id": allowance_id, "questions": questions, "ends_at": ends_at });
    Entry::by(session, "ai.gift")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .after(response.clone())
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

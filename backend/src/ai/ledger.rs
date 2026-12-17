//! The question ledger (`docs/specs/ai.md`, The ledger): who pays, which
//! allowance a question takes from, and one `ai_usage` row per attempt,
//! `held` and then once `answered` or `released`.
//!
//! Lock order everywhere: the chat row (the caller's), the shop's
//! `ai_settings` row, then plan, payment, allowance and usage rows. A question
//! on Kawave's key locks the one `ai_service` row last, right before its own
//! usage row: the daily ceiling is exact across shops, and a question that is
//! refused holds up nobody.

use std::collections::HashMap;

use chrono::{DateTime, Duration, Utc};
use serde::Serialize;
use serde_json::json;
use sqlx::{PgConnection, PgPool};
use tokio::sync::OwnedSemaphorePermit;

use super::{AiConfig, Payer, Provider, Refusal, SecretKey, StopCode, keys};
use crate::auth::console::overview::TOTALS_ZONE;
use crate::domain::plan_limits::{self, PlanInForce};
use crate::error::AppError;

const HELD_PER_PERSON: i64 = 2;
const HELD_PER_SHOP: i64 = 3;
const TAKEN_PER_PERSON: i64 = 30;
const TAKEN_WINDOW_MINUTES: i32 = 10;
/// A row held for longer has nobody answering it: an answer is cut off at
/// 2 minutes.
const HELD_MINUTES: i32 = 5;

/// The shop a connection belongs to, from the schema it is pinned to.
/// `None` for a shop that cannot be named or a database without the AI
/// tables; that shop has no AI.
pub(crate) async fn shop_key(conn: &mut PgConnection) -> Result<Option<String>, AppError> {
    let ready: bool =
        sqlx::query_scalar("SELECT to_regclass('kawave_control.ai_settings') IS NOT NULL")
            .fetch_one(&mut *conn)
            .await?;
    if !ready {
        return Ok(None);
    }
    Ok(sqlx::query_scalar(
        "SELECT CASE WHEN current_schema() = 'public'
                THEN (SELECT business_id FROM kawave_control.legacy_business
                       WHERE schema_name = 'public')
                ELSE (SELECT business_id FROM kawave_control.businesses
                       WHERE schema_name = current_schema())
                END",
    )
    .fetch_one(conn)
    .await?)
}

/// A shop's saved choices; the defaults when it has no row.
#[derive(Debug, Clone, sqlx::FromRow)]
pub(crate) struct SavedSettings {
    pub(crate) payer: String,
    pub(crate) person_limit: Option<i32>,
    pub(crate) month_limit: Option<i32>,
    pub(crate) version: i32,
}

impl Default for SavedSettings {
    fn default() -> Self {
        Self {
            payer: Payer::Off.as_str().to_string(),
            person_limit: None,
            month_limit: None,
            version: 1,
        }
    }
}

/// The only place that decides who pays for one person's question, so a
/// payer that belongs to one person can be added here.
pub(crate) fn resolve_payer(shop: &SavedSettings, _person_id: &str) -> Payer {
    Payer::stored(&shop.payer)
}

pub(crate) async fn read_settings(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<SavedSettings, AppError> {
    Ok(sqlx::query_as(
        "SELECT payer, person_limit, month_limit, version
         FROM kawave_control.ai_settings WHERE business_id = $1",
    )
    .bind(business_id)
    .fetch_optional(conn)
    .await?
    .unwrap_or_default())
}

/// The shop's settings row, made if needed and locked for a change.
pub(crate) async fn lock_settings(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<SavedSettings, AppError> {
    sqlx::query(
        "INSERT INTO kawave_control.ai_settings (business_id) VALUES ($1)
         ON CONFLICT (business_id) DO NOTHING",
    )
    .bind(business_id)
    .execute(&mut *conn)
    .await?;
    Ok(sqlx::query_as(
        "SELECT payer, person_limit, month_limit, version
         FROM kawave_control.ai_settings WHERE business_id = $1 FOR UPDATE",
    )
    .bind(business_id)
    .fetch_one(conn)
    .await?)
}

/// A number of questions with a start and an end, and how many are used:
/// answered or being answered now.
#[derive(Debug, Clone, PartialEq, Eq, sqlx::FromRow)]
pub(crate) struct Allowance {
    pub(crate) allowance_id: String,
    pub(crate) business_id: String,
    pub(crate) source: String,
    pub(crate) questions: i32,
    pub(crate) starts_at: DateTime<Utc>,
    pub(crate) ends_at: DateTime<Utc>,
    pub(crate) payment_id: Option<String>,
    pub(crate) cancelled_at: Option<DateTime<Utc>>,
    pub(crate) used: i64,
    /// When the shop's plan gives new questions; only for the month of
    /// included ones.
    #[sqlx(default)]
    pub(crate) renews_at: Option<DateTime<Utc>>,
}

impl Allowance {
    pub(crate) fn is_plan(&self) -> bool {
        self.source == "plan"
    }

    pub(crate) fn is_included(&self) -> bool {
        self.source == "included"
    }

    pub(crate) fn runs_at(&self, now: DateTime<Utc>) -> bool {
        self.cancelled_at.is_none() && self.starts_at <= now && now < self.ends_at
    }

    pub(crate) fn left(&self) -> i64 {
        (i64::from(self.questions) - self.used).max(0)
    }

    /// Questions in the shop's plan first, then a paid AI plan, then gifts,
    /// then extra questions; the soonest end first.
    fn order(&self) -> (u8, DateTime<Utc>, &str) {
        let source = match self.source.as_str() {
            "included" => 0,
            "plan" => 1,
            "gift" => 2,
            _ => 3,
        };
        (source, self.ends_at, &self.allowance_id)
    }
}

/// Allowances with their use counted where `$counted` is true; elsewhere it
/// reads 0.
macro_rules! allowance_select {
    ($counted:literal) => {
        concat!(
            "SELECT a.allowance_id, a.business_id, a.source, a.questions, a.starts_at, a.ends_at,
                    a.payment_id, a.cancelled_at,
                    CASE WHEN ",
            $counted,
            " THEN (SELECT count(*) FROM kawave_control.ai_usage u
                     WHERE u.allowance_id = a.allowance_id
                       AND u.status IN ('held', 'answered'))
                    ELSE 0 END AS used
             FROM kawave_control.ai_allowances a"
        )
    };
}

/// The shop's plan now, when it includes AI questions.
pub(crate) async fn plan_with_questions(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<Option<PlanInForce>, AppError> {
    if !super::sells_to(business_id) {
        return Ok(None);
    }
    Ok(plan_limits::plan_in_force(conn, business_id)
        .await?
        .filter(|plan| plan.ai_questions_per_month > 0))
}

/// This month's questions in the shop's plan (`docs/specs/ai.md`, Questions
/// in the shop's plan), or `None` when its plan has none. The plan in force
/// gives the number; the stored row only counts what is used, and has no id
/// until the first question is taken. The connection is the shop's.
async fn included(
    conn: &mut PgConnection,
    business_id: &str,
    now: DateTime<Utc>,
) -> Result<Option<Allowance>, AppError> {
    let Some(plan) = plan_with_questions(conn, business_id).await? else {
        return Ok(None);
    };
    let month = calendar_month(conn, now).await?;
    // The row of this month has its middle in it, also after the shop moved
    // to another time zone: a move never gives a second month.
    let row: Option<Allowance> = sqlx::query_as(concat!(
        allowance_select!("true"),
        " WHERE a.business_id = $1 AND a.source = 'included' AND a.ends_at > $2
            AND a.starts_at + (a.ends_at - a.starts_at) / 2 >= $2
            AND a.starts_at + (a.ends_at - a.starts_at) / 2 < $3
          ORDER BY a.starts_at LIMIT 1"
    ))
    .bind(business_id)
    .bind(month.starts_at)
    .bind(month.ends_at)
    .fetch_optional(&mut *conn)
    .await?;
    // A trial that ends this month leaves the shop on the default plan.
    let trial_ends = plan
        .trial_ends_at
        .is_some_and(|ends| !plan.trial_ended && ends <= month.ends_at);
    let renews = !trial_ends || plan_limits::default_ai_questions(conn).await? > 0;
    Ok(Some(Allowance {
        allowance_id: row
            .as_ref()
            .map_or_else(String::new, |row| row.allowance_id.clone()),
        business_id: business_id.to_owned(),
        source: "included".to_owned(),
        questions: plan.ai_questions_per_month,
        starts_at: month.starts_at,
        ends_at: month.ends_at,
        payment_id: None,
        cancelled_at: None,
        used: row.map_or(0, |row| row.used),
        renews_at: renews.then_some(month.ends_at),
    }))
}

/// The stored row of this month's included questions, made or brought up to
/// the plan's number. The caller holds the shop's settings row, so the first
/// two questions of a month never make two.
async fn store_included(conn: &mut PgConnection, month: &Allowance) -> Result<String, AppError> {
    if !month.allowance_id.is_empty() {
        sqlx::query(
            "UPDATE kawave_control.ai_allowances SET questions = $2
             WHERE allowance_id = $1 AND questions <> $2",
        )
        .bind(&month.allowance_id)
        .bind(month.questions)
        .execute(conn)
        .await?;
        return Ok(month.allowance_id.clone());
    }
    let id = crate::ids::new_id();
    sqlx::query(
        "INSERT INTO kawave_control.ai_allowances
             (allowance_id, business_id, source, questions, starts_at, ends_at)
         VALUES ($1, $2, 'included', $3, $4, $5)",
    )
    .bind(&id)
    .bind(&month.business_id)
    .bind(month.questions)
    .bind(month.starts_at)
    .bind(month.ends_at)
    .execute(conn)
    .await?;
    Ok(id)
}

/// Every allowance of one shop, past ones too, for the owner's page, with
/// this month's included questions. Past months of those are left out.
pub(crate) async fn allowances(
    conn: &mut PgConnection,
    business_id: &str,
    now: DateTime<Utc>,
) -> Result<Vec<Allowance>, AppError> {
    let mut all: Vec<Allowance> = sqlx::query_as(concat!(
        allowance_select!("true"),
        " WHERE a.business_id = $1 AND a.source <> 'included'
          ORDER BY a.starts_at, a.allowance_id"
    ))
    .bind(business_id)
    .fetch_all(&mut *conn)
    .await?;
    all.extend(included(conn, business_id, now).await?);
    Ok(all)
}

/// The allowances a question can still take from, now or later: not
/// cancelled and not ended. Years of past months are never counted again.
async fn live_allowances(
    conn: &mut PgConnection,
    business_id: &str,
    now: DateTime<Utc>,
) -> Result<Vec<Allowance>, AppError> {
    let mut all: Vec<Allowance> = sqlx::query_as(concat!(
        allowance_select!("true"),
        " WHERE a.business_id = $1 AND a.source <> 'included' AND a.cancelled_at IS NULL
            AND a.ends_at > $2
          ORDER BY a.starts_at, a.allowance_id"
    ))
    .bind(business_id)
    .bind(now)
    .fetch_all(&mut *conn)
    .await?;
    all.extend(included(conn, business_id, now).await?);
    Ok(all)
}

/// Whether the shop ever paid for or was given questions, reversed ones too.
/// Those its plan included are not an AI plan that can end.
async fn ever_had(conn: &mut PgConnection, business_id: &str) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM kawave_control.ai_allowances
                         WHERE business_id = $1 AND source <> 'included')",
    )
    .bind(business_id)
    .fetch_one(conn)
    .await?)
}

/// Every shop's allowances as stored, for the Console's list: a month of
/// included questions has the number it had when one was last taken. Use is
/// counted for those that run at `now`; the others read 0.
pub(crate) async fn every_allowance(
    conn: &mut PgConnection,
    now: DateTime<Utc>,
) -> Result<Vec<Allowance>, AppError> {
    Ok(sqlx::query_as(concat!(
        allowance_select!("a.cancelled_at IS NULL AND a.starts_at <= $1 AND a.ends_at > $1"),
        " ORDER BY a.starts_at, a.allowance_id"
    ))
    .bind(now)
    .fetch_all(conn)
    .await?)
}

/// What a shop on Kawave AI may do with its next question.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Next<'a> {
    /// Take from this allowance.
    Use(&'a Allowance),
    /// Nothing runs now.
    NoneRuns {
        next_start: Option<DateTime<Utc>>,
    },
    UsedUp {
        next_start: Option<DateTime<Utc>>,
    },
}

fn next_start(all: &[Allowance], now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    all.iter()
        .filter(|one| one.cancelled_at.is_none() && one.starts_at > now)
        .map(|one| one.starts_at)
        .chain(all.iter().filter_map(|one| one.renews_at))
        .min()
}

pub(crate) fn next_question(all: &[Allowance], now: DateTime<Utc>) -> Next<'_> {
    let mut running: Vec<&Allowance> = all.iter().filter(|one| one.runs_at(now)).collect();
    if running.is_empty() {
        return Next::NoneRuns {
            next_start: next_start(all, now),
        };
    }
    running.sort_by(|a, b| a.order().cmp(&b.order()));
    match running.iter().find(|one| one.left() > 0) {
        Some(one) => Next::Use(one),
        None => Next::UsedUp {
            next_start: next_start(all, now),
        },
    }
}

/// The plan month in use: the running one that ends soonest with questions
/// left, or the soonest when all are used.
pub(crate) fn plan_month(all: &[Allowance], now: DateTime<Utc>) -> Option<&Allowance> {
    let mut running: Vec<&Allowance> = all
        .iter()
        .filter(|one| one.is_plan() && one.runs_at(now))
        .collect();
    running.sort_by(|a, b| a.order().cmp(&b.order()));
    running
        .iter()
        .find(|one| one.left() > 0)
        .or_else(|| running.first())
        .copied()
}

/// Every question left now, and how many the running allowances gave.
pub(crate) fn left_of(all: &[Allowance], now: DateTime<Utc>) -> (i64, i64) {
    all.iter()
        .filter(|one| one.runs_at(now))
        .fold((0, 0), |(left, given), one| {
            (left + one.left(), given + i64::from(one.questions))
        })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, sqlx::FromRow)]
pub(crate) struct Period {
    pub(crate) starts_at: DateTime<Utc>,
    pub(crate) ends_at: DateTime<Utc>,
}

/// The calendar month in the shop's time zone. The connection is the shop's.
pub(crate) async fn calendar_month(
    conn: &mut PgConnection,
    now: DateTime<Utc>,
) -> Result<Period, AppError> {
    Ok(sqlx::query_as(
        "SELECT month AT TIME ZONE zone AS starts_at,
                (month + interval '1 month') AT TIME ZONE zone AS ends_at
         FROM (SELECT date_trunc('month', $1::timestamptz AT TIME ZONE zone) AS month, zone
               FROM (SELECT business_time_zone() AS zone) shop) span",
    )
    .bind(now)
    .fetch_one(conn)
    .await?)
}

/// The period limits and use are counted in: the running plan month on
/// Kawave AI, otherwise the calendar month.
pub(crate) async fn period(
    conn: &mut PgConnection,
    payer: Payer,
    all: &[Allowance],
    now: DateTime<Utc>,
) -> Result<Period, AppError> {
    if payer == Payer::Kawave
        && let Some(month) = plan_month(all, now)
    {
        return Ok(Period {
            starts_at: month.starts_at,
            ends_at: month.ends_at,
        });
    }
    calendar_month(conn, now).await
}

pub(crate) async fn db_now(conn: &mut PgConnection) -> Result<DateTime<Utc>, AppError> {
    Ok(sqlx::query_scalar("SELECT clock_timestamp()")
        .fetch_one(conn)
        .await?)
}

/// Who asks what, with ids from the shop's own schema.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Asker<'a> {
    pub(crate) user_id: &'a str,
    pub(crate) is_owner: bool,
    pub(crate) agent_id: &'a str,
    pub(crate) chat_id: &'a str,
    pub(crate) question_id: &'a str,
}

/// What a taken question is answered with. It never changes for that
/// question, and nothing falls back from one payer to the other.
#[derive(Debug, Clone)]
pub(crate) struct Access {
    pub(crate) payer: Payer,
    pub(crate) provider: Provider,
    pub(crate) model: String,
    pub(crate) key: SecretKey,
}

/// One taken question, to be finished or released once.
#[derive(Debug, Clone)]
pub(crate) struct Held {
    pub(crate) id: String,
    pub(crate) access: Access,
}

/// What an attempt used. A figure the provider did not report is `None`.
#[derive(Debug, Clone, Default)]
pub(crate) struct Spent {
    pub(crate) lookups: Vec<String>,
    pub(crate) tokens_in: Option<i64>,
    pub(crate) tokens_cached: Option<i64>,
    pub(crate) tokens_out: Option<i64>,
    pub(crate) cost_micros: Option<i64>,
}

async fn count_between(
    conn: &mut PgConnection,
    business_id: &str,
    payer: Payer,
    person_id: Option<&str>,
    period: Period,
) -> Result<i64, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.ai_usage
         WHERE business_id = $1 AND payer = $2 AND ($3::text IS NULL OR person_id = $3)
           AND status IN ('held', 'answered') AND taken_at >= $4 AND taken_at < $5",
    )
    .bind(business_id)
    .bind(payer.as_str())
    .bind(person_id)
    .bind(period.starts_at)
    .bind(period.ends_at)
    .fetch_one(conn)
    .await?)
}

/// The moment is a subquery: an index is never compared with a bare
/// `clock_timestamp()`.
pub(crate) const ASKED_TODAY: &str = "SELECT count(*) FROM kawave_control.ai_usage
     WHERE payer = 'kawave'
       AND taken_at >= (SELECT date_trunc('day', clock_timestamp() AT TIME ZONE $1)
                               AT TIME ZONE $1)";

/// Questions taken today on Kawave's key by every shop, whatever became of
/// them.
pub(crate) async fn asked_today(conn: &mut PgConnection) -> Result<i64, AppError> {
    Ok(sqlx::query_scalar(ASKED_TODAY)
        .bind(TOTALS_ZONE)
        .fetch_one(conn)
        .await?)
}

/// Take one question inside the caller's shop transaction, which already
/// holds the chat row lock and writes the question with it. Runs every
/// check in the order of the stops; a refusal writes nothing. The second
/// value is one of the server's places, to keep until the answer is over.
pub(crate) async fn take(
    conn: &mut PgConnection,
    config: &AiConfig,
    asker: Asker<'_>,
) -> Result<(Held, OwnedSemaphorePermit), AppError> {
    let refuse = |refusal: Refusal| refusal.error(asker.is_owner, json!({}));
    let Some(business_id) = shop_key(conn).await? else {
        return Err(refuse(Refusal::Off));
    };
    let settings: SavedSettings = sqlx::query_as(
        "SELECT payer, person_limit, month_limit, version
         FROM kawave_control.ai_settings WHERE business_id = $1 FOR UPDATE",
    )
    .bind(&business_id)
    .fetch_optional(&mut *conn)
    .await?
    .unwrap_or_default();

    let payer = resolve_payer(&settings, asker.user_id);
    let (access, allowance, key_id) = match payer {
        Payer::Off => return Err(refuse(Refusal::Off)),
        Payer::Kawave => {
            let (access, allowance) =
                ready_on_kawave(conn, config, &business_id, &settings, asker).await?;
            (access, Some(allowance), None)
        }
        Payer::OwnKey => {
            let (access, key_id) =
                ready_on_own_key(conn, config, &business_id, &settings, asker).await?;
            (access, None, Some(key_id))
        }
    };

    let (pending, by_person, by_shop, lately): (bool, i64, i64, i64) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM kawave_control.ai_usage
                         WHERE business_id = $1
                           AND ((chat_id = $3 AND status = 'held')
                                OR (question_id = $4 AND status IN ('held', 'answered')))),
                (SELECT count(*) FROM kawave_control.ai_usage
                  WHERE business_id = $1 AND person_id = $2 AND status = 'held'),
                (SELECT count(*) FROM kawave_control.ai_usage
                  WHERE business_id = $1 AND status = 'held'),
                (SELECT count(*) FROM kawave_control.ai_usage
                  WHERE business_id = $1 AND person_id = $2
                    AND taken_at > (SELECT clock_timestamp() - make_interval(mins => $5)))",
    )
    .bind(&business_id)
    .bind(asker.user_id)
    .bind(asker.chat_id)
    .bind(asker.question_id)
    .bind(TAKEN_WINDOW_MINUTES)
    .fetch_one(&mut *conn)
    .await?;
    if pending {
        return Err(refuse(Refusal::AnswerPending));
    }
    if by_person >= HELD_PER_PERSON || by_shop >= HELD_PER_SHOP || lately >= TAKEN_PER_PERSON {
        return Err(refuse(Refusal::Busy));
    }
    let place = config
        .slots
        .clone()
        .try_acquire_owned()
        .map_err(|_| refuse(Refusal::Busy))?;
    let allowance_id = match &allowance {
        Some(month) if month.is_included() => Some(store_included(conn, month).await?),
        other => other.as_ref().map(|one| one.allowance_id.clone()),
    };
    if payer == Payer::Kawave {
        // From here on every shop's questions wait for this one, until the
        // caller's transaction ends.
        sqlx::query("SELECT 1 FROM kawave_control.ai_service FOR UPDATE")
            .execute(&mut *conn)
            .await?;
        if !kawave_is_open(conn).await? {
            return Err(refuse(Refusal::Paused));
        }
    }

    let id = crate::ids::new_id();
    sqlx::query(
        "INSERT INTO kawave_control.ai_usage
             (usage_id, business_id, allowance_id, payer, key_id, provider, model, person_id,
              agent_id, chat_id, question_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
    )
    .bind(&id)
    .bind(&business_id)
    .bind(allowance_id)
    .bind(payer.as_str())
    .bind(key_id)
    .bind(access.provider.as_str())
    .bind(&access.model)
    .bind(asker.user_id)
    .bind(asker.agent_id)
    .bind(asker.chat_id)
    .bind(asker.question_id)
    .execute(&mut *conn)
    .await
    .map_err(|error| match &error {
        sqlx::Error::Database(db)
            if matches!(
                db.constraint(),
                Some("ai_usage_one_held_per_chat" | "ai_usage_question_once")
            ) =>
        {
            refuse(Refusal::AnswerPending)
        }
        _ => AppError::from(error),
    })?;
    Ok((Held { id, access }, place))
}

/// Not paused, and under the daily ceiling of all shops together. Exact only
/// while the caller holds the `ai_service` row.
async fn kawave_is_open(conn: &mut PgConnection) -> Result<bool, AppError> {
    let (paused, daily): (bool, i32) =
        sqlx::query_as("SELECT paused, daily_questions FROM kawave_control.ai_service")
            .fetch_one(&mut *conn)
            .await?;
    Ok(!paused && asked_today(conn).await? < i64::from(daily))
}

async fn check_person_limit(
    conn: &mut PgConnection,
    business_id: &str,
    payer: Payer,
    limit: Option<i32>,
    period: Period,
    asker: Asker<'_>,
) -> Result<(), AppError> {
    let Some(limit) = limit else { return Ok(()) };
    let used = count_between(conn, business_id, payer, Some(asker.user_id), period).await?;
    if used >= i64::from(limit) {
        return Err(
            Refusal::PersonLimit.error(asker.is_owner, json!({ "resets_at": period.ends_at }))
        );
    }
    Ok(())
}

/// Every check that needs no lock shared with other shops.
async fn ready_on_kawave(
    conn: &mut PgConnection,
    config: &AiConfig,
    business_id: &str,
    settings: &SavedSettings,
    asker: Asker<'_>,
) -> Result<(Access, Allowance), AppError> {
    let refuse = |refusal: Refusal| refusal.error(asker.is_owner, json!({}));
    let Some((provider, key)) = config.kawave().filter(|_| super::sells_to(business_id)) else {
        return Err(refuse(Refusal::Paused));
    };
    if !kawave_is_open(conn).await? {
        return Err(refuse(Refusal::Paused));
    }
    let now = db_now(conn).await?;
    let all = live_allowances(conn, business_id, now).await?;
    let resets = |at: Option<DateTime<Utc>>| json!({ "resets_at": at });
    let allowance = match next_question(&all, now) {
        Next::Use(one) => one.clone(),
        Next::NoneRuns { next_start: None } if !ever_had(conn, business_id).await? => {
            return Err(refuse(Refusal::NoPlan));
        }
        Next::NoneRuns { next_start } => {
            return Err(Refusal::PlanEnded.error(asker.is_owner, resets(next_start)));
        }
        Next::UsedUp { next_start } => {
            return Err(Refusal::LimitReached.error(asker.is_owner, resets(next_start)));
        }
    };
    if settings.person_limit.is_some() {
        let period = period(conn, Payer::Kawave, &all, now).await?;
        check_person_limit(
            conn,
            business_id,
            Payer::Kawave,
            settings.person_limit,
            period,
            asker,
        )
        .await?;
    }
    Ok((
        Access {
            payer: Payer::Kawave,
            provider,
            model: config.model_name(provider).to_string(),
            key: key.clone(),
        },
        allowance,
    ))
}

async fn ready_on_own_key(
    conn: &mut PgConnection,
    config: &AiConfig,
    business_id: &str,
    settings: &SavedSettings,
    asker: Asker<'_>,
) -> Result<(Access, String), AppError> {
    let now = db_now(conn).await?;
    let month = calendar_month(conn, now).await?;
    check_person_limit(
        conn,
        business_id,
        Payer::OwnKey,
        settings.person_limit,
        month,
        asker,
    )
    .await?;
    if let Some(limit) = settings.month_limit {
        let used = count_between(conn, business_id, Payer::OwnKey, None, month).await?;
        if used >= i64::from(limit) {
            return Err(
                Refusal::MonthLimit.error(asker.is_owner, json!({ "resets_at": month.ends_at }))
            );
        }
    }
    let problem =
        |status: &str| Refusal::KeyProblem.error(asker.is_owner, json!({ "status": status }));
    let Some(saved) = keys::saved(conn, business_id).await? else {
        return Err(problem("refused"));
    };
    if saved.status != "ok" {
        return Err(problem(&saved.status));
    }
    // A key that does not open (the sealing key is gone or changed) has to
    // be added again, as a refused one does.
    let Some((provider, key)) = keys::open(config, business_id, &saved) else {
        return Err(problem("refused"));
    };
    Ok((
        Access {
            payer: Payer::OwnKey,
            provider,
            model: config.model_name(provider).to_string(),
            key,
        },
        saved.key_id,
    ))
}

/// Count an answered question, in the transaction that saves its answer.
/// `false` when it is no longer held (swept, stopped or finished before):
/// then nothing may be saved either.
pub(crate) async fn finish(
    conn: &mut PgConnection,
    held_id: &str,
    spent: &Spent,
) -> Result<bool, AppError> {
    let done = sqlx::query(
        "UPDATE kawave_control.ai_usage
         SET status = 'answered', finished_at = clock_timestamp(), lookups = $2,
             tokens_in = $3, tokens_cached = $4, tokens_out = $5, cost_micros = $6
         WHERE usage_id = $1 AND status = 'held'",
    )
    .bind(held_id)
    .bind(&spent.lookups)
    .bind(spent.tokens_in)
    .bind(spent.tokens_cached)
    .bind(spent.tokens_out)
    .bind(spent.cost_micros)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// Give a question back, with what it used so far. Returns the code it was
/// stored with, or `None` when it was no longer held. Trouble with Kawave's
/// own key is the service being down to the shop; trouble with the shop's
/// key also marks that key.
pub(crate) async fn release(
    conn: &mut PgConnection,
    held_id: &str,
    code: StopCode,
    spent: &Spent,
) -> Result<Option<StopCode>, AppError> {
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        "UPDATE kawave_control.ai_usage
         SET status = 'released', finished_at = clock_timestamp(),
             stop_code = CASE
                 WHEN payer = 'kawave' AND $2 IN ('ai_key_refused', 'ai_key_no_credit')
                 THEN 'ai_service_down' ELSE $2 END,
             lookups = $3, tokens_in = $4, tokens_cached = $5, tokens_out = $6, cost_micros = $7
         WHERE usage_id = $1 AND status = 'held'
         RETURNING stop_code, key_id",
    )
    .bind(held_id)
    .bind(code.as_str())
    .bind(&spent.lookups)
    .bind(spent.tokens_in)
    .bind(spent.tokens_cached)
    .bind(spent.tokens_out)
    .bind(spent.cost_micros)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((stored, key_id)) = row else {
        return Ok(None);
    };
    let stored = StopCode::stored(&stored);
    if let Some(key_id) = key_id
        && let Some(status) = keys::status_of(stored)
    {
        keys::mark(conn, &key_id, status).await?;
    }
    Ok(Some(stored))
}

/// What became of a saved question.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum QuestionState {
    Writing,
    Answered,
    Failed(StopCode),
}

/// The state of the question's latest attempt; `None` when it was never
/// taken (a message from before AI answers, or a shop without AI).
pub(crate) async fn state_of_question(
    conn: &mut PgConnection,
    question_id: &str,
) -> Result<Option<QuestionState>, AppError> {
    let Some(business_id) = shop_key(conn).await? else {
        return Ok(None);
    };
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT status, stop_code FROM kawave_control.ai_usage
         WHERE business_id = $1 AND question_id = $2
         ORDER BY taken_at DESC, usage_id DESC LIMIT 1",
    )
    .bind(business_id)
    .bind(question_id)
    .fetch_optional(conn)
    .await?;
    Ok(row.map(|(status, code)| match (status.as_str(), code) {
        ("held", _) => QuestionState::Writing,
        ("answered", _) => QuestionState::Answered,
        (_, code) => QuestionState::Failed(StopCode::stored(code.as_deref().unwrap_or_default())),
    }))
}

/// The look-ups behind the answers to these questions, by question.
pub(crate) async fn lookups_of(
    conn: &mut PgConnection,
    question_ids: &[String],
) -> Result<HashMap<String, Vec<String>>, AppError> {
    let Some(business_id) = shop_key(conn).await? else {
        return Ok(HashMap::new());
    };
    let rows: Vec<(String, Vec<String>)> = sqlx::query_as(
        "SELECT question_id, lookups FROM kawave_control.ai_usage
         WHERE business_id = $1 AND question_id = ANY($2) AND status = 'answered'",
    )
    .bind(business_id)
    .bind(question_ids)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().collect())
}

/// Few questions left on Kawave AI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct Low {
    pub(crate) left: i64,
    /// When new questions start; null when none are paid for yet.
    pub(crate) resets_at: Option<DateTime<Utc>>,
}

/// A fifth or less of the running allowances is left.
pub(crate) fn low(all: &[Allowance], now: DateTime<Utc>) -> Option<Low> {
    let (left, given) = left_of(all, now);
    (given > 0 && left * 5 <= given).then(|| Low {
        left,
        resets_at: next_start(all, now),
    })
}

/// `low` for an owner of a shop on Kawave AI; nobody else is told.
pub(crate) async fn low_for(
    conn: &mut PgConnection,
    is_owner: bool,
) -> Result<Option<Low>, AppError> {
    if !is_owner {
        return Ok(None);
    }
    let Some(business_id) = shop_key(conn).await? else {
        return Ok(None);
    };
    let settings = read_settings(conn, &business_id).await?;
    if Payer::stored(&settings.payer) != Payer::Kawave {
        return Ok(None);
    }
    let now = db_now(conn).await?;
    Ok(low(&live_allowances(conn, &business_id, now).await?, now))
}

async fn release_held(control: &PgPool, older_than: Duration) -> Result<u64, AppError> {
    Ok(sqlx::query(
        "UPDATE kawave_control.ai_usage
         SET status = 'released', stop_code = $1, finished_at = clock_timestamp()
         WHERE status = 'held'
           AND taken_at <= clock_timestamp() - make_interval(secs => $2)",
    )
    .bind(StopCode::Interrupted.as_str())
    .bind(older_than.num_seconds() as f64)
    .execute(control)
    .await?
    .rows_affected())
}

/// Startup: the server is one process, so nobody is still answering.
pub(crate) async fn release_all(control: &PgPool) -> Result<u64, AppError> {
    release_held(control, Duration::zero()).await
}

/// The minute sweep: questions held far past the longest answer.
pub(crate) async fn sweep(control: &PgPool) -> Result<u64, AppError> {
    release_held(control, Duration::minutes(i64::from(HELD_MINUTES))).await
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    fn day(day: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2027, 3, day, 0, 0, 0).unwrap()
    }

    fn allowance(id: &str, source: &str, days: (u32, u32), questions: i32, used: i64) -> Allowance {
        Allowance {
            allowance_id: id.into(),
            business_id: "shop".into(),
            source: source.into(),
            questions,
            starts_at: day(days.0),
            ends_at: day(days.1),
            payment_id: None,
            cancelled_at: None,
            used,
            renews_at: None,
        }
    }

    #[test]
    fn included_first_then_plan_then_gift_then_extra() {
        let mut all = vec![
            allowance("included", "included", (1, 31), 5, 0),
            allowance("extra", "extra", (1, 12), 5, 0),
            allowance("gift", "gift", (1, 11), 5, 0),
            allowance("plan-late", "plan", (1, 20), 5, 0),
            allowance("plan-soon", "plan", (1, 15), 5, 0),
        ];
        let mut order = Vec::new();
        while let Next::Use(next) = next_question(&all, day(10)) {
            let id = next.allowance_id.clone();
            let one = all.iter_mut().find(|one| one.allowance_id == id).unwrap();
            one.used = i64::from(one.questions);
            order.push(id);
        }
        assert_eq!(
            order,
            ["included", "plan-soon", "plan-late", "gift", "extra"]
        );
        assert_eq!(
            next_question(&all, day(10)),
            Next::UsedUp { next_start: None }
        );
    }

    #[test]
    fn next_question_names_why_there_is_none() {
        let now = day(10);
        assert_eq!(next_question(&[], now), Next::NoneRuns { next_start: None });
        let ended = allowance("old", "plan", (1, 10), 5, 0);
        assert_eq!(
            next_question(std::slice::from_ref(&ended), now),
            Next::NoneRuns { next_start: None },
            "the end itself is over"
        );
        let later = allowance("later", "plan", (12, 20), 5, 0);
        assert_eq!(
            next_question(&[ended, later.clone()], now),
            Next::NoneRuns {
                next_start: Some(day(12))
            }
        );
        let full = allowance("full", "plan", (1, 12), 5, 5);
        assert_eq!(
            next_question(&[full, later], now),
            Next::UsedUp {
                next_start: Some(day(12))
            }
        );
        let mut reversed = allowance("gone", "plan", (1, 20), 5, 0);
        reversed.cancelled_at = Some(day(9));
        assert_eq!(
            next_question(&[reversed], now),
            Next::NoneRuns { next_start: None }
        );
    }

    #[test]
    fn included_questions_say_when_new_ones_start() {
        let now = day(10);
        let mut month = allowance("", "included", (1, 31), 5, 5);
        month.renews_at = Some(day(31));
        let all = [month.clone()];
        assert_eq!(
            next_question(&all, now),
            Next::UsedUp {
                next_start: Some(day(31))
            }
        );
        assert_eq!(low(&all, now).unwrap().resets_at, Some(day(31)));
        // A trial ends first, and the plan after it has none.
        month.renews_at = None;
        assert_eq!(
            next_question(&[month], now),
            Next::UsedUp { next_start: None }
        );
    }

    #[test]
    fn low_is_a_fifth_or_less_of_what_runs_now() {
        let now = day(10);
        let of = |used| [allowance("plan", "plan", (1, 20), 100, used)];
        assert_eq!(low(&[], now), None);
        assert_eq!(low(&of(79), now), None);
        assert_eq!(low(&of(80), now).unwrap().left, 20);
        assert_eq!(low(&of(100), now).unwrap().left, 0);
        let with_extra = [
            allowance("plan", "plan", (1, 20), 100, 100),
            allowance("extra", "extra", (1, 25), 100, 0),
        ];
        assert_eq!(low(&with_extra, now), None);
    }

    #[test]
    fn the_plan_month_is_the_one_questions_come_from() {
        let now = day(10);
        let full = allowance("soon", "plan", (1, 12), 5, 5);
        let open = allowance("late", "plan", (1, 20), 5, 0);
        let gift = allowance("gift", "gift", (1, 11), 5, 0);
        let all = [gift.clone(), full.clone(), open];
        assert_eq!(plan_month(&all, now).unwrap().allowance_id, "late");
        assert_eq!(plan_month(&[gift, full], now).unwrap().allowance_id, "soon");
    }
}

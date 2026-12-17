//! The owner's AI page and choices (`docs/specs/ai.md`, Owner settings).
//! Every function runs on the shop's own connection.

use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};

use super::ledger::{self, Period, SavedSettings};
use super::plans::{self, Offer, PlanNow};
use super::{AiConfig, Payer, Provider, Refusal, SecretKey, keys};
use crate::domain::job_permissions::Authority;
use crate::error::AppError;

const MAX_LIMIT: i32 = 100_000;

#[derive(Debug, Serialize)]
pub(crate) struct Available {
    kawave: bool,
    own_key: bool,
    providers: Vec<&'static str>,
}

/// The questions in the shop's own plan this month.
#[derive(Debug, Serialize)]
pub(crate) struct Included {
    plan_name: String,
    questions: i32,
    used: i64,
    /// When new ones start; null when the plan after a trial has none.
    resets_at: Option<DateTime<Utc>>,
    /// The end of these: of the month, or of a trial with none after it.
    ends_at: DateTime<Utc>,
}

/// Gifts and extra questions together.
#[derive(Debug, Default, Serialize)]
pub(crate) struct Extra {
    left: i64,
    ends_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub(crate) struct RequestView {
    id: String,
    code: String,
    kind: String,
    plan_name: String,
    months: i32,
    questions: i32,
    amount: String,
    currency: String,
    requested_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub(crate) struct KeyView {
    provider: String,
    last_four: String,
    added_by: String,
    added_at: DateTime<Utc>,
    checked_at: DateTime<Utc>,
    status: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub(crate) struct PersonUse {
    name: String,
    questions: i64,
}

#[derive(Debug, Serialize)]
pub(crate) struct Usage {
    starts_at: DateTime<Utc>,
    ends_at: DateTime<Utc>,
    total: i64,
    people: Vec<PersonUse>,
}

#[derive(Debug, Serialize)]
pub(crate) struct Page {
    version: i32,
    payer: Payer,
    person_limit: Option<i32>,
    month_limit: Option<i32>,
    available: Available,
    included: Option<Included>,
    plan: Option<PlanNow>,
    extra: Extra,
    left: i64,
    request: Option<RequestView>,
    how_to_pay: String,
    key: Option<KeyView>,
    usage: Usage,
    plans: Vec<Offer>,
}

/// The whole page, read in one snapshot.
pub(crate) async fn page(pool: &PgPool, config: &AiConfig) -> Result<Page, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let now = ledger::db_now(&mut tx).await?;
    let Some(business_id) = ledger::shop_key(&mut tx).await? else {
        return Ok(no_ai(ledger::calendar_month(&mut tx, now).await?));
    };
    let saved = ledger::read_settings(&mut tx, &business_id).await?;
    let payer = Payer::stored(&saved.payer);
    let all = ledger::allowances(&mut tx, &business_id, now).await?;
    let terms = plans::terms(&mut tx, &business_id).await?;
    let (paused, how_to_pay): (bool, String) =
        sqlx::query_as("SELECT paused, how_to_pay FROM kawave_control.ai_service")
            .fetch_one(&mut *tx)
            .await?;
    let extras: Vec<_> = all
        .iter()
        .filter(|one| !one.is_plan() && !one.is_included() && one.runs_at(now) && one.left() > 0)
        .collect();
    let extra = Extra {
        left: extras.iter().map(|one| one.left()).sum(),
        ends_at: extras.iter().map(|one| one.ends_at).min(),
    };
    let included = match all.iter().find(|one| one.is_included()) {
        None => None,
        Some(month) => ledger::plan_with_questions(&mut tx, &business_id)
            .await?
            .map(|plan| Included {
                ends_at: match month.renews_at {
                    Some(at) => at,
                    None => plan.trial_ends_at.unwrap_or(month.ends_at),
                },
                plan_name: plan.name,
                questions: month.questions,
                used: month.used,
                resets_at: month.renews_at,
            }),
    };
    let period = ledger::period(&mut tx, payer, &all, now).await?;
    let providers = config.own_key_providers();
    let request = plans::open_request(&mut tx, &business_id)
        .await?
        .map(|one| RequestView {
            amount: plans::money_text(one.amount, &one.currency),
            id: one.request_id,
            code: one.code,
            kind: one.kind,
            plan_name: one.plan_name,
            months: one.months,
            questions: one.questions,
            currency: one.currency,
            requested_at: one.requested_at,
        });
    let key = match keys::saved(&mut tx, &business_id).await? {
        None => None,
        Some(key) => Some(KeyView {
            added_by: person_name(&mut tx, &key.added_by).await?,
            // Read, not stored: the key works again when the sealing key is
            // put back.
            status: if keys::open(config, &business_id, &key).is_some() {
                key.status
            } else {
                "refused".to_owned()
            },
            provider: key.provider,
            last_four: key.last_four,
            added_at: key.added_at,
            checked_at: key.checked_at,
        }),
    };
    Ok(Page {
        version: saved.version,
        payer,
        person_limit: saved.person_limit,
        month_limit: saved.month_limit,
        available: Available {
            kawave: config.kawave().is_some() && !paused && super::sells_to(&business_id),
            own_key: !providers.is_empty(),
            providers,
        },
        plan: plans::plan_now(&terms, &all, now).filter(|plan| plans::still_shown(plan, now)),
        extra,
        left: ledger::left_of(&all, now).0,
        request,
        how_to_pay,
        key,
        usage: usage(&mut tx, &business_id, payer, period).await?,
        plans: plans::offers(&mut tx, included.is_some()).await?,
        included,
    })
}

/// A shop that cannot be named, or a database without the AI tables.
fn no_ai(month: Period) -> Page {
    let saved = SavedSettings::default();
    Page {
        version: saved.version,
        payer: Payer::Off,
        person_limit: None,
        month_limit: None,
        available: Available {
            kawave: false,
            own_key: false,
            providers: Vec::new(),
        },
        included: None,
        plan: None,
        extra: Extra::default(),
        left: 0,
        request: None,
        how_to_pay: String::new(),
        key: None,
        usage: Usage {
            starts_at: month.starts_at,
            ends_at: month.ends_at,
            total: 0,
            people: Vec::new(),
        },
        plans: Vec::new(),
    }
}

async fn person_name(conn: &mut PgConnection, user_id: &str) -> Result<String, AppError> {
    Ok(sqlx::query_scalar(concat!(
        "SELECT ",
        crate::staff_name_sql!("u."),
        " FROM users u WHERE u.id = $1"
    ))
    .bind(user_id)
    .fetch_optional(conn)
    .await?
    .unwrap_or_default())
}

/// Who asked how much in the period, on the payer in use now (any payer
/// while AI is off). Counts what the limits count.
async fn usage(
    conn: &mut PgConnection,
    business_id: &str,
    payer: Payer,
    period: Period,
) -> Result<Usage, AppError> {
    let people: Vec<PersonUse> = sqlx::query_as(concat!(
        "SELECT COALESCE(",
        crate::staff_name_sql!("u."),
        ", '') AS name, asked.questions
         FROM (SELECT person_id, count(*) AS questions FROM kawave_control.ai_usage
                WHERE business_id = $1 AND ($2 = 'off' OR payer = $2)
                  AND status IN ('held', 'answered') AND taken_at >= $3 AND taken_at < $4
                GROUP BY person_id) asked
         LEFT JOIN users u ON u.id = asked.person_id
         ORDER BY asked.questions DESC, name, asked.person_id"
    ))
    .bind(business_id)
    .bind(payer.as_str())
    .bind(period.starts_at)
    .bind(period.ends_at)
    .fetch_all(conn)
    .await?;
    Ok(Usage {
        starts_at: period.starts_at,
        ends_at: period.ends_at,
        total: people.iter().map(|person| person.questions).sum(),
        people,
    })
}

/// One row in the shop's activity log. Never any part of a key.
pub(crate) async fn audit(
    conn: &mut PgConnection,
    user_id: &str,
    action: &str,
    entity_type: &str,
    entity_id: &str,
    payload: Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(crate::ids::new_id())
    .bind(user_id)
    .bind(action)
    .bind(entity_type)
    .bind(entity_id)
    .bind(payload)
    .execute(conn)
    .await?;
    Ok(())
}

pub(crate) fn no_key() -> AppError {
    AppError::new(StatusCode::CONFLICT, "ai_no_key", "Add your AI key first.")
}

pub(crate) fn own_key_unavailable() -> AppError {
    AppError::new(
        StatusCode::CONFLICT,
        "ai_own_key_unavailable",
        "Your own AI key cannot be used here yet.",
    )
}

/// The shop this connection belongs to, for a change.
pub(crate) async fn shop_of(conn: &mut PgConnection) -> Result<String, AppError> {
    ledger::shop_key(conn)
        .await?
        .ok_or_else(AppError::unavailable)
}

/// The payer now, read before the transaction to know if the step-up is
/// needed. `update` checks it again under the lock.
pub(crate) async fn payer_now(pool: &PgPool) -> Result<Payer, AppError> {
    let mut conn = pool.acquire().await?;
    let business_id = shop_of(&mut conn).await?;
    let saved = ledger::read_settings(&mut conn, &business_id).await?;
    Ok(Payer::stored(&saved.payer))
}

/// The owner's choices.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Choices {
    pub(crate) payer: Payer,
    pub(crate) person_limit: Option<i32>,
    pub(crate) month_limit: Option<i32>,
    pub(crate) expected_version: i32,
}

impl Choices {
    pub(crate) fn check(&self) -> Result<(), AppError> {
        for limit in [self.person_limit, self.month_limit].into_iter().flatten() {
            if !(1..=MAX_LIMIT).contains(&limit) {
                return Err(AppError::validation(
                    "A limit is a whole number from 1 to 100000.",
                ));
            }
        }
        Ok(())
    }
}

/// Save the choices. `authority` is the owner's step-up, needed when the
/// payer changes.
pub(crate) async fn update(
    pool: &PgPool,
    config: &AiConfig,
    user_id: &str,
    choices: &Choices,
    authority: Option<&Authority>,
) -> Result<(), AppError> {
    choices.check()?;
    let mut tx = pool.begin().await?;
    if let Some(authority) = authority {
        authority.recheck_tx(&mut tx).await?;
    }
    let business_id = shop_of(&mut tx).await?;
    let before = ledger::lock_settings(&mut tx, &business_id).await?;
    let payer = Payer::stored(&before.payer);
    if before.version != choices.expected_version || (payer != choices.payer && authority.is_none())
    {
        return Err(AppError::version_conflict(before.version));
    }
    if payer != choices.payer && choices.payer == Payer::Kawave && !super::sells_to(&business_id) {
        return Err(Refusal::Paused.error(true, json!({})));
    }
    if payer != choices.payer && choices.payer == Payer::OwnKey {
        let key = keys::saved(&mut tx, &business_id)
            .await?
            .ok_or_else(no_key)?;
        if Provider::parse(&key.provider)
            .and_then(|provider| config.own_key_seal(provider))
            .is_none()
        {
            return Err(own_key_unavailable());
        }
    }
    if payer == choices.payer
        && before.person_limit == choices.person_limit
        && before.month_limit == choices.month_limit
    {
        return Ok(());
    }
    sqlx::query(
        "UPDATE kawave_control.ai_settings
         SET payer = $2, person_limit = $3, month_limit = $4, version = version + 1,
             updated_by = $5, updated_at = clock_timestamp()
         WHERE business_id = $1",
    )
    .bind(&business_id)
    .bind(choices.payer.as_str())
    .bind(choices.person_limit)
    .bind(choices.month_limit)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        user_id,
        "ai_settings.update",
        "ai_settings",
        "ai",
        json!({
            "before": { "payer": payer, "person_limit": before.person_limit,
                        "month_limit": before.month_limit },
            "after": { "payer": choices.payer, "person_limit": choices.person_limit,
                       "month_limit": choices.month_limit },
        }),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Seal and save a key that was just tried, and let it pay.
pub(crate) async fn save_key(
    pool: &PgPool,
    config: &AiConfig,
    user_id: &str,
    provider: Provider,
    key: &SecretKey,
    authority: &Authority,
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    authority.recheck_tx(&mut tx).await?;
    let business_id = shop_of(&mut tx).await?;
    let sealed =
        keys::seal(config, &business_id, provider, key)?.ok_or_else(own_key_unavailable)?;
    let before = ledger::lock_settings(&mut tx, &business_id).await?;
    let replaced = keys::saved(&mut tx, &business_id).await?.is_some();
    keys::store(
        &mut tx,
        &business_id,
        provider,
        &sealed,
        key.last_four(),
        user_id,
    )
    .await?;
    if Payer::stored(&before.payer) != Payer::OwnKey {
        sqlx::query(
            "UPDATE kawave_control.ai_settings
             SET payer = 'own_key', version = version + 1, updated_by = $2,
                 updated_at = clock_timestamp()
             WHERE business_id = $1",
        )
        .bind(&business_id)
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    }
    audit(
        &mut tx,
        user_id,
        "ai_key.save",
        "ai_key",
        "ai",
        json!({ "provider": provider.as_str(), "replaced": replaced,
                "payer_before": before.payer }),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Delete the saved key. Without one this changes nothing.
pub(crate) async fn remove_key(
    pool: &PgPool,
    user_id: &str,
    authority: &Authority,
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    authority.recheck_tx(&mut tx).await?;
    let business_id = shop_of(&mut tx).await?;
    ledger::lock_settings(&mut tx, &business_id).await?;
    if keys::remove(&mut tx, &business_id, Some(user_id)).await? {
        audit(&mut tx, user_id, "ai_key.remove", "ai_key", "ai", json!({})).await?;
    }
    tx.commit().await?;
    Ok(())
}

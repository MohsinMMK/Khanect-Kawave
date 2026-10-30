//! The Console Overview, Activity log and sign-in watch (CON-6,
//! `docs/specs/platform.md`, Approved Console contract).
//!
//! Every number comes from the control plane only. Internal shops are left
//! out of shop and people counts and of trends; waiting shops, failed
//! creations and locked people are counted for every shop, since each needs
//! someone to act. Trends read `console_daily_totals`, which the worker
//! fills once each UTC day (`TOTALS_ZONE`) has ended (`collect_daily_totals`).

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::AppState;
use crate::auth::console::audit::{Entry, TableAction};
use crate::auth::console::canonical_business_id;
use crate::auth::console::mail::{self, ShopNotice};
use crate::auth::console::session::ConsoleSession;
use crate::auth::console::shop_actions::{Begun, begin, lock_shop_tx, owner_emails_tx};
use crate::db::require_pool;
use crate::error::AppError;

/// A session seen in the last this many minutes counts as signed in now.
pub const SIGNED_IN_NOW_MINUTES: i32 = 15;
/// A shop still in setup after this many days is stalled.
pub const STALLED_DAYS: i32 = 30;
/// The zone daily totals and trend days are counted in. Shops come from any
/// country (O17), so platform-wide days are UTC days, not one shop's.
pub const TOTALS_ZONE: &str = "UTC";
/// Activity rows one page returns by default and at most.
const ACTIVITY_PAGE: i64 = 50;
const ACTIVITY_PAGE_MAX: i64 = 200;
/// The most rows one CSV export holds.
pub const EXPORT_ROWS: i64 = 10_000;
/// Recent activity rows on the Overview.
const RECENT_ROWS: i64 = 20;
/// The most locked people and shops the sign-in watch lists.
const WATCH_LIMIT: i64 = 200;

macro_rules! open_or_replay {
    ($begun:expr) => {
        match $begun.await? {
            Begun::Replayed(earlier) => return Ok(earlier),
            Begun::Open(tx) => tx,
        }
    };
}

// ---------------------------------------------------------------------------
// Overview

/// What needs someone now. Each count opens a filtered list.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct Attention {
    /// Shops that finished setup and wait for approval.
    pub waiting: i64,
    pub oldest_waiting_at: Option<DateTime<Utc>>,
    /// Shops whose creation stopped with an error.
    pub failed_creation: i64,
    /// Emails that could not be sent in the last 7 days.
    pub emails_failed_week: i64,
    /// People whose authenticator or password sign-in is locked now.
    pub people_locked: i64,
    /// Pending invitations that stop working in the next 24 hours.
    pub invitations_expiring: i64,
    /// Ready shops whose people fill their plan's limit.
    pub shops_at_member_limit: i64,
    /// Shops still in setup after `STALLED_DAYS`.
    pub stalled: i64,
    /// Support requests nobody has marked done.
    pub support_open: i64,
}

/// Shops by standing, in the order the shop list uses.
#[derive(Debug, Clone, Default, Serialize)]
pub struct ShopCounts {
    pub waiting: i64,
    pub setup: i64,
    pub approved: i64,
    pub declined: i64,
    pub suspended: i64,
    pub failed: i64,
}

/// Distinct people with a shop session seen in each window.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct PeopleCounts {
    pub active_day: i64,
    pub active_week: i64,
    pub active_month: i64,
    pub signed_in_now: i64,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct SignupCounts {
    pub this_week: i64,
    pub last_week: i64,
}

/// One `TOTALS_ZONE` day of the trend. `active_shops` is `None` until the day has
/// been counted (today, and days before CON-6 shipped).
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct TrendDay {
    pub day: NaiveDate,
    pub signups: i64,
    pub active_shops: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Overview {
    pub attention: Attention,
    pub shops: ShopCounts,
    pub people: PeopleCounts,
    pub signups: SignupCounts,
    pub trend: Vec<TrendDay>,
    pub recent: Vec<ActivityEntry>,
    /// Backups and expiring credentials from the System page.
    pub system: crate::auth::console::system::SystemAttention,
}

/// The plan in force for `b`, as `plan_limits::plan_in_force` reads it: the
/// shop's own plan unless its trial ended, else the default plan.
macro_rules! plan_in_force_sql {
    () => {
        "(SELECT p.max_members FROM kawave_control.console_plans p
           WHERE p.plan_id = COALESCE(
               (SELECT bp.plan_id FROM kawave_control.business_plans bp
                 WHERE bp.business_id = b.business_id
                   AND (bp.trial_ends_at IS NULL OR bp.trial_ends_at > clock_timestamp())),
               (SELECT d.plan_id FROM kawave_control.console_plans d WHERE d.is_default)))"
    };
}

/// People with a locked authenticator, or with a password sign-in block
/// for their email from some address (shop keys only).
macro_rules! locked_people_sql {
    () => {
        "SELECT f.identity_id, f.locked_until AS code_locked_until,
                NULL::timestamptz AS sign_in_blocked_until
         FROM kawave_control.identity_two_factor f
         WHERE f.locked_until > clock_timestamp()
         UNION ALL
         SELECT i.identity_id, NULL::timestamptz, t.blocked_until
         FROM kawave_control.login_throttle t
         JOIN kawave_control.identities i
           ON i.email_normalized = split_part(t.throttle_key, E'\\n', 2)
         WHERE t.throttle_key NOT LIKE 'console:%'
           AND t.blocked_until > clock_timestamp()"
    };
}

pub async fn attention(control: &PgPool) -> Result<Attention, AppError> {
    let query = concat!(
        "SELECT
           (SELECT count(*) FROM kawave_control.businesses
             WHERE access_status = 'pending' AND access_requested_at IS NOT NULL) AS waiting,
           (SELECT min(access_requested_at) FROM kawave_control.businesses
             WHERE access_status = 'pending' AND access_requested_at IS NOT NULL)
               AS oldest_waiting_at,
           (SELECT count(*) FROM kawave_control.businesses WHERE status = 'failed')
               AS failed_creation,
           (SELECT count(*) FROM kawave_control.email_outbox
             WHERE status IN ('dead', 'expired')
               AND created_at > clock_timestamp() - interval '7 days') AS emails_failed_week,
           (SELECT count(DISTINCT identity_id) FROM (",
        locked_people_sql!(),
        ") locked) AS people_locked,
           (SELECT count(*) FROM kawave_control.invitations
             WHERE status = 'pending' AND expires_at > clock_timestamp()
               AND expires_at <= clock_timestamp() + interval '24 hours')
               AS invitations_expiring,
           (SELECT count(*) FROM kawave_control.businesses b
             CROSS JOIN LATERAL (SELECT ",
        plan_in_force_sql!(),
        " AS max_members) plan
             WHERE b.status = 'ready' AND NOT b.internal AND b.closed_at IS NULL
               AND plan.max_members IS NOT NULL
               AND (SELECT count(*) FROM kawave_control.memberships m
                     WHERE m.business_id = b.business_id AND m.status = 'active')
                 + (SELECT count(*) FROM kawave_control.invitations v
                     WHERE v.business_id = b.business_id AND v.status = 'pending'
                       AND v.expires_at > clock_timestamp())
                 >= plan.max_members
                    + COALESCE((SELECT a.extra FROM kawave_control.business_allowances a
                                 WHERE a.business_id = b.business_id AND a.limit_key = 'members'
                                   AND (a.ends_at IS NULL OR a.ends_at > clock_timestamp())), 0))
               AS shops_at_member_limit,
           (SELECT count(*) FROM kawave_control.businesses
             WHERE status = 'ready' AND access_status = 'pending'
               AND access_requested_at IS NULL AND suspended_at IS NULL AND NOT internal
               AND created_at <= clock_timestamp() - make_interval(days => $1)) AS stalled,
           (SELECT count(*) FROM kawave_control.support_requests WHERE done_at IS NULL)
               AS support_open"
    );
    Ok(sqlx::query_as::<_, Attention>(query)
        .bind(STALLED_DAYS)
        .fetch_one(control)
        .await?)
}

/// Shops by standing, in the shop list's order (`shopStanding` in the
/// Console register): failed, suspended, declined, waiting, setup, approved.
async fn shop_counts(control: &PgPool) -> Result<ShopCounts, AppError> {
    let rows: Vec<(String, i64)> = sqlx::query_as(
        "SELECT standing, count(*) FROM (
             SELECT CASE
                 WHEN status = 'failed' THEN 'failed'
                 WHEN suspended_at IS NOT NULL THEN 'suspended'
                 WHEN access_status = 'declined' THEN 'declined'
                 WHEN access_status = 'pending' AND access_requested_at IS NOT NULL THEN 'waiting'
                 WHEN status = 'provisioning'
                      OR NOT (access_status = 'approved' OR access_requested_at IS NOT NULL)
                     THEN 'setup'
                 WHEN access_status = 'approved' THEN 'approved'
                 ELSE 'setup' END AS standing
             FROM kawave_control.businesses WHERE NOT internal
         ) shops GROUP BY standing",
    )
    .fetch_all(control)
    .await?;
    let mut counts = ShopCounts::default();
    for (standing, count) in rows {
        match standing.as_str() {
            "waiting" => counts.waiting = count,
            "setup" => counts.setup = count,
            "approved" => counts.approved = count,
            "declined" => counts.declined = count,
            "suspended" => counts.suspended = count,
            _ => counts.failed = count,
        }
    }
    Ok(counts)
}

pub async fn overview(state: &AppState, days: i32) -> Result<Overview, AppError> {
    if !matches!(days, 30 | 90) {
        return Err(AppError::validation("Choose 30 or 90 days."));
    }
    let control = require_pool(&state.control)?;
    let attention = attention(control).await?;
    let shops = shop_counts(control).await?;
    let people = sqlx::query_as::<_, PeopleCounts>(
        "SELECT
           count(DISTINCT s.identity_id)
             FILTER (WHERE s.last_seen_at > clock_timestamp() - interval '1 day') AS active_day,
           count(DISTINCT s.identity_id)
             FILTER (WHERE s.last_seen_at > clock_timestamp() - interval '7 days') AS active_week,
           count(DISTINCT s.identity_id) AS active_month,
           count(DISTINCT s.identity_id)
             FILTER (WHERE s.last_seen_at > clock_timestamp() - make_interval(mins => $1)
                       AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp())
               AS signed_in_now
         FROM kawave_control.sessions s
         JOIN kawave_control.businesses b ON b.business_id = s.business_id AND NOT b.internal
         WHERE s.last_seen_at > clock_timestamp() - interval '30 days'",
    )
    .bind(SIGNED_IN_NOW_MINUTES)
    .fetch_one(control)
    .await?;
    let signups = sqlx::query_as::<_, SignupCounts>(
        "SELECT
           count(*) FILTER (WHERE created_at > clock_timestamp() - interval '7 days') AS this_week,
           count(*) FILTER (WHERE created_at <= clock_timestamp() - interval '7 days')
               AS last_week
         FROM kawave_control.businesses
         WHERE NOT internal AND created_at > clock_timestamp() - interval '14 days'",
    )
    .fetch_one(control)
    .await?;
    let trend = sqlx::query_as::<_, TrendDay>(
        "WITH days AS (
             SELECT generate_series(
                        (clock_timestamp() AT TIME ZONE $1)::date - ($2 - 1),
                        (clock_timestamp() AT TIME ZONE $1)::date,
                        interval '1 day')::date AS day
         ), signups AS (
             SELECT (created_at AT TIME ZONE $1)::date AS day, count(*) AS signups
             FROM kawave_control.businesses
             WHERE NOT internal AND created_at > clock_timestamp() - make_interval(days => $2 + 1)
             GROUP BY 1
         )
         SELECT days.day, COALESCE(signups.signups, 0) AS signups, totals.value AS active_shops
         FROM days
         LEFT JOIN signups ON signups.day = days.day
         LEFT JOIN kawave_control.console_daily_totals totals
           ON totals.day = days.day AND totals.metric = 'active_shops'
         ORDER BY days.day",
    )
    .bind(TOTALS_ZONE)
    .bind(days)
    .fetch_all(control)
    .await?;
    let recent = activity_rows(
        control,
        &ActivityQuery {
            limit: RECENT_ROWS,
            ..ActivityQuery::default()
        },
    )
    .await?;
    Ok(Overview {
        attention,
        shops,
        people,
        signups,
        trend,
        recent,
        system: crate::auth::console::system::attention(Utc::now()).await,
    })
}

/// Worker pass: count yesterday (a `TOTALS_ZONE` date) once it has ended. A day
/// already counted is left alone, so the values never change. A shop or
/// person counts as active on a day when one of its sessions was opened
/// before the day ended and seen after it began, so a session used just
/// after midnight also counts for the day before.
pub async fn collect_daily_totals(control: &PgPool) -> Result<u64, AppError> {
    Ok(sqlx::query(
        "WITH span AS (
             SELECT day, day::timestamp AT TIME ZONE $1 AS starts,
                    (day + 1)::timestamp AT TIME ZONE $1 AS ends
             FROM (SELECT (clock_timestamp() AT TIME ZONE $1)::date - 1 AS day) yesterday
             WHERE NOT EXISTS (SELECT 1 FROM kawave_control.console_daily_totals t
                                WHERE t.day = yesterday.day)
         ), active AS (
             SELECT s.business_id, s.identity_id
             FROM kawave_control.sessions s
             JOIN kawave_control.businesses b ON b.business_id = s.business_id AND NOT b.internal
             CROSS JOIN span
             WHERE s.last_seen_at >= span.starts AND s.created_at < span.ends
         )
         INSERT INTO kawave_control.console_daily_totals (day, metric, value)
         SELECT span.day, totals.metric, totals.value
         FROM span
         CROSS JOIN LATERAL (VALUES
             ('signups', (SELECT count(*) FROM kawave_control.businesses b
                           WHERE NOT b.internal AND b.created_at >= span.starts
                             AND b.created_at < span.ends)),
             ('active_shops', (SELECT count(DISTINCT business_id) FROM active)),
             ('active_people', (SELECT count(DISTINCT identity_id) FROM active))
         ) AS totals (metric, value)
         ON CONFLICT (day, metric) DO NOTHING",
    )
    .bind(TOTALS_ZONE)
    .execute(control)
    .await?
    .rows_affected())
}

// ---------------------------------------------------------------------------
// Activity log

/// One `console_audit` row with the names it points at. Never a secret:
/// `before` and `after` are the safe summaries the change wrote.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct ActivityEntry {
    pub audit_id: String,
    pub occurred_at: DateTime<Utc>,
    pub actor_kind: String,
    pub actor_id: Option<String>,
    pub actor_name: Option<String>,
    pub action: String,
    pub target_kind: Option<String>,
    pub target_id: Option<String>,
    pub target_name: Option<String>,
    pub business_id: Option<String>,
    pub shop_name: Option<String>,
    pub reason: Option<String>,
    pub before: Option<Value>,
    pub after: Option<Value>,
    pub device_name: Option<String>,
    pub client_ip: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ActivityPage {
    pub entries: Vec<ActivityEntry>,
    /// Pass back as `cursor` for the next page; `None` on the last page.
    pub next_cursor: Option<String>,
}

/// The Activity log's filters as the browser sends them.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ActivityFilter {
    pub operator: Option<String>,
    pub shop: Option<String>,
    pub person: Option<String>,
    pub kind: Option<String>,
    /// Dates in the operator's time zone, both included.
    pub from: Option<NaiveDate>,
    pub to: Option<NaiveDate>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

/// Kinds of action the log filters by.
fn kind_patterns(kind: &str) -> Result<Vec<&'static str>, AppError> {
    Ok(match kind {
        "shops" => vec!["shop.%", "support.%"],
        "people" => vec!["person.%", "member.%", "invite.%"],
        "plans" => vec!["plan.%"],
        "console" => vec![
            "operator.%",
            "profile.%",
            "security.%",
            "setup.%",
            "sign_in%",
            "sign_out",
            "step_up%",
            "email.%",
            "team.%",
            "settings.%",
            "announcement.%",
        ],
        _ => return Err(AppError::validation("Choose a kind from the list.")),
    })
}

/// An id from a filter: plain letters, digits and dashes.
fn filter_id(raw: &str) -> Result<String, AppError> {
    let chars = raw.chars().count();
    if (1..=64).contains(&chars)
        && raw
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        Ok(raw.to_string())
    } else {
        Err(AppError::validation("Choose from the list."))
    }
}

fn parse_cursor(raw: &str) -> Result<(DateTime<Utc>, String), AppError> {
    let invalid = || AppError::validation("The page link is not valid. Start again.");
    let (time, id) = raw.split_once('|').ok_or_else(invalid)?;
    let time = DateTime::parse_from_rfc3339(time)
        .map_err(|_| invalid())?
        .with_timezone(&Utc);
    Ok((time, filter_id(id).map_err(|_| invalid())?))
}

fn cursor_of(entry: &ActivityEntry) -> String {
    format!(
        "{}|{}",
        entry
            .occurred_at
            .to_rfc3339_opts(chrono::SecondsFormat::Micros, true),
        entry.audit_id
    )
}

/// A checked filter, ready to bind.
#[derive(Debug, Clone, Default)]
struct ActivityQuery {
    operator: Option<String>,
    shop: Option<String>,
    person: Option<String>,
    kinds: Option<Vec<&'static str>>,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    zone: Option<String>,
    after: Option<(DateTime<Utc>, String)>,
    limit: i64,
}

impl ActivityQuery {
    fn parse(filter: &ActivityFilter, zone: &str, limit: i64) -> Result<Self, AppError> {
        if let (Some(from), Some(to)) = (filter.from, filter.to)
            && from > to
        {
            return Err(AppError::validation(
                "The start date is after the end date.",
            ));
        }
        let shop = match filter.shop.as_deref().filter(|s| !s.is_empty()) {
            Some(raw) => Some(
                canonical_business_id(raw)
                    .map_err(|_| AppError::validation("Choose a shop from the list."))?,
            ),
            None => None,
        };
        Ok(Self {
            operator: filter
                .operator
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(filter_id)
                .transpose()?,
            shop,
            person: filter
                .person
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(filter_id)
                .transpose()?,
            kinds: filter
                .kind
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(kind_patterns)
                .transpose()?,
            from: filter.from,
            to: filter.to,
            zone: Some(zone.to_string()),
            after: filter.cursor.as_deref().map(parse_cursor).transpose()?,
            limit,
        })
    }
}

async fn activity_rows(
    control: &PgPool,
    query: &ActivityQuery,
) -> Result<Vec<ActivityEntry>, AppError> {
    let (after_time, after_id) = match &query.after {
        Some((time, id)) => (Some(*time), Some(id.clone())),
        None => (None, None),
    };
    Ok(sqlx::query_as::<_, ActivityEntry>(
        "SELECT a.audit_id, a.occurred_at, a.actor_kind, a.actor_id,
                o.display_name AS actor_name, a.action, a.target_kind, a.target_id,
                CASE a.target_kind
                    WHEN 'person' THEN (SELECT COALESCE(NULLIF(i.display_name, ''),
                                                        i.email_normalized)
                                         FROM kawave_control.identities i
                                         WHERE i.identity_id = a.target_id)
                    WHEN 'operator' THEN (SELECT t.display_name
                                           FROM kawave_control.console_operators t
                                           WHERE t.operator_id = a.target_id)
                    WHEN 'business' THEN (SELECT b.display_name FROM kawave_control.businesses b
                                           WHERE b.business_id = a.target_id)
                    WHEN 'plan' THEN (SELECT p.name FROM kawave_control.console_plans p
                                       WHERE p.plan_id = a.target_id)
                    WHEN 'invitation' THEN (SELECT v.email_normalized
                                             FROM kawave_control.invitations v
                                             WHERE v.invitation_id = a.target_id)
                    WHEN 'console_operators' THEN (SELECT t.display_name
                                                    FROM kawave_control.console_operators t
                                                    WHERE t.operator_id = a.after->>'operator_id')
                    WHEN 'console_announcements' THEN (SELECT n.title_en
                                                        FROM kawave_control.console_announcements n
                                                        WHERE n.announcement_id = a.after->>'announcement_id')
                END AS target_name,
                a.business_id, shop.display_name AS shop_name, a.reason, a.before, a.after,
                a.device_name, host(a.client_ip) AS client_ip
         FROM kawave_control.console_audit a
         LEFT JOIN kawave_control.console_operators o
           ON a.actor_kind = 'operator' AND o.operator_id = a.actor_id
         LEFT JOIN kawave_control.businesses shop ON shop.business_id = a.business_id
         WHERE ($1::text IS NULL OR a.actor_id = $1)
           AND ($2::text IS NULL OR a.business_id = $2
                OR (a.target_kind = 'business' AND a.target_id = $2))
           AND ($3::text IS NULL OR (a.target_kind = 'person' AND a.target_id = $3))
           AND ($4::text[] IS NULL OR a.action LIKE ANY ($4))
           AND ($5::date IS NULL OR a.occurred_at >= $5::timestamp AT TIME ZONE $7)
           AND ($6::date IS NULL OR a.occurred_at < ($6 + 1)::timestamp AT TIME ZONE $7)
           AND ($8::timestamptz IS NULL OR (a.occurred_at, a.audit_id) < ($8, $9))
         ORDER BY a.occurred_at DESC, a.audit_id DESC
         LIMIT $10",
    )
    .bind(&query.operator)
    .bind(&query.shop)
    .bind(&query.person)
    .bind(&query.kinds)
    .bind(query.from)
    .bind(query.to)
    .bind(query.zone.as_deref().unwrap_or("UTC"))
    .bind(after_time)
    .bind(after_id)
    .bind(query.limit)
    .fetch_all(control)
    .await?)
}

/// One page of the log, newest first.
pub async fn activity(
    state: &AppState,
    session: &ConsoleSession,
    filter: &ActivityFilter,
) -> Result<ActivityPage, AppError> {
    let limit = filter
        .limit
        .unwrap_or(ACTIVITY_PAGE)
        .clamp(1, ACTIVITY_PAGE_MAX);
    let mut query = ActivityQuery::parse(filter, &session.operator.time_zone, limit + 1)?;
    query.limit = limit + 1;
    let control = require_pool(&state.control)?;
    let mut entries = activity_rows(control, &query).await?;
    let next_cursor = if entries.len() as i64 > limit {
        entries.truncate(limit as usize);
        entries.last().map(cursor_of)
    } else {
        None
    };
    Ok(ActivityPage {
        entries,
        next_cursor,
    })
}

/// The filtered log as CSV, newest first, at most `EXPORT_ROWS` rows. Every
/// cell is quoted and guarded against spreadsheet formulas.
pub async fn activity_csv(
    state: &AppState,
    session: &ConsoleSession,
    filter: &ActivityFilter,
) -> Result<String, AppError> {
    use crate::domain::csv::csv_text;
    let mut query = ActivityQuery::parse(filter, &session.operator.time_zone, EXPORT_ROWS)?;
    query.after = None;
    let control = require_pool(&state.control)?;
    let entries = activity_rows(control, &query).await?;
    let mut out = String::from("Time (UTC),Who,Action,Target,Shop,Reason,Device,Address\n");
    for entry in &entries {
        let who = entry
            .actor_name
            .clone()
            .unwrap_or_else(|| entry.actor_kind.clone());
        let cells = [
            entry
                .occurred_at
                .to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
            who,
            entry.action.clone(),
            entry
                .target_name
                .clone()
                .or_else(|| entry.target_id.clone())
                .unwrap_or_default(),
            entry.shop_name.clone().unwrap_or_default(),
            entry.reason.clone().unwrap_or_default(),
            entry.device_name.clone().unwrap_or_default(),
            entry.client_ip.clone().unwrap_or_default(),
        ];
        let line: Vec<String> = cells.iter().map(|cell| csv_text(cell)).collect();
        out.push_str(&line.join(","));
        out.push('\n');
    }
    Ok(out)
}

/// A Console account for the Activity log's filter.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct OperatorOption {
    pub operator_id: String,
    pub display_name: String,
    pub email: String,
}

pub async fn list_operators(state: &AppState) -> Result<Vec<OperatorOption>, AppError> {
    let control = require_pool(&state.control)?;
    Ok(sqlx::query_as::<_, OperatorOption>(
        "SELECT operator_id, display_name, email_normalized AS email
         FROM kawave_control.console_operators
         ORDER BY lower(display_name), operator_id",
    )
    .fetch_all(control)
    .await?)
}

// ---------------------------------------------------------------------------
// Sign-in watch

/// A person who cannot sign in until a wait ends or the Console unlocks
/// them (the person unlock action).
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct LockedPerson {
    pub identity_id: String,
    pub email: String,
    pub display_name: String,
    pub code_locked_until: Option<DateTime<Utc>>,
    pub sign_in_blocked_until: Option<DateTime<Utc>>,
    /// The shops the person is active in, by name.
    pub shops: Vec<String>,
}

/// One shop with people signed in now.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct SignedInShop {
    pub business_id: String,
    pub shop_name: String,
    pub internal: bool,
    pub people: i64,
    pub sessions: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct SignInWatch {
    pub locked: Vec<LockedPerson>,
    pub signed_in: Vec<SignedInShop>,
    /// Wrong Console sign-ins in the last 24 hours.
    pub console_failed_day: i64,
}

pub async fn sign_ins(state: &AppState) -> Result<SignInWatch, AppError> {
    let control = require_pool(&state.control)?;
    let locked = sqlx::query_as::<_, LockedPerson>(concat!(
        "WITH locked AS (",
        locked_people_sql!(),
        ")
         SELECT i.identity_id, i.email_normalized AS email, i.display_name,
                max(l.code_locked_until) AS code_locked_until,
                max(l.sign_in_blocked_until) AS sign_in_blocked_until,
                COALESCE((SELECT array_agg(b.display_name ORDER BY b.display_name)
                          FROM kawave_control.memberships m
                          JOIN kawave_control.businesses b ON b.business_id = m.business_id
                          WHERE m.identity_id = i.identity_id AND m.status = 'active'),
                         '{}') AS shops
         FROM locked l
         JOIN kawave_control.identities i ON i.identity_id = l.identity_id
         GROUP BY i.identity_id, i.email_normalized, i.display_name
         ORDER BY i.email_normalized
         LIMIT $1"
    ))
    .bind(WATCH_LIMIT)
    .fetch_all(control)
    .await?;
    let signed_in = sqlx::query_as::<_, SignedInShop>(
        "SELECT b.business_id, b.display_name AS shop_name, b.internal,
                count(DISTINCT s.identity_id) AS people, count(*) AS sessions
         FROM kawave_control.sessions s
         JOIN kawave_control.businesses b ON b.business_id = s.business_id
         WHERE s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
           AND s.last_seen_at > clock_timestamp() - make_interval(mins => $1)
         GROUP BY b.business_id, b.display_name, b.internal
         ORDER BY people DESC, lower(b.display_name), b.business_id
         LIMIT $2",
    )
    .bind(SIGNED_IN_NOW_MINUTES)
    .bind(WATCH_LIMIT)
    .fetch_all(control)
    .await?;
    let console_failed_day: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.console_audit
         WHERE action = 'sign_in.failed'
           AND occurred_at > clock_timestamp() - interval '24 hours'",
    )
    .fetch_one(control)
    .await?;
    Ok(SignInWatch {
        locked,
        signed_in,
        console_failed_day,
    })
}

/// End every open session in one shop (a table action with the code
/// again). The shop's active owners are told when anyone was signed out.
pub async fn sign_out_shop(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let mut tx = open_or_replay!(begin(
        state,
        session,
        &business_id,
        &action.idempotency_key,
        "shop.sign_out",
        true
    ));
    let shop = lock_shop_tx(&mut tx, &business_id).await?;
    let ended = sqlx::query(
        "UPDATE kawave_control.sessions SET revoked_at = clock_timestamp()
         WHERE business_id = $1 AND revoked_at IS NULL AND expires_at > clock_timestamp()",
    )
    .bind(&business_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    let response = json!({ "sessions_ended": ended });
    Entry::by(session, "shop.sign_out")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    if ended > 0
        && let Some(mail) = state.lifecycle.resolve_console_mail()
    {
        for owner in owner_emails_tx(&mut tx, &business_id).await? {
            mail::queue_shop_notice_tx(
                &mut tx,
                &mail,
                &owner,
                &shop.shop_name,
                ShopNotice::SignedOut,
                &action.reason,
                false,
            )
            .await?;
        }
    }
    tx.commit().await?;
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn activity_kinds_are_a_fixed_list() {
        assert_eq!(kind_patterns("plans").expect("known"), vec!["plan.%"]);
        assert!(
            kind_patterns("people")
                .expect("known")
                .contains(&"invite.%")
        );
        assert!(kind_patterns("everything").is_err());
    }

    #[test]
    fn cursors_round_trip_and_refuse_junk() {
        let at = DateTime::parse_from_rfc3339("2026-10-24T08:15:30.123456Z")
            .expect("time")
            .with_timezone(&Utc);
        let entry = ActivityEntry {
            audit_id: "abc-123".into(),
            occurred_at: at,
            actor_kind: "system".into(),
            actor_id: None,
            actor_name: None,
            action: "shop.setup_nudge".into(),
            target_kind: None,
            target_id: None,
            target_name: None,
            business_id: None,
            shop_name: None,
            reason: None,
            before: None,
            after: None,
            device_name: None,
            client_ip: None,
        };
        let (time, id) = parse_cursor(&cursor_of(&entry)).expect("round trip");
        assert_eq!((time, id.as_str()), (at, "abc-123"));
        assert!(parse_cursor("yesterday|abc").is_err());
        assert!(parse_cursor("2026-10-24T08:15:30Z|a b").is_err());
        assert!(parse_cursor("no-bar").is_err());
    }

    #[test]
    fn filters_refuse_odd_ids_and_backward_dates() {
        let filter = ActivityFilter {
            person: Some("x'; drop".into()),
            ..ActivityFilter::default()
        };
        assert!(ActivityQuery::parse(&filter, "UTC", 10).is_err());
        let filter = ActivityFilter {
            from: NaiveDate::from_ymd_opt(2026, 10, 24),
            to: NaiveDate::from_ymd_opt(2026, 10, 1),
            ..ActivityFilter::default()
        };
        assert!(ActivityQuery::parse(&filter, "UTC", 10).is_err());
        let filter = ActivityFilter {
            shop: Some("not-a-shop".into()),
            ..ActivityFilter::default()
        };
        assert!(ActivityQuery::parse(&filter, "UTC", 10).is_err());
    }
}

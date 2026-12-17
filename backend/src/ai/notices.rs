//! Emails to a shop's owners about AI (`docs/specs/ai.md`, Emails to
//! owners). The minute pass finds what is due and queues it once: the
//! `ai_notices` row and the emails are written together. Nothing is marked
//! while email is off, and only recent events are told, so turning email on
//! never sends old news. English only, like every email from Kawave to an
//! owner.

use chrono::{DateTime, Duration, Utc};
use sqlx::{Postgres, Transaction};

use super::plans::{ENDING_DAYS, money_text};
use crate::AppState;
use crate::auth::console::mail::{plain, queue_tx};
use crate::auth::console::shop_actions::owner_emails_tx;
use crate::auth::lifecycle::MailCtx;
use crate::domain::plan_limits::ai_questions_by_shop;
use crate::error::AppError;

/// Older events are not told any more.
const RECENT_DAYS: i32 = 7;
const LAST_CALL_DAYS: i64 = 3;

#[derive(sqlx::FromRow)]
struct Shop {
    shop_name: String,
    schema_name: String,
}

/// One email to send: the notices it settles, the first being its own.
struct Due {
    business_id: String,
    notices: Vec<(&'static str, String)>,
    news: News,
}

enum News {
    Paid {
        plan_name: String,
        extra: bool,
        questions: i32,
        months: i32,
        amount: String,
    },
    Ends(DateTime<Utc>),
    Ended(DateTime<Utc>),
    Used {
        all: bool,
        questions: i32,
        resets_at: DateTime<Utc>,
        more_after: bool,
    },
    KeyStopped {
        no_credit: bool,
    },
}

/// Queue every email that is due. Returns how many notices were told.
pub(crate) async fn send_due(state: &AppState) -> Result<usize, AppError> {
    let Some(mail) = state.lifecycle.resolve_console_mail() else {
        return Ok(0);
    };
    let control = crate::db::require_pool(&state.control)?;
    // One kind's or one shop's trouble never stops the others' emails.
    let mut due = Vec::new();
    for (kind, found) in [
        ("paid", paid(control).await),
        ("ending", ending(control).await),
        ("used", used(control).await),
        ("key_stopped", key_stopped(control).await),
    ] {
        match found {
            Ok(found) => due.extend(found),
            Err(error) => {
                tracing::warn!(kind, code = error.code, "AI emails could not be looked for");
            }
        }
    }
    let mut told = 0;
    for one in due {
        match queue(control, &mail, &one).await {
            Ok(true) => told += 1,
            Ok(false) => {}
            Err(error) => tracing::warn!(code = error.code, "an AI email was not queued"),
        }
    }
    Ok(told)
}

async fn queue(control: &sqlx::PgPool, mail: &MailCtx, one: &Due) -> Result<bool, AppError> {
    let mut tx = control.begin().await?;
    let told = tell(&mut tx, mail, one).await?;
    if told {
        tx.commit().await?;
    }
    Ok(told)
}

#[derive(sqlx::FromRow)]
struct PaidRow {
    payment_id: String,
    business_id: String,
    kind: String,
    plan_name: String,
    months: i32,
    questions: i32,
    amount: rust_decimal::Decimal,
    currency: String,
}

async fn paid(control: &sqlx::PgPool) -> Result<Vec<Due>, AppError> {
    let rows: Vec<PaidRow> = sqlx::query_as(
        "SELECT p.payment_id, p.business_id, p.kind, p.plan_name, p.months, p.questions, p.amount,
                p.currency
         FROM kawave_control.ai_payments p
         WHERE p.kind <> 'reversal'
           AND p.created_at > clock_timestamp() - make_interval(days => $1)
           AND NOT EXISTS (SELECT 1 FROM kawave_control.ai_payments r
                            WHERE r.reverses_payment_id = p.payment_id)
           AND NOT EXISTS (SELECT 1 FROM kawave_control.ai_notices n
                            WHERE n.notice_key = 'paid:' || p.payment_id)
         ORDER BY p.created_at",
    )
    .bind(RECENT_DAYS)
    .fetch_all(control)
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| Due {
            business_id: row.business_id,
            notices: vec![("paid", format!("paid:{}", row.payment_id))],
            news: News::Paid {
                plan_name: row.plan_name,
                extra: row.kind == "extra",
                questions: row.questions,
                months: row.months,
                amount: format!("{} {}", row.currency, money_text(row.amount, &row.currency)),
            },
        })
        .collect())
}

/// The last plan month of each shop on Kawave AI, near or just past its
/// end. The last one has no later term after it. A term that had one until a
/// reversal took it away ended unnoticed, and a reversal sends nothing.
async fn ending(control: &sqlx::PgPool) -> Result<Vec<Due>, AppError> {
    let rows: Vec<(String, String, DateTime<Utc>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT business_id, allowance_id, ends_at, now FROM (
             SELECT DISTINCT ON (a.business_id) a.business_id, a.allowance_id, a.ends_at,
                    clock_timestamp() AS now
             FROM kawave_control.ai_allowances a
             JOIN kawave_control.ai_settings s
               ON s.business_id = a.business_id AND s.payer = 'kawave'
             WHERE a.source = 'plan' AND a.cancelled_at IS NULL
             ORDER BY a.business_id, a.ends_at DESC, a.allowance_id DESC) last
         WHERE ends_at > now - make_interval(days => $1)
           AND ends_at <= now + make_interval(days => $2)
           AND NOT (ends_at <= now AND EXISTS (
                 SELECT 1 FROM kawave_control.ai_allowances later
                  WHERE later.business_id = last.business_id AND later.source = 'plan'
                    AND later.ends_at > last.ends_at AND later.cancelled_at > last.ends_at))",
    )
    .bind(RECENT_DAYS)
    .bind(i32::try_from(ENDING_DAYS).unwrap_or(14))
    .fetch_all(control)
    .await?;
    let known = known(control, &["ends_14", "ends_3", "ended"]).await?;
    // A shop whose own plan includes questions loses no answers when an AI
    // plan paid for earlier ends, and is offered no new one.
    let included: std::collections::HashSet<String> = if rows.is_empty() {
        Default::default()
    } else {
        let mut conn = control.acquire().await?;
        ai_questions_by_shop(&mut conn)
            .await?
            .into_iter()
            .map(|(business_id, ..)| business_id)
            .collect()
    };
    Ok(rows
        .into_iter()
        .filter(|(business_id, ..)| !included.contains(business_id))
        .filter_map(|(business_id, allowance_id, ends_at, now)| {
            let notices: &[&'static str] = match ends_at - now {
                left if left <= Duration::zero() => &["ended"],
                // Close to the end one email is enough.
                left if left <= Duration::days(LAST_CALL_DAYS) => &["ends_3", "ends_14"],
                _ => &["ends_14"],
            };
            let notices: Vec<_> = notices
                .iter()
                .map(|kind| (*kind, format!("{kind}:{allowance_id}")))
                .collect();
            (!known.contains(&notices[0].1)).then(|| Due {
                business_id,
                news: if notices[0].0 == "ended" {
                    News::Ended(ends_at)
                } else {
                    News::Ends(ends_at)
                },
                notices,
            })
        })
        .collect())
}

#[derive(sqlx::FromRow)]
struct UsedRow {
    business_id: String,
    allowance_id: String,
    included: bool,
    questions: i32,
    ends_at: DateTime<Utc>,
    answered: i64,
    more_after: bool,
}

/// Running months, of a paid AI plan or of the questions in the shop's own
/// plan, of shops on Kawave AI with 80% or more answered.
async fn used(control: &sqlx::PgPool) -> Result<Vec<Due>, AppError> {
    let rows: Vec<UsedRow> = sqlx::query_as(
        "SELECT * FROM (
             SELECT a.business_id, a.allowance_id, a.source = 'included' AS included,
                    a.questions, COALESCE(last.ends_at, a.ends_at) AS ends_at,
                    (SELECT count(*) FROM kawave_control.ai_usage u
                      WHERE u.allowance_id = a.allowance_id AND u.status = 'answered') AS answered,
                    (a.source = 'included' AND last.ends_at IS NULL)
                    OR EXISTS (SELECT 1 FROM kawave_control.ai_allowances later
                             WHERE later.business_id = a.business_id AND later.source = 'plan'
                               AND later.cancelled_at IS NULL AND later.ends_at > a.ends_at)
                        AS more_after
             FROM kawave_control.ai_allowances a
             JOIN kawave_control.ai_settings s
               ON s.business_id = a.business_id AND s.payer = 'kawave'
             -- A trial that ends this month, with no questions in the plan
             -- after it.
             LEFT JOIN LATERAL (
                 SELECT b.trial_ends_at AS ends_at FROM kawave_control.business_plans b
                  WHERE a.source = 'included' AND b.business_id = a.business_id
                    AND b.trial_ends_at > clock_timestamp() AND b.trial_ends_at <= a.ends_at
                    AND NOT EXISTS (SELECT 1 FROM kawave_control.console_plans p
                                     WHERE p.is_default AND p.ai_questions_per_month > 0)
             ) last ON true
             WHERE a.source IN ('plan', 'included') AND a.cancelled_at IS NULL
               AND a.starts_at <= clock_timestamp() AND a.ends_at > clock_timestamp()
               -- An AI plan beside the included ones goes on answering, and
               -- tells of its own end.
               AND NOT (a.source = 'included' AND EXISTS (
                     SELECT 1 FROM kawave_control.ai_allowances paid
                      WHERE paid.business_id = a.business_id AND paid.source = 'plan'
                        AND paid.cancelled_at IS NULL AND paid.starts_at <= clock_timestamp()
                        AND paid.ends_at > clock_timestamp()))) month
         WHERE included OR answered * 100 >= questions::bigint * 80",
    )
    .fetch_all(control)
    .await?;
    // The plan in force says how many are included, not the number kept with
    // the last question taken.
    let included: std::collections::HashMap<String, i32> = if rows.iter().any(|row| row.included) {
        let mut conn = control.acquire().await?;
        ai_questions_by_shop(&mut conn)
            .await?
            .into_iter()
            .map(|(business_id, _, questions)| (business_id, questions))
            .collect()
    } else {
        Default::default()
    };
    let known = known(control, &["used_80", "used_100"]).await?;
    Ok(rows
        .into_iter()
        .filter_map(|mut row| {
            if row.included {
                row.questions = *included.get(&row.business_id)?;
                if row.answered * 100 < i64::from(row.questions) * 80 {
                    return None;
                }
            }
            let all = row.answered >= i64::from(row.questions);
            let kinds: &[&'static str] = if all {
                &["used_100", "used_80"]
            } else {
                &["used_80"]
            };
            let notices: Vec<_> = kinds
                .iter()
                .map(|kind| {
                    // A plan with another number is told about anew.
                    let key = if row.included {
                        format!("{kind}:{}:{}", row.allowance_id, row.questions)
                    } else {
                        format!("{kind}:{}", row.allowance_id)
                    };
                    (*kind, key)
                })
                .collect();
            (!known.contains(&notices[0].1)).then_some(Due {
                business_id: row.business_id,
                notices,
                news: News::Used {
                    all,
                    questions: row.questions,
                    resets_at: row.ends_at,
                    more_after: row.more_after,
                },
            })
        })
        .collect())
}

/// Keys that stopped working. The key and the moment it stopped name the
/// notice, so the next one goes only after the key worked again.
async fn key_stopped(control: &sqlx::PgPool) -> Result<Vec<Due>, AppError> {
    let rows: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT k.business_id, k.status,
                'key_stopped:' || k.key_id || ':'
                    || (extract(epoch FROM k.failing_since) * 1000000)::bigint AS notice_key
         FROM kawave_control.ai_keys k
         JOIN kawave_control.ai_settings s
           ON s.business_id = k.business_id AND s.payer = 'own_key'
         WHERE k.status <> 'ok'
           AND k.failing_since > clock_timestamp() - make_interval(days => $1)",
    )
    .bind(RECENT_DAYS)
    .fetch_all(control)
    .await?;
    let known = known(control, &["key_stopped"]).await?;
    Ok(rows
        .into_iter()
        .filter(|(_, _, key)| !known.contains(key))
        .map(|(business_id, status, key)| Due {
            business_id,
            notices: vec![("key_stopped", key)],
            news: News::KeyStopped {
                no_credit: status == "no_credit",
            },
        })
        .collect())
}

/// Notices told lately, to skip them without opening a transaction each
/// minute. `tell` decides for good.
async fn known(
    control: &sqlx::PgPool,
    kinds: &[&str],
) -> Result<std::collections::HashSet<String>, AppError> {
    let keys: Vec<String> = sqlx::query_scalar(
        "SELECT notice_key FROM kawave_control.ai_notices
         WHERE kind = ANY($1) AND queued_at > clock_timestamp() - interval '40 days'",
    )
    .bind(kinds)
    .fetch_all(control)
    .await?;
    Ok(keys.into_iter().collect())
}

/// Write the notices and the emails. `false` when it was told before, or
/// the shop is closed, paused or has no owner to tell: then nothing is
/// written.
async fn tell(
    tx: &mut Transaction<'_, Postgres>,
    mail: &MailCtx,
    due: &Due,
) -> Result<bool, AppError> {
    let shop: Option<Shop> = sqlx::query_as(
        "SELECT display_name AS shop_name, schema_name FROM kawave_control.businesses
         WHERE business_id = $1 AND status = 'ready' AND closed_at IS NULL
           AND suspended_at IS NULL",
    )
    .bind(&due.business_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(shop) = shop else { return Ok(false) };
    let owners = owner_emails_tx(tx, &due.business_id).await?;
    if owners.is_empty() {
        return Ok(false);
    }
    for (place, (kind, key)) in due.notices.iter().enumerate() {
        let new = sqlx::query(
            "INSERT INTO kawave_control.ai_notices (notice_key, business_id, kind)
             VALUES ($1, $2, $3) ON CONFLICT (notice_key) DO NOTHING",
        )
        .bind(key)
        .bind(&due.business_id)
        .bind(*kind)
        .execute(&mut **tx)
        .await?
        .rows_affected()
            == 1;
        if place == 0 && !new {
            return Ok(false);
        }
    }
    let day = match due.news {
        News::Ends(at) | News::Ended(at) | News::Used { resets_at: at, .. } => {
            shop_day(tx, &shop.schema_name, at).await?
        }
        News::Paid { .. } | News::KeyStopped { .. } => String::new(),
    };
    let (subject, paragraphs) = words(&plain(&shop.shop_name), &due.news, &day);
    let (kind, key) = &due.notices[0];
    let purpose = format!("ai_{kind}");
    let url = format!("{}/settings/ai", mail.app_url.trim_end_matches('/'));
    for owner in owners {
        queue_tx(
            tx,
            mail,
            &owner,
            subject.clone(),
            &paragraphs,
            Some(("Open AI settings", &url)),
            // One email per owner and notice, whatever happens to the pass.
            format!(
                "ai-{}",
                crate::domain::ledger::hash_payload(&serde_json::json!([key, owner]))
            ),
            &purpose,
            24 * 3,
        )
        .await?;
    }
    Ok(true)
}

/// The calendar day of a moment in the shop's own time zone.
async fn shop_day(
    tx: &mut Transaction<'_, Postgres>,
    schema: &str,
    at: DateTime<Utc>,
) -> Result<String, AppError> {
    crate::tenancy::validate_tenant_schema(schema)?;
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT to_char($1::timestamptz AT TIME ZONE time_zone, 'FMDD FMMonth YYYY')
         FROM \"{schema}\".shop_settings WHERE id = 1"
    )))
    .bind(at)
    .fetch_one(&mut **tx)
    .await?)
}

fn words(shop: &str, news: &News, day: &str) -> (String, Vec<String>) {
    let renew = "Choose a plan in Settings to keep AI answers on. Everything else in your shop works as before.";
    match news {
        News::Paid {
            plan_name,
            extra,
            questions,
            months,
            amount,
        } => (
            format!("Payment received for {shop}"),
            vec![
                format!(
                    "Kawave received {amount} from {shop} for {}.",
                    plain(plan_name)
                ),
                if *extra {
                    format!("You have {questions} extra AI questions. They work for 12 months.")
                } else if *months == 1 {
                    format!("It gives {questions} AI questions for 1 month.")
                } else {
                    format!("It gives {questions} AI questions a month for {months} months.")
                },
            ],
        ),
        News::Ends(_) => (
            format!("The AI plan of {shop} ends on {day}"),
            vec![
                format!("The AI plan of {shop} ends on {day} and nothing is paid after it."),
                renew.to_string(),
            ],
        ),
        News::Ended(_) => (
            format!("The AI plan of {shop} has ended"),
            vec![
                format!("The AI plan of {shop} ended on {day}."),
                renew.to_string(),
            ],
        ),
        News::Used {
            all,
            questions,
            more_after,
            ..
        } => {
            let next = if *more_after {
                format!("New questions start on {day}.")
            } else {
                format!("This plan ends on {day}.")
            };
            if *all {
                (
                    format!("{shop} has used all its AI questions"),
                    vec![
                        format!("{shop} has used all {questions} questions of this plan month. {next}"),
                        "Until then, agents answer only from extra questions, if you have any. You can ask for more in Settings.".to_string(),
                    ],
                )
            } else {
                (
                    format!("{shop} has used most of its AI questions"),
                    vec![
                        format!(
                            "{shop} has used 80% of its {questions} questions of this plan month. {next}"
                        ),
                        "You can ask for more in Settings.".to_string(),
                    ],
                )
            }
        }
        News::KeyStopped { no_credit } => (
            format!("The AI key of {shop} stopped working"),
            vec![
                if *no_credit {
                    format!(
                        "The AI provider says the account behind {shop}'s key has no credit left, so agents cannot answer."
                    )
                } else {
                    format!("The AI provider refused {shop}'s key, so agents cannot answer.")
                },
                "Check the key in Settings, or add a new one.".to_string(),
            ],
        ),
    }
}

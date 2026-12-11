//! Each person's notification choices (12 Dec 2026, migration 0137): in-app
//! and email per event, presets, a daily summary and quiet hours.
//!
//! The four 0091 switches stay the only source for the emails that exist:
//! `payment_received`, `invoice_overdue` and `quote_decided` are those
//! events' `email` channel here, and `weekly_summary` is its own field, so
//! `/api/account/notifications` and the staff email sweep read and write the
//! same values. Everything else is stored for the screens; no sender reads it
//! yet.
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::error::AppError;
use crate::ids::new_id;

pub const EVENTS: [&str; 7] = [
    "online_order",
    "quote_decided",
    "invoice_overdue",
    "payment_received",
    "item_low",
    "purchase_received",
    "new_device_sign_in",
];
/// The events "focused" keeps on.
const FOCUSED: [&str; 4] = [
    "quote_decided",
    "invoice_overdue",
    "payment_received",
    "new_device_sign_in",
];
const PRESETS: [&str; 4] = ["everything", "focused", "none", "custom"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Channels {
    pub in_app: bool,
    pub email: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DailySummary {
    pub enabled: bool,
    pub time: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuietHours {
    pub enabled: bool,
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Preferences {
    pub events: BTreeMap<String, Channels>,
    pub preset_in_app: String,
    pub preset_email: String,
    pub weekly_summary: bool,
    pub daily_summary: DailySummary,
    pub quiet_hours: QuietHours,
    pub version: i32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PreferencesWrite {
    #[serde(default)]
    pub events: BTreeMap<String, Channels>,
    pub preset_in_app: Option<String>,
    pub preset_email: Option<String>,
    pub weekly_summary: Option<bool>,
    pub daily_summary: Option<DailySummary>,
    pub quiet_hours: Option<QuietHours>,
    pub expected_version: i32,
}

type Row = (
    bool,
    bool,
    bool,
    bool,
    sqlx::types::Json<Value>,
    String,
    String,
    bool,
    String,
    bool,
    String,
    String,
    i32,
);

fn default_email(event: &str) -> bool {
    matches!(
        event,
        "quote_decided" | "invoice_overdue" | "payment_received" | "new_device_sign_in"
    )
}

fn from_row(row: Option<Row>) -> Preferences {
    let Some((
        payment_received,
        invoice_overdue,
        quote_decided,
        weekly_summary,
        channels,
        preset_in_app,
        preset_email,
        daily_enabled,
        daily_time,
        quiet_enabled,
        quiet_from,
        quiet_to,
        version,
    )) = row
    else {
        return from_row(Some((
            true,
            true,
            true,
            false,
            sqlx::types::Json(json!({})),
            "everything".into(),
            "custom".into(),
            false,
            "08:00".into(),
            false,
            "22:00".into(),
            "07:00".into(),
            1,
        )));
    };
    let events = EVENTS
        .into_iter()
        .map(|event| {
            let stored = channels.0.get(event);
            let flag = |name: &str, default: bool| {
                stored
                    .and_then(|value| value.get(name))
                    .and_then(Value::as_bool)
                    .unwrap_or(default)
            };
            let email = match event {
                "payment_received" => payment_received,
                "invoice_overdue" => invoice_overdue,
                "quote_decided" => quote_decided,
                _ => flag("email", default_email(event)),
            };
            (
                event.to_owned(),
                Channels {
                    in_app: flag("in_app", true),
                    email,
                },
            )
        })
        .collect();
    Preferences {
        events,
        preset_in_app,
        preset_email,
        weekly_summary,
        daily_summary: DailySummary {
            enabled: daily_enabled,
            time: daily_time,
        },
        quiet_hours: QuietHours {
            enabled: quiet_enabled,
            from: quiet_from,
            to: quiet_to,
        },
        version,
    }
}

async fn load(executor: impl sqlx::PgExecutor<'_>, user_id: &str) -> Result<Preferences, AppError> {
    let row: Option<Row> = sqlx::query_as(
        "SELECT payment_received, invoice_overdue, quote_decided, weekly_summary, channels,
                preset_in_app, preset_email, daily_summary_enabled, daily_summary_time,
                quiet_hours_enabled, quiet_hours_from, quiet_hours_to, version
         FROM user_notification_preferences WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(executor)
    .await?;
    Ok(from_row(row))
}

pub async fn read(pool: &PgPool, user_id: &str) -> Result<Preferences, AppError> {
    load(pool, user_id).await
}

fn clock(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 5
        && bytes[2] == b':'
        && value[..2].parse::<u8>().is_ok_and(|hour| hour < 24)
        && value[3..].parse::<u8>().is_ok_and(|minute| minute < 60)
        && value[..2]
            .bytes()
            .chain(value[3..].bytes())
            .all(|b| b.is_ascii_digit())
}

fn preset(value: Option<String>, current: &str) -> Result<String, AppError> {
    let value = value.unwrap_or_else(|| current.to_owned());
    if PRESETS.contains(&value.as_str()) {
        Ok(value)
    } else {
        Err(AppError::validation(
            "Choose Everything, Focused, None or Custom.",
        ))
    }
}

/// The new choices: events sent replace those events; a preset other than
/// `custom` sets every event's channel to match it.
fn apply(before: &Preferences, write: PreferencesWrite) -> Result<Preferences, AppError> {
    let mut events = before.events.clone();
    for (event, channels) in write.events {
        if !EVENTS.contains(&event.as_str()) {
            return Err(AppError::validation(format!(
                "\"{event}\" is not a notification."
            )));
        }
        events.insert(event, channels);
    }
    // A preset sent now sets that channel for every event; an event changed
    // by hand without one makes that channel's preset `custom`.
    let in_app_sent = write.preset_in_app.is_some();
    let email_sent = write.preset_email.is_some();
    let mut preset_in_app = preset(write.preset_in_app, &before.preset_in_app)?;
    let mut preset_email = preset(write.preset_email, &before.preset_email)?;
    let differs = |pick: fn(&Channels) -> bool| {
        events
            .iter()
            .any(|(event, channels)| before.events.get(event).map(pick) != Some(pick(channels)))
    };
    if !in_app_sent && differs(|channels| channels.in_app) {
        preset_in_app = "custom".into();
    }
    if !email_sent && differs(|channels| channels.email) {
        preset_email = "custom".into();
    }
    for (event, channels) in &mut events {
        let wanted = |preset: &str, sent: bool, current: bool| match preset {
            _ if !sent => current,
            "everything" => true,
            "focused" => FOCUSED.contains(&event.as_str()),
            "none" => false,
            _ => current,
        };
        channels.in_app = wanted(&preset_in_app, in_app_sent, channels.in_app);
        channels.email = wanted(&preset_email, email_sent, channels.email);
    }
    let daily_summary = write
        .daily_summary
        .unwrap_or_else(|| before.daily_summary.clone());
    let quiet_hours = write
        .quiet_hours
        .unwrap_or_else(|| before.quiet_hours.clone());
    if !clock(&daily_summary.time) || !clock(&quiet_hours.from) || !clock(&quiet_hours.to) {
        return Err(AppError::validation("Choose a time as HH:MM."));
    }
    Ok(Preferences {
        events,
        preset_in_app,
        preset_email,
        weekly_summary: write.weekly_summary.unwrap_or(before.weekly_summary),
        daily_summary,
        quiet_hours,
        version: before.version,
    })
}

pub async fn update(
    pool: &PgPool,
    user_id: &str,
    write: PreferencesWrite,
) -> Result<Preferences, AppError> {
    let mut tx = pool.begin().await?;
    super::business_lock::lock_business_key(&mut tx, &format!("notifications:{user_id}")).await?;
    let before = load(&mut *tx, user_id).await?;
    let expected = write.expected_version;
    let after = apply(&before, write)?;
    if after == before {
        tx.commit().await?;
        return Ok(before);
    }
    if before.version != expected {
        return Err(AppError::version_conflict(before.version));
    }
    let channels: BTreeMap<&str, Channels> = after
        .events
        .iter()
        .map(|(event, channels)| (event.as_str(), *channels))
        .collect();
    let email = |event: &str| after.events.get(event).is_some_and(|c| c.email);
    sqlx::query(
        "INSERT INTO user_notification_preferences
            (user_id, payment_received, invoice_overdue, quote_decided, weekly_summary, channels,
             preset_in_app, preset_email, daily_summary_enabled, daily_summary_time,
             quiet_hours_enabled, quiet_hours_from, quiet_hours_to, version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 2)
         ON CONFLICT (user_id) DO UPDATE
         SET payment_received = EXCLUDED.payment_received,
             invoice_overdue = EXCLUDED.invoice_overdue,
             quote_decided = EXCLUDED.quote_decided,
             weekly_summary = EXCLUDED.weekly_summary,
             channels = EXCLUDED.channels,
             preset_in_app = EXCLUDED.preset_in_app,
             preset_email = EXCLUDED.preset_email,
             daily_summary_enabled = EXCLUDED.daily_summary_enabled,
             daily_summary_time = EXCLUDED.daily_summary_time,
             quiet_hours_enabled = EXCLUDED.quiet_hours_enabled,
             quiet_hours_from = EXCLUDED.quiet_hours_from,
             quiet_hours_to = EXCLUDED.quiet_hours_to,
             version = user_notification_preferences.version + 1,
             updated_at = now()",
    )
    .bind(user_id)
    .bind(email("payment_received"))
    .bind(email("invoice_overdue"))
    .bind(email("quote_decided"))
    .bind(after.weekly_summary)
    .bind(sqlx::types::Json(&channels))
    .bind(&after.preset_in_app)
    .bind(&after.preset_email)
    .bind(after.daily_summary.enabled)
    .bind(&after.daily_summary.time)
    .bind(after.quiet_hours.enabled)
    .bind(&after.quiet_hours.from)
    .bind(&after.quiet_hours.to)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'user.notification_preferences', 'user', $2, $3)",
    )
    .bind(new_id())
    .bind(user_id)
    .bind(json!({
        "events": channels,
        "preset_in_app": after.preset_in_app,
        "preset_email": after.preset_email,
        "weekly_summary": after.weekly_summary,
        "daily_summary": after.daily_summary,
        "quiet_hours": after.quiet_hours,
    }))
    .execute(&mut *tx)
    .await?;
    let saved = load(&mut *tx, user_id).await?;
    tx.commit().await?;
    Ok(saved)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write() -> PreferencesWrite {
        PreferencesWrite {
            events: BTreeMap::new(),
            preset_in_app: None,
            preset_email: None,
            weekly_summary: None,
            daily_summary: None,
            quiet_hours: None,
            expected_version: 1,
        }
    }

    #[test]
    fn defaults_match_the_old_switches_and_presets_set_every_event() {
        let before = from_row(None);
        assert_eq!(before.events.len(), EVENTS.len());
        assert!(before.events["payment_received"].email);
        assert!(!before.events["online_order"].email);
        assert!(!before.weekly_summary);
        let focused = apply(
            &before,
            PreferencesWrite {
                preset_email: Some("focused".into()),
                ..write()
            },
        )
        .unwrap();
        assert!(focused.events["new_device_sign_in"].email);
        assert!(!focused.events["item_low"].email);
        assert!(focused.events["item_low"].in_app);
    }

    #[test]
    fn unknown_events_presets_and_times_are_refused() {
        let before = from_row(None);
        let events = BTreeMap::from([(
            "gossip".to_owned(),
            Channels {
                in_app: true,
                email: true,
            },
        )]);
        assert!(apply(&before, PreferencesWrite { events, ..write() }).is_err());
        assert!(
            apply(
                &before,
                PreferencesWrite {
                    preset_in_app: Some("loud".into()),
                    ..write()
                }
            )
            .is_err()
        );
        let late = QuietHours {
            enabled: true,
            from: "24:00".into(),
            to: "07:00".into(),
        };
        assert!(
            apply(
                &before,
                PreferencesWrite {
                    quiet_hours: Some(late),
                    ..write()
                }
            )
            .is_err()
        );
        assert!(clock("07:30") && !clock("7:30") && !clock("07:6a"));
    }
}

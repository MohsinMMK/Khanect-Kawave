//! The shop calendar: one shared staff calendar (owner decision 3 Nov 2026).
//!
//! Every active staff member sees every event and may add, move and edit any
//! of them; the owner removes any event and others remove only events they
//! created. Events are marked removed, never deleted, and record who created
//! and who last changed them. Alongside the events the calendar shows
//! read-only "app dates" taken from records the viewer may already read
//! (invoice and bill due dates, quote expiry, party follow-ups, warranty ends
//! and batch expiry). Nothing financial or stock-related reads events.
//!
//! Staff names come from the shop's own records: a legacy shop shows each
//! person's username; a managed shop shows the member's display name, or the
//! sign-in email when that is blank, as the Team settings do.
//!
//! JSON shapes are snake_case. Every optional field of an event is always
//! present in responses: `null` when it was absent, null or empty when saved.
//! Blank strings and empty arrays are saved as `null`.
use std::collections::HashMap;
use std::ops::RangeInclusive;

use chrono::{DateTime, Datelike, Duration, FixedOffset, NaiveDate, NaiveDateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

pub const EVENT_COLORS: [&str; 5] = ["blue", "violet", "emerald", "amber", "rose"];
pub const MAX_TITLE_CHARS: usize = 200;
pub const MAX_DESCRIPTION_CHARS: usize = 4000;
pub const MAX_LOCATION_CHARS: usize = 300;
pub const MAX_MEETING_URL_CHARS: usize = 2000;
pub const MAX_CALENDAR_ID_CHARS: usize = 64;
pub const MAX_TIME_ZONE_CHARS: usize = 64;
pub const MAX_RRULE_CHARS: usize = 500;
pub const MAX_EXDATES: usize = 500;
pub const MAX_INSTANT_CHARS: usize = 40;
pub const MAX_REMINDERS: usize = 10;
pub const MAX_REMINDER_MINUTES: i32 = 40_320;
pub const MAX_ATTENDEES: usize = 50;
pub const MAX_EMAIL_CHARS: usize = 254;
pub const MAX_ATTENDEE_NAME_CHARS: usize = 200;
pub const MAX_EVENT_SPAN_DAYS: i64 = 366;
pub const MAX_RANGE_DAYS: i64 = 400;
pub const MAX_APP_DATES: usize = 2000;
pub const MAX_EVENTS: usize = 2000;
const APP_DATE_LABEL_CHARS: usize = 120;
const EARLIEST_YEAR: i32 = 1970;
const LATEST_YEAR: i32 = 2200;

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReminderMethod {
    Popup,
    Email,
}

/// A reminder `minutes_before` the start (negative is after the start).
/// `minutesBefore` is accepted as an alias on input.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reminder {
    #[serde(alias = "minutesBefore")]
    pub minutes_before: i32,
    #[serde(default)]
    pub method: Option<ReminderMethod>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AttendeeStatus {
    Accepted,
    Declined,
    Tentative,
    Pending,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Attendee {
    pub email: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub status: Option<AttendeeStatus>,
    #[serde(default)]
    pub optional: Option<bool>,
}

/// The body of a create or an update. Create needs `id` and
/// `idempotency_key`; update takes the id from the path (a body `id`, when
/// sent, must match it) and needs `expected_version`.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CalendarEventRequest {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub meeting_url: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub calendar_id: Option<String>,
    #[serde(default)]
    pub busy: Option<bool>,
    pub all_day: bool,
    #[serde(default)]
    pub start: String,
    #[serde(default)]
    pub end: String,
    #[serde(default)]
    pub time_zone: Option<String>,
    #[serde(default)]
    pub rrule: Option<String>,
    #[serde(default)]
    pub exdates: Option<Vec<String>>,
    #[serde(default)]
    pub recurrence_id: Option<String>,
    #[serde(default)]
    pub reminders: Option<Vec<Reminder>>,
    #[serde(default)]
    pub attendees: Option<Vec<Attendee>>,
    #[serde(default)]
    pub organizer: Option<String>,
    #[serde(default)]
    pub resource_user_id: Option<String>,
    #[serde(default)]
    pub idempotency_key: Option<String>,
    #[serde(default)]
    pub expected_version: Option<i32>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CalendarEventRemove {
    pub expected_version: i32,
}

#[derive(Debug, Serialize)]
pub struct CalendarEvent {
    pub id: String,
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub meeting_url: Option<String>,
    pub color: Option<String>,
    pub calendar_id: Option<String>,
    pub busy: Option<bool>,
    pub all_day: bool,
    pub start: String,
    pub end: String,
    pub time_zone: Option<String>,
    pub rrule: Option<String>,
    pub exdates: Option<Vec<String>>,
    pub recurrence_id: Option<String>,
    pub reminders: Option<Vec<Reminder>>,
    pub attendees: Option<Vec<Attendee>>,
    pub organizer: Option<String>,
    pub resource_user_id: Option<String>,
    pub version: i32,
    pub created_by_user_id: String,
    pub created_by_name: String,
    pub created_at: String,
    #[serde(skip)]
    pub updated_by_user_id: String,
    pub updated_by_name: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct CalendarPerson {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Serialize)]
pub struct AppDateTarget {
    #[serde(rename = "type")]
    pub target_type: &'static str,
    pub id: String,
}

/// A read-only date from another record. `id` is `<kind>:<source id>`.
#[derive(Debug, Serialize)]
pub struct AppDate {
    pub kind: &'static str,
    pub date: String,
    pub id: String,
    pub label: String,
    pub party_name: Option<String>,
    pub target: AppDateTarget,
}

#[derive(Debug, Serialize)]
pub struct CalendarRange {
    pub events: Vec<CalendarEvent>,
    pub events_truncated: bool,
    pub people: Vec<CalendarPerson>,
    pub dates: Vec<AppDate>,
    pub dates_truncated: bool,
}

/// Where staff names come from. A legacy shop shows the username; a managed
/// shop shows the member's identity display name, or the sign-in email when
/// that is blank, never the internal `managed-<id>` username.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StaffNames<'a> {
    Legacy,
    Managed { business_id: &'a str },
}

impl<'a> StaffNames<'a> {
    /// `None` is the legacy business.
    pub fn for_business(business_id: Option<&'a str>) -> Self {
        business_id.map_or(Self::Legacy, |business_id| Self::Managed { business_id })
    }
}

/// Which app-date kinds the viewer may read, from the same rules as the
/// registers those dates come from.
#[derive(Debug, Clone, Copy)]
pub struct AppDateAccess {
    /// Money owed to the shop (due queue): every staff role.
    pub invoices: bool,
    /// Money the shop owes (due queue): owner and accountant.
    pub bills: bool,
    /// Sent quotes (sales work register): staff with sales document read.
    pub quotes: bool,
    /// Party follow-ups (party notes): every staff role.
    pub follow_ups: bool,
    /// Device warranties (warranty register): every staff role.
    pub warranties: bool,
    /// Batches (lot register): owner and accountant.
    pub lots: bool,
}

impl AppDateAccess {
    pub fn for_staff(is_cashier: bool, can_read_sales_documents: bool) -> Self {
        Self {
            invoices: true,
            bills: !is_cashier,
            quotes: can_read_sales_documents,
            follow_ups: true,
            warranties: true,
            lots: !is_cashier,
        }
    }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq)]
enum Instant {
    Date(NaiveDate),
    Timed(DateTime<FixedOffset>),
}

fn digits(bytes: &[u8]) -> bool {
    !bytes.is_empty() && bytes.iter().all(u8::is_ascii_digit)
}

fn year_in_range(year: i32) -> bool {
    (EARLIEST_YEAR..=LATEST_YEAR).contains(&year)
}

/// `YYYY-MM-DD`.
pub(crate) fn parse_date(value: &str) -> Option<NaiveDate> {
    let bytes = value.as_bytes();
    if bytes.len() != 10
        || !digits(&bytes[0..4])
        || bytes[4] != b'-'
        || !digits(&bytes[5..7])
        || bytes[7] != b'-'
        || !digits(&bytes[8..10])
    {
        return None;
    }
    let date = NaiveDate::parse_from_str(value, "%Y-%m-%d").ok()?;
    year_in_range(chrono::Datelike::year(&date)).then_some(date)
}

/// `YYYY-MM-DDTHH:MM[:SS]` followed by `Z` or `+HH:MM`/`-HH:MM`.
fn parse_timed(value: &str) -> Option<DateTime<FixedOffset>> {
    let bytes = value.as_bytes();
    if bytes.len() < 17
        || parse_date(value.get(0..10)?).is_none()
        || bytes[10] != b'T'
        || !digits(&bytes[11..13])
        || bytes[13] != b':'
        || !digits(&bytes[14..16])
    {
        return None;
    }
    let mut rest = &value[16..];
    let seconds = if let Some(after_colon) = rest.strip_prefix(':') {
        let seconds = after_colon.get(0..2)?;
        if !digits(seconds.as_bytes()) {
            return None;
        }
        rest = &after_colon[2..];
        seconds
    } else {
        "00"
    };
    let offset = if rest == "Z" {
        "+00:00"
    } else {
        let zone = rest.as_bytes();
        if zone.len() != 6
            || !matches!(zone[0], b'+' | b'-')
            || !digits(&zone[1..3])
            || zone[3] != b':'
            || !digits(&zone[4..6])
        {
            return None;
        }
        rest
    };
    DateTime::parse_from_rfc3339(&format!("{}:{seconds}{offset}", &value[0..16])).ok()
}

fn parse_instant(value: &str) -> Option<Instant> {
    if value.chars().count() > MAX_INSTANT_CHARS {
        return None;
    }
    parse_date(value)
        .map(Instant::Date)
        .or_else(|| parse_timed(value).map(Instant::Timed))
}

/// Client-made ids such as `ev-<uuid>`.
pub fn valid_event_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    (8..=80).contains(&bytes.len())
        && bytes[0].is_ascii_alphanumeric()
        && bytes[1..]
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn has_control(value: &str, allow_line_breaks: bool) -> bool {
    value.chars().any(|character| {
        character.is_control() && !(allow_line_breaks && matches!(character, '\n' | '\r' | '\t'))
    })
}

/// Trims an optional text; blank becomes `None`. Refuses control characters
/// and text longer than `max` characters with `message`.
fn optional_text(
    value: Option<&str>,
    max: usize,
    allow_line_breaks: bool,
    message: &str,
) -> Result<Option<String>, AppError> {
    let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    if value.chars().count() > max || has_control(value, allow_line_breaks) {
        return Err(AppError::validation(message));
    }
    Ok(Some(value.to_string()))
}

fn valid_email(value: &str) -> bool {
    let count = value.chars().count();
    let Some(at) = value.find('@') else {
        return false;
    };
    (3..=MAX_EMAIL_CHARS).contains(&count)
        && at > 0
        && at < value.len() - 1
        && !value
            .chars()
            .any(|character| character.is_whitespace() || character.is_control())
}

fn valid_time_zone_shape(value: &str) -> bool {
    (1..=MAX_TIME_ZONE_CHARS).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'/' | b'_' | b'-' | b'+'))
}

fn valid_meeting_url(value: &str) -> bool {
    value.chars().count() <= MAX_MEETING_URL_CHARS
        && !value
            .chars()
            .any(|character| character.is_whitespace() || character.is_control())
        && url::Url::parse(value).is_ok_and(|parsed| {
            parsed.scheme() == "https" && parsed.host_str().is_some_and(|host| !host.is_empty())
        })
}

/// One event's fields after validation; the hash of a create is taken over
/// this, so a retry that differs only in spacing is still the same request.
#[derive(Debug, Serialize)]
struct ValidEvent {
    id: String,
    title: String,
    description: Option<String>,
    location: Option<String>,
    meeting_url: Option<String>,
    color: Option<String>,
    calendar_id: Option<String>,
    busy: Option<bool>,
    all_day: bool,
    start: String,
    end: String,
    time_zone: Option<String>,
    rrule: Option<String>,
    exdates: Option<Vec<String>>,
    recurrence_id: Option<String>,
    reminders: Option<Vec<Reminder>>,
    attendees: Option<Vec<Attendee>>,
    organizer: Option<String>,
    resource_user_id: Option<String>,
    #[serde(skip)]
    span: Span,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Span {
    Timed(DateTime<Utc>, DateTime<Utc>),
    AllDay(NaiveDate, NaiveDate),
}

fn validate_event(id: &str, request: &CalendarEventRequest) -> Result<ValidEvent, AppError> {
    if !valid_event_id(id) {
        return Err(AppError::validation(
            "This event could not be saved. Reload the page and try again.",
        ));
    }
    let title = request.title.trim();
    if title.is_empty() || title.chars().count() > MAX_TITLE_CHARS || has_control(title, false) {
        return Err(AppError::validation(
            "Write a title of 1 to 200 characters.",
        ));
    }
    let description = optional_text(
        request.description.as_deref(),
        MAX_DESCRIPTION_CHARS,
        true,
        "Write a description of up to 4000 characters.",
    )?;
    let location = optional_text(
        request.location.as_deref(),
        MAX_LOCATION_CHARS,
        false,
        "Write a location of up to 300 characters.",
    )?;
    let meeting_url = optional_text(
        request.meeting_url.as_deref(),
        MAX_MEETING_URL_CHARS,
        false,
        "Enter a meeting link that starts with https://.",
    )?;
    if meeting_url
        .as_deref()
        .is_some_and(|url| !valid_meeting_url(url))
    {
        return Err(AppError::validation(
            "Enter a meeting link that starts with https://.",
        ));
    }
    let color = optional_text(
        request.color.as_deref(),
        16,
        false,
        "Choose a listed colour.",
    )?;
    if color
        .as_deref()
        .is_some_and(|color| !EVENT_COLORS.contains(&color))
    {
        return Err(AppError::validation("Choose a listed colour."));
    }
    let calendar_id = optional_text(
        request.calendar_id.as_deref(),
        MAX_CALENDAR_ID_CHARS,
        false,
        "Choose a calendar of up to 64 characters.",
    )?;

    let start = request.start.trim();
    let end = request.end.trim();
    let span = match (parse_instant(start), parse_instant(end), request.all_day) {
        (Some(Instant::Date(start_date)), Some(Instant::Date(end_date)), true) => {
            if end_date <= start_date {
                return Err(AppError::validation(
                    "The end date must be after the start date.",
                ));
            }
            if (end_date - start_date).num_days() > MAX_EVENT_SPAN_DAYS {
                return Err(AppError::validation("An event can last at most 366 days."));
            }
            Span::AllDay(start_date, end_date)
        }
        (Some(Instant::Timed(start_at)), Some(Instant::Timed(end_at)), false) => {
            let (start_at, end_at) = (start_at.with_timezone(&Utc), end_at.with_timezone(&Utc));
            if end_at <= start_at {
                return Err(AppError::validation("The end must be after the start."));
            }
            if end_at - start_at > chrono::Duration::days(MAX_EVENT_SPAN_DAYS) {
                return Err(AppError::validation("An event can last at most 366 days."));
            }
            Span::Timed(start_at, end_at)
        }
        _ => {
            return Err(AppError::validation(if request.all_day {
                "Choose a start and end date."
            } else {
                "Choose a start and end time."
            }));
        }
    };

    let time_zone = optional_text(
        request.time_zone.as_deref(),
        MAX_TIME_ZONE_CHARS,
        false,
        "Choose a known time zone.",
    )?;
    if time_zone
        .as_deref()
        .is_some_and(|zone| !valid_time_zone_shape(zone))
    {
        return Err(AppError::validation("Choose a known time zone."));
    }
    let rrule = optional_text(
        request.rrule.as_deref(),
        MAX_RRULE_CHARS,
        false,
        "This repeat rule could not be saved.",
    )?;
    if rrule.as_deref().is_some_and(|rule| !rule.contains("FREQ=")) {
        return Err(AppError::validation("This repeat rule could not be saved."));
    }
    let exdates = match request.exdates.as_deref() {
        None | Some([]) => None,
        Some(values) => {
            if values.len() > MAX_EXDATES {
                return Err(AppError::validation(
                    "An event can skip at most 500 repeats.",
                ));
            }
            let mut cleaned = Vec::with_capacity(values.len());
            for value in values {
                let value = value.trim();
                if parse_instant(value).is_none() {
                    return Err(AppError::validation("A skipped repeat has no valid date."));
                }
                cleaned.push(value.to_string());
            }
            Some(cleaned)
        }
    };
    let recurrence_id = match request
        .recurrence_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        None => None,
        Some(value) if parse_instant(value).is_some() => Some(value.to_string()),
        Some(_) => {
            return Err(AppError::validation(
                "This repeat could not be saved. Reload the page and try again.",
            ));
        }
    };
    let reminders = match request.reminders.as_deref() {
        None | Some([]) => None,
        Some(values) => {
            if values.len() > MAX_REMINDERS {
                return Err(AppError::validation(
                    "An event can have at most 10 reminders.",
                ));
            }
            if values
                .iter()
                .any(|reminder| reminder.minutes_before.abs() > MAX_REMINDER_MINUTES)
            {
                return Err(AppError::validation(
                    "A reminder can be at most 4 weeks from the start.",
                ));
            }
            Some(values.to_vec())
        }
    };
    let attendees = match request.attendees.as_deref() {
        None | Some([]) => None,
        Some(values) => {
            if values.len() > MAX_ATTENDEES {
                return Err(AppError::validation("An event can have at most 50 guests."));
            }
            let mut cleaned = Vec::with_capacity(values.len());
            for attendee in values {
                let email = attendee.email.trim();
                if !valid_email(email) {
                    return Err(AppError::validation("Enter a valid email for each guest."));
                }
                let name = optional_text(
                    attendee.name.as_deref(),
                    MAX_ATTENDEE_NAME_CHARS,
                    false,
                    "Write a guest name of up to 200 characters.",
                )?;
                cleaned.push(Attendee {
                    email: email.to_string(),
                    name,
                    status: attendee.status,
                    optional: attendee.optional,
                });
            }
            Some(cleaned)
        }
    };
    let organizer = optional_text(
        request.organizer.as_deref(),
        MAX_EMAIL_CHARS,
        false,
        "Enter a valid organizer email.",
    )?;
    if organizer
        .as_deref()
        .is_some_and(|email| !valid_email(email))
    {
        return Err(AppError::validation("Enter a valid organizer email."));
    }
    let resource_user_id = optional_text(
        request.resource_user_id.as_deref(),
        80,
        false,
        "Choose a person from your staff.",
    )?;

    Ok(ValidEvent {
        id: id.to_string(),
        title: title.to_string(),
        description,
        location,
        meeting_url,
        color,
        calendar_id,
        busy: request.busy,
        all_day: request.all_day,
        start: start.to_string(),
        end: end.to_string(),
        time_zone,
        rrule,
        exdates,
        recurrence_id,
        reminders,
        attendees,
        organizer,
        resource_user_id,
        span,
    })
}

/// `from` and `to` as `YYYY-MM-DD`, `to` exclusive, 1 to 400 days apart.
pub fn validate_range(from: &str, to: &str) -> Result<(NaiveDate, NaiveDate), AppError> {
    let message = "Choose a date range of 1 to 400 days.";
    let (Some(from), Some(to)) = (parse_date(from.trim()), parse_date(to.trim())) else {
        return Err(AppError::validation(message));
    };
    let days = (to - from).num_days();
    if !(1..=MAX_RANGE_DAYS).contains(&days) {
        return Err(AppError::validation(message));
    }
    Ok((from, to))
}

// ---------------------------------------------------------------------------
// Series end
// ---------------------------------------------------------------------------

/// The longest series bound worked out from COUNT; beyond it the end is
/// left open.
const MAX_SERIES_DAYS: i64 = 200 * 366;
const RULE_WEEKDAYS: [&str; 7] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Frequency {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

/// The parts of a repeat rule that decide when its series ends, read the
/// way kloq reads them (`frontend/src/components/kloq/lib/rrule.ts`).
#[derive(Debug)]
struct SeriesRule {
    frequency: Frequency,
    interval: i64,
    count: Option<i64>,
    /// UNTIL as wall time; a date alone is the end of that day.
    until: Option<NaiveDateTime>,
    /// The ordinal of each BYDAY entry, `None` for a plain weekday.
    by_day: Option<Vec<Option<i64>>>,
    by_month_day: Option<Vec<i64>>,
    by_month: bool,
    by_set_pos: bool,
    extra: bool,
}

/// `[+-]digits`, as kloq's strict integer parse.
fn rule_int(value: &str) -> Option<i64> {
    let unsigned = value.strip_prefix(['+', '-']).unwrap_or(value);
    if !digits(unsigned.as_bytes()) {
        return None;
    }
    value.parse().ok()
}

fn rule_int_list(value: &str, allowed: impl Fn(i64) -> bool) -> Option<Vec<i64>> {
    if value.is_empty() {
        return None;
    }
    value
        .split(',')
        .map(|item| rule_int(item).filter(|number| allowed(*number)))
        .collect()
}

fn rule_by_day(value: &str) -> Option<Vec<Option<i64>>> {
    if value.is_empty() {
        return None;
    }
    value
        .split(',')
        .map(|token| {
            let split = token.len().checked_sub(2)?;
            let (ordinal, weekday) = (token.get(..split)?, token.get(split..)?);
            if !RULE_WEEKDAYS.contains(&weekday) {
                return None;
            }
            if ordinal.is_empty() {
                return Some(None);
            }
            let unsigned = ordinal.strip_prefix(['+', '-']).unwrap_or(ordinal);
            if !(1..=2).contains(&unsigned.len()) {
                return None;
            }
            let number = rule_int(ordinal)?;
            (number != 0 && number.abs() <= 53).then_some(Some(number))
        })
        .collect()
}

/// `YYYYMMDD`, `YYYYMMDDTHHMMSS` or the same with `Z`. A date alone becomes
/// the following midnight, the end of that day.
fn rule_until(value: &str) -> Option<NaiveDateTime> {
    let date_part = value.get(..8)?;
    if !digits(date_part.as_bytes()) {
        return None;
    }
    let date = NaiveDate::parse_from_str(date_part, "%Y%m%d").ok()?;
    let rest = value.get(8..)?;
    if rest.is_empty() {
        return date.succ_opt()?.and_hms_opt(0, 0, 0);
    }
    let time = rest.strip_prefix('T')?;
    let time = time.strip_suffix('Z').unwrap_or(time);
    if time.len() != 6 || !digits(time.as_bytes()) {
        return None;
    }
    let field = |range: std::ops::Range<usize>| time.get(range)?.parse::<u32>().ok();
    let (hour, minute, second) = (field(0..2)?, field(2..4)?, field(4..6)?);
    if hour > 23 || minute > 59 || second > 60 {
        return None;
    }
    // 60 is the leap second RFC 5545 allows.
    let at = date.and_hms_opt(hour, minute, second.min(59))?;
    at.checked_add_signed(Duration::seconds(i64::from(second == 60)))
}

/// Reads a rule like kloq does; `None` when kloq would not use it either.
fn parse_series_rule(rule: &str) -> Option<SeriesRule> {
    let mut body = rule.trim();
    if body
        .get(..6)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("RRULE:"))
    {
        body = body.get(6..)?.trim();
    }
    let body = body.trim_end_matches(';');
    if body.is_empty() {
        return None;
    }
    let mut seen: Vec<String> = Vec::new();
    let mut frequency = None;
    let mut parsed = SeriesRule {
        frequency: Frequency::Daily,
        interval: 1,
        count: None,
        until: None,
        by_day: None,
        by_month_day: None,
        by_month: false,
        by_set_pos: false,
        extra: false,
    };
    for segment in body.split(';') {
        let (name, value) = segment.split_once('=')?;
        if name.is_empty() {
            return None;
        }
        let name = name.trim().to_ascii_uppercase();
        let value = value.trim();
        let well_formed = name
            .bytes()
            .next()
            .is_some_and(|byte| byte.is_ascii_uppercase())
            && name
                .bytes()
                .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'-');
        if !well_formed || seen.contains(&name) {
            return None;
        }
        seen.push(name.clone());
        let upper = value.to_ascii_uppercase();
        match name.as_str() {
            "FREQ" => {
                frequency = Some(match upper.as_str() {
                    "DAILY" => Frequency::Daily,
                    "WEEKLY" => Frequency::Weekly,
                    "MONTHLY" => Frequency::Monthly,
                    "YEARLY" => Frequency::Yearly,
                    _ => return None,
                });
            }
            "INTERVAL" => parsed.interval = rule_int(value).filter(|number| *number >= 1)?,
            "BYDAY" => parsed.by_day = Some(rule_by_day(&upper)?),
            "BYMONTHDAY" => {
                parsed.by_month_day = Some(rule_int_list(value, |number| {
                    number != 0 && (-31..=31).contains(&number)
                })?);
            }
            "BYMONTH" => {
                rule_int_list(value, |number| (1..=12).contains(&number))?;
                parsed.by_month = true;
            }
            "BYSETPOS" => {
                rule_int_list(value, |number| {
                    number != 0 && (-366..=366).contains(&number)
                })?;
                parsed.by_set_pos = true;
            }
            "COUNT" => parsed.count = Some(rule_int(value).filter(|number| *number >= 1)?),
            "UNTIL" => parsed.until = Some(rule_until(&upper)?),
            "WKST" => {
                if !RULE_WEEKDAYS.contains(&upper.as_str()) {
                    return None;
                }
            }
            _ => {
                if value.is_empty() {
                    return None;
                }
                parsed.extra = true;
            }
        }
    }
    parsed.frequency = frequency?;
    if parsed.count.is_some() && parsed.until.is_some() {
        return None;
    }
    Some(parsed)
}

/// Days that surely hold the next counted occurrence, or `None` when some
/// periods may hold none (filters such as BYSETPOS, BYMONTH outside a
/// yearly rule, a start outside `safe_days` or a fifth weekday), so COUNT
/// cannot bound the series safely.
fn days_per_occurrence(
    rule: &SeriesRule,
    start_day: u32,
    safe_days: RangeInclusive<u32>,
) -> Option<i64> {
    if rule.by_set_pos || rule.extra {
        return None;
    }
    let by_day = rule.by_day.as_deref();
    let by_month_day = rule.by_month_day.as_deref();
    if (by_day.is_some() && by_month_day.is_some())
        || (rule.by_month && rule.frequency != Frequency::Yearly)
    {
        return None;
    }
    let plain_weekdays = |days: &[Option<i64>]| days.iter().all(Option::is_none);
    match rule.frequency {
        Frequency::Daily | Frequency::Weekly if by_month_day.is_some() => None,
        Frequency::Daily => match by_day {
            None => Some(1),
            // Stepping by days reaches every weekday within 7 steps, unless
            // the step is a whole number of weeks, when it matches every
            // step or never.
            Some(days) if plain_weekdays(days) => Some(7),
            Some(_) => None,
        },
        Frequency::Weekly => match by_day {
            None => Some(7),
            Some(days) if plain_weekdays(days) => Some(7),
            Some(_) => None,
        },
        Frequency::Monthly | Frequency::Yearly => {
            let (period, max_ordinal) = match (rule.frequency, rule.by_month) {
                (Frequency::Monthly, _) => (31, 4),
                (_, true) => (366, 4),
                // Without BYMONTH, kloq searches only the anchor month.
                _ => (366, 4),
            };
            let every_period = match (by_day, by_month_day) {
                (None, None) => safe_days.contains(&start_day),
                (Some(days), None) => days
                    .iter()
                    .all(|ordinal| ordinal.is_none_or(|number| number.abs() <= max_ordinal)),
                (None, Some(month_days)) => month_days.iter().all(|number| number.abs() <= 28),
                (Some(_), Some(_)) => false,
            };
            every_period.then_some(period)
        }
    }
}

/// A generous upper bound on when the last occurrence of a series ends, or
/// `None` when the series is open-ended or cannot be bounded safely. kloq
/// reads UNTIL as wall time in the viewer's zone (a `Z` is not shifted), so
/// UNTIL is taken as UTC wall time and two days absorb any zone offset and
/// daylight-saving change. COUNT allows one whole period per occurrence plus
/// one. The bound is never before the first occurrence's end.
fn recurrence_until(
    rule: &str,
    start_value: &str,
    range_start: DateTime<Utc>,
    range_end: DateTime<Utc>,
) -> Option<DateTime<Utc>> {
    let rule = parse_series_rule(rule)?;
    let last_start = if let Some(until) = rule.until {
        until.and_utc()
    } else {
        // Neither UNTIL nor COUNT: the series is open-ended.
        let count = rule.count?;
        let start_day = parse_date(start_value.get(..10)?)?.day();
        // kloq anchors a timed series on its day in the viewer's zone, which
        // can be a day before or after the offset it was sent with: a 1st can
        // become the previous month's last day and a 28th the 29th.
        let safe_days = if start_value.len() == 10 {
            1..=28
        } else {
            2..=27
        };
        let days = count
            .checked_add(1)?
            .checked_mul(rule.interval)?
            .checked_mul(days_per_occurrence(&rule, start_day, safe_days)?)?;
        if days > MAX_SERIES_DAYS {
            return None;
        }
        range_start.checked_add_signed(Duration::days(days))?
    };
    let end = last_start
        .checked_add_signed(range_end - range_start)?
        .checked_add_signed(Duration::days(2))?;
    Some(end.max(range_end))
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

macro_rules! event_select_sql {
    () => {
        "SELECT e.id, e.title, e.description, e.location, e.meeting_url, e.color,
            e.calendar_id, e.busy, e.all_day, e.start_value, e.end_value, e.time_zone,
            e.rrule, e.exdates, e.recurrence_id, e.reminders, e.attendees, e.organizer,
            e.resource_user_id, e.version, e.created_by_user_id, e.created_at,
            e.updated_by_user_id, e.updated_at
         FROM calendar_events e "
    };
}

fn map_event(row: sqlx::postgres::PgRow) -> Result<CalendarEvent, AppError> {
    Ok(CalendarEvent {
        id: row.try_get("id")?,
        title: row.try_get("title")?,
        description: row.try_get("description")?,
        location: row.try_get("location")?,
        meeting_url: row.try_get("meeting_url")?,
        color: row.try_get("color")?,
        calendar_id: row.try_get("calendar_id")?,
        busy: row.try_get("busy")?,
        all_day: row.try_get("all_day")?,
        start: row.try_get("start_value")?,
        end: row.try_get("end_value")?,
        time_zone: row.try_get("time_zone")?,
        rrule: row.try_get("rrule")?,
        exdates: row.try_get("exdates")?,
        recurrence_id: row.try_get("recurrence_id")?,
        reminders: row
            .try_get::<Option<Json<Vec<Reminder>>>, _>("reminders")?
            .map(|value| value.0),
        attendees: row
            .try_get::<Option<Json<Vec<Attendee>>>, _>("attendees")?
            .map(|value| value.0),
        organizer: row.try_get("organizer")?,
        resource_user_id: row.try_get("resource_user_id")?,
        version: row.try_get("version")?,
        created_by_user_id: row.try_get("created_by_user_id")?,
        created_by_name: String::new(),
        created_at: row.try_get::<DateTime<Utc>, _>("created_at")?.to_rfc3339(),
        updated_by_user_id: row.try_get("updated_by_user_id")?,
        updated_by_name: String::new(),
        updated_at: row.try_get::<DateTime<Utc>, _>("updated_at")?.to_rfc3339(),
    })
}

fn event_not_found() -> AppError {
    AppError::not_found("This event was not found. It may have been removed.")
}

/// A live event; removed and unknown events are not found.
pub async fn get_event(
    pool: &PgPool,
    names: StaffNames<'_>,
    id: &str,
) -> Result<CalendarEvent, AppError> {
    let row = sqlx::query(concat!(
        event_select_sql!(),
        "WHERE e.id = $1 AND e.removed_at IS NULL"
    ))
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(event_not_found)?;
    let mut events = [map_event(row)?];
    name_events(pool, names, &mut events).await?;
    let [event] = events;
    Ok(event)
}

/// Display names for the given users in one query. A managed author whose
/// membership has since ended still resolves, so past events keep a name.
pub(crate) async fn staff_names<'e, E>(
    executor: E,
    names: StaffNames<'_>,
    user_ids: &[String],
) -> Result<HashMap<String, String>, AppError>
where
    E: sqlx::Executor<'e, Database = Postgres>,
{
    if user_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = match names {
        StaffNames::Legacy => {
            sqlx::query_as::<_, (String, String)>(
                "SELECT id, username FROM users WHERE id = ANY($1)",
            )
            .bind(user_ids)
            .fetch_all(executor)
            .await?
        }
        StaffNames::Managed { business_id } => {
            sqlx::query_as::<_, (String, String)>(
                "SELECT u.id,
                        COALESCE(NULLIF(btrim(i.display_name), ''), i.email_normalized, u.username)
                 FROM users u
                 LEFT JOIN kawave_control.memberships m
                   ON m.business_id = $1 AND m.actor_user_id = u.id AND m.identity_id = u.id
                 LEFT JOIN kawave_control.identities i ON i.identity_id = m.identity_id
                 WHERE u.id = ANY($2)",
            )
            .bind(business_id)
            .bind(user_ids)
            .fetch_all(executor)
            .await?
        }
    };
    Ok(rows.into_iter().collect())
}

/// Fills `created_by_name` and `updated_by_name` with one batched lookup.
async fn name_events<'e, E>(
    executor: E,
    names: StaffNames<'_>,
    events: &mut [CalendarEvent],
) -> Result<(), AppError>
where
    E: sqlx::Executor<'e, Database = Postgres>,
{
    let mut user_ids: Vec<String> = events
        .iter()
        .flat_map(|event| {
            [
                event.created_by_user_id.clone(),
                event.updated_by_user_id.clone(),
            ]
        })
        .collect();
    user_ids.sort_unstable();
    user_ids.dedup();
    let resolved = staff_names(executor, names, &user_ids).await?;
    for event in events {
        event.created_by_name = resolved
            .get(&event.created_by_user_id)
            .cloned()
            .unwrap_or_default();
        event.updated_by_name = resolved
            .get(&event.updated_by_user_id)
            .cloned()
            .unwrap_or_default();
    }
    Ok(())
}

/// Active staff for the resource lanes, by name. In a managed shop these are
/// the active members whose shop user is active.
pub async fn list_people<'e, E>(
    executor: E,
    names: StaffNames<'_>,
) -> Result<Vec<CalendarPerson>, AppError>
where
    E: sqlx::Executor<'e, Database = Postgres>,
{
    let rows = match names {
        StaffNames::Legacy => {
            sqlx::query_as::<_, (String, String)>(
                "SELECT id, username FROM users WHERE is_active ORDER BY lower(username), id",
            )
            .fetch_all(executor)
            .await?
        }
        StaffNames::Managed { business_id } => {
            sqlx::query_as::<_, (String, String)>(
                "SELECT u.id, COALESCE(NULLIF(btrim(i.display_name), ''), i.email_normalized)
                 FROM users u
                 JOIN kawave_control.memberships m
                   ON m.business_id = $1 AND m.actor_user_id = u.id AND m.identity_id = u.id
                 JOIN kawave_control.identities i ON i.identity_id = m.identity_id
                 WHERE u.is_active AND m.status = 'active' AND i.is_active
                 ORDER BY lower(COALESCE(NULLIF(btrim(i.display_name), ''), i.email_normalized)),
                          u.id",
            )
            .bind(business_id)
            .fetch_all(executor)
            .await?
        }
    };
    Ok(rows
        .into_iter()
        .map(|(id, name)| CalendarPerson { id, name })
        .collect())
}

/// One app-date kind. Each query returns `source_id`, `on_date`, `label`,
/// `party_name` and `target_id`, binds `$1` from, `$2` to (exclusive) and
/// `$3` the row limit.
struct AppDateKind {
    kind: &'static str,
    target_type: &'static str,
    sql: &'static str,
}

const DUE_SQL: &str = "SELECT source_id, on_date, label, party_name, target_id FROM (
        SELECT DISTINCT ON (d.id) d.id AS source_id, s.due_on AS on_date,
               d.doc_number AS label, p.display_name AS party_name, d.id AS target_id
        FROM (
            SELECT s.document_id, s.party_id, s.due_on
            FROM subledger_entries s
            WHERE s.entry_kind = $4 AND s.open_amount > 0
              AND s.due_on >= $1 AND s.due_on < $2
            GROUP BY s.document_id, s.party_id, s.due_on
            HAVING SUM(s.open_amount) > 0
        ) s
        JOIN documents d ON d.id = s.document_id AND d.status = 'posted'
        JOIN parties p ON p.id = s.party_id
        ORDER BY d.id, s.due_on
     ) due
     ORDER BY on_date, source_id LIMIT $3";

const APP_DATE_KINDS: [AppDateKind; 6] = [
    AppDateKind {
        kind: "invoice_due",
        target_type: "document",
        sql: DUE_SQL,
    },
    AppDateKind {
        kind: "bill_due",
        target_type: "document",
        sql: DUE_SQL,
    },
    AppDateKind {
        kind: "quote_expiry",
        target_type: "quote",
        sql: "SELECT swi.id AS source_id,
                (qr.expires_at AT TIME ZONE business_time_zone())::date AS on_date,
                swi.work_number AS label, p.display_name AS party_name, swi.id AS target_id
             FROM sales_work_items swi
             JOIN quote_revisions qr ON qr.id = swi.quote_revision_id
             LEFT JOIN parties p ON p.id = swi.party_id
             WHERE swi.kind = 'quotation' AND swi.status = 'issued' AND qr.state = 'pending'
               AND qr.expires_at >= ($1::date::timestamp AT TIME ZONE business_time_zone())
               AND qr.expires_at < ($2::date::timestamp AT TIME ZONE business_time_zone())
             ORDER BY on_date, source_id LIMIT $3",
    },
    AppDateKind {
        kind: "follow_up",
        target_type: "party",
        sql: "SELECT n.id AS source_id, n.follow_up_on AS on_date, n.body AS label,
                p.display_name AS party_name, p.id AS target_id
             FROM party_notes n
             JOIN parties p ON p.id = n.party_id
             WHERE n.removed_at IS NULL AND n.done_at IS NULL AND p.is_active
               AND n.follow_up_on >= $1 AND n.follow_up_on < $2
             ORDER BY on_date, source_id LIMIT $3",
    },
    AppDateKind {
        kind: "warranty_end",
        target_type: "warranty",
        sql: "SELECT w.id AS source_id, w.ends_on AS on_date,
                concat_ws(' · ',
                    btrim(concat_ws(' ', pr.name, NULLIF(v.name, pr.name))),
                    (SELECT di.value FROM device_identifiers di
                     WHERE di.device_id = w.device_id
                     ORDER BY (di.identifier_type = 'imei') DESC, di.created_at, di.id
                     LIMIT 1)) AS label,
                pa.display_name AS party_name, w.id AS target_id
             FROM device_warranties w
             JOIN devices dv ON dv.id = w.device_id
             JOIN variants v ON v.id = dv.variant_id
             JOIN products pr ON pr.id = v.product_id
             LEFT JOIN documents sd ON sd.id = w.sale_document_id
             LEFT JOIN parties pa ON pa.id = sd.party_id
             WHERE w.status IN ('active', 'expired')
               AND w.ends_on >= $1 AND w.ends_on < $2
             ORDER BY on_date, source_id LIMIT $3",
    },
    AppDateKind {
        kind: "lot_expiry",
        target_type: "lot",
        sql: "SELECT l.id AS source_id, l.expiry_date AS on_date,
                concat_ws(' · ',
                    btrim(concat_ws(' ', pr.name, NULLIF(v.name, pr.name))),
                    NULLIF(btrim(l.supplier_lot_code), '')) AS label,
                sp.display_name AS party_name, l.id AS target_id
             FROM inventory_lots l
             JOIN variants v ON v.id = l.variant_id
             JOIN products pr ON pr.id = v.product_id
             LEFT JOIN parties sp ON sp.id = l.supplier_id
             WHERE l.expiry_date >= $1 AND l.expiry_date < $2
               AND COALESCE((SELECT SUM(e.quantity) FROM inventory_lot_events e
                             WHERE e.lot_id = l.id), 0) > 0
             ORDER BY on_date, source_id LIMIT $3",
    },
];

impl AppDateAccess {
    fn allows(&self, kind: &str) -> bool {
        match kind {
            "invoice_due" => self.invoices,
            "bill_due" => self.bills,
            "quote_expiry" => self.quotes,
            "follow_up" => self.follow_ups,
            "warranty_end" => self.warranties,
            "lot_expiry" => self.lots,
            _ => false,
        }
    }
}

/// The first line of `text`, at most 120 characters.
pub(crate) fn short_label(text: &str) -> String {
    let line = text.lines().map(str::trim).find(|line| !line.is_empty());
    let line = line.unwrap_or("").trim();
    if line.chars().count() <= APP_DATE_LABEL_CHARS {
        return line.to_string();
    }
    let mut shortened: String = line.chars().take(APP_DATE_LABEL_CHARS - 1).collect();
    shortened.push('…');
    shortened
}

async fn list_app_dates(
    tx: &mut Transaction<'_, Postgres>,
    from: NaiveDate,
    to: NaiveDate,
    access: AppDateAccess,
) -> Result<(Vec<AppDate>, bool), AppError> {
    let limit = i64::try_from(MAX_APP_DATES + 1).unwrap_or(i64::MAX);
    let mut dates = Vec::new();
    for kind in APP_DATE_KINDS
        .iter()
        .filter(|kind| access.allows(kind.kind))
    {
        let mut query = sqlx::query(kind.sql).bind(from).bind(to).bind(limit);
        if kind.sql == DUE_SQL {
            query = query.bind(if kind.kind == "invoice_due" {
                "receivable"
            } else {
                "payable"
            });
        }
        for row in query.fetch_all(&mut **tx).await? {
            let source_id: String = row.try_get("source_id")?;
            let on_date: NaiveDate = row.try_get("on_date")?;
            let label: String = row.try_get("label")?;
            dates.push(AppDate {
                kind: kind.kind,
                date: on_date.to_string(),
                id: format!("{}:{source_id}", kind.kind),
                label: short_label(&label),
                party_name: row.try_get("party_name")?,
                target: AppDateTarget {
                    target_type: kind.target_type,
                    id: row.try_get("target_id")?,
                },
            });
        }
    }
    dates.sort_by(|left, right| {
        (&left.date, left.kind, &left.id).cmp(&(&right.date, right.kind, &right.id))
    });
    let truncated = dates.len() > MAX_APP_DATES;
    dates.truncate(MAX_APP_DATES);
    Ok((dates, truncated))
}

/// Events, people and app dates for `[from, to)` in the shop's zone.
/// Events are the live ones overlapping the range, every live recurring
/// master starting before `to` whose series may still have an occurrence
/// ending after `from` (the client expands repeats) and detached
/// occurrences, which overlap like any event. At most [`MAX_EVENTS`] events,
/// earliest start first, with `events_truncated` true when more matched.
pub async fn calendar_range(
    pool: &PgPool,
    names: StaffNames<'_>,
    from: &str,
    to: &str,
    access: AppDateAccess,
) -> Result<CalendarRange, AppError> {
    let (from, to) = validate_range(from, to)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let limit = i64::try_from(MAX_EVENTS + 1).unwrap_or(i64::MAX);
    // An all-day row's stored range is its dates in the zone the shop had
    // when it was saved; after a time-zone change it can sit up to a day
    // off. Its range bounds are widened by a day so it is still found, and
    // its own dates (`start_value`, `end_value`, exclusive) decide exactly.
    let mut events = sqlx::query(concat!(
        event_select_sql!(),
        "CROSS JOIN (SELECT ($1::date::timestamp AT TIME ZONE business_time_zone()) AS from_at,
                            ($2::date::timestamp AT TIME ZONE business_time_zone()) AS to_at) b
         WHERE e.removed_at IS NULL AND e.range_start < b.to_at + interval '1 day'
           AND CASE WHEN e.all_day THEN
                    left(e.start_value, 10)::date < $2::date
                    AND (left(e.end_value, 10)::date > $1::date
                         OR (e.rrule IS NOT NULL
                             AND (e.recurrence_until IS NULL
                                  OR e.recurrence_until > b.from_at - interval '1 day')))
                ELSE
                    e.range_start < b.to_at
                    AND (e.range_end > b.from_at
                         OR (e.rrule IS NOT NULL
                             AND (e.recurrence_until IS NULL
                                  OR e.recurrence_until > b.from_at)))
                END
         ORDER BY e.range_start, e.id
         LIMIT $3"
    ))
    .bind(from)
    .bind(to)
    .bind(limit)
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(map_event)
    .collect::<Result<Vec<_>, _>>()?;
    let events_truncated = events.len() > MAX_EVENTS;
    events.truncate(MAX_EVENTS);
    name_events(&mut *tx, names, &mut events).await?;
    let people = list_people(&mut *tx, names).await?;
    let (dates, dates_truncated) = list_app_dates(&mut tx, from, to, access).await?;
    tx.commit().await?;
    Ok(CalendarRange {
        events,
        events_truncated,
        people,
        dates,
        dates_truncated,
    })
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/// The span as instants; an all-day date starts at midnight in the shop zone.
async fn resolve_span(
    tx: &mut Transaction<'_, Postgres>,
    span: Span,
) -> Result<(DateTime<Utc>, DateTime<Utc>), AppError> {
    match span {
        Span::Timed(start, end) => Ok((start, end)),
        Span::AllDay(start, end) => Ok(sqlx::query_as::<_, (DateTime<Utc>, DateTime<Utc>)>(
            "SELECT ($1::date::timestamp AT TIME ZONE business_time_zone()),
                    ($2::date::timestamp AT TIME ZONE business_time_zone())",
        )
        .bind(start)
        .bind(end)
        .fetch_one(&mut **tx)
        .await?),
    }
}

async fn check_time_zone(
    tx: &mut Transaction<'_, Postgres>,
    time_zone: Option<&str>,
) -> Result<(), AppError> {
    let Some(zone) = time_zone else {
        return Ok(());
    };
    let known: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = $1)")
            .bind(zone)
            .fetch_one(&mut **tx)
            .await?;
    if !known {
        return Err(AppError::validation("Choose a known time zone."));
    }
    Ok(())
}

/// A lane person must be a staff member; a newly chosen one must be active.
async fn check_resource_user(
    tx: &mut Transaction<'_, Postgres>,
    names: StaffNames<'_>,
    resource_user_id: Option<&str>,
    unchanged: bool,
) -> Result<(), AppError> {
    let Some(user_id) = resource_user_id else {
        return Ok(());
    };
    // The same rule as the timeline lanes: in a managed shop the person also
    // needs an active membership here and an active sign-in identity.
    let active: Option<bool> = match names {
        StaffNames::Legacy => {
            sqlx::query_scalar("SELECT is_active FROM users WHERE id = $1 FOR SHARE")
                .bind(user_id)
                .fetch_optional(&mut **tx)
                .await?
        }
        StaffNames::Managed { business_id } => {
            sqlx::query_scalar(
                "SELECT u.is_active
                        AND COALESCE(m.status = 'active', false)
                        AND COALESCE(i.is_active, false)
                 FROM users u
                 LEFT JOIN kawave_control.memberships m
                   ON m.business_id = $2 AND m.actor_user_id = u.id AND m.identity_id = u.id
                 LEFT JOIN kawave_control.identities i ON i.identity_id = m.identity_id
                 WHERE u.id = $1
                 FOR SHARE OF u",
            )
            .bind(user_id)
            .bind(business_id)
            .fetch_optional(&mut **tx)
            .await?
        }
    };
    match active {
        Some(true) => Ok(()),
        Some(false) if unchanged => Ok(()),
        _ => Err(AppError::validation("Choose a person from your staff.")),
    }
}

async fn write_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    event_id: &str,
    version: i32,
    event: Option<(&ValidEvent, DateTime<Utc>, DateTime<Utc>)>,
) -> Result<(), AppError> {
    // A safe summary: no title, text, links or guest details.
    let payload = match event {
        Some((event, range_start, range_end)) => serde_json::json!({
            "version": version,
            "all_day": event.all_day,
            "recurring": event.rrule.is_some(),
            "range_start": range_start.to_rfc3339(),
            "range_end": range_end.to_rfc3339(),
            "resource_user_id": event.resource_user_id,
        }),
        None => serde_json::json!({ "version": version }),
    };
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, 'calendar_event', $4, $5)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(event_id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

fn create_hash(event: &ValidEvent) -> String {
    super::ledger::hash_payload(&serde_json::json!({
        "route": "calendar_event_create",
        "event": event,
    }))
}

/// Adds an event once per request key. A retry with the same key and event
/// returns the saved event (not found once it was removed); the same key with
/// a different event is `idempotency_mismatch`; an id already used is
/// `conflict`, also when another request takes the id at the same moment.
pub async fn create_event(
    pool: &PgPool,
    names: StaffNames<'_>,
    actor_id: &str,
    request: CalendarEventRequest,
) -> Result<CalendarEvent, AppError> {
    let key = request.idempotency_key.as_deref().unwrap_or("");
    super::ledger::require_idempotency_key(key)?;
    let key = key.trim();
    if request.expected_version.is_some() {
        return Err(AppError::validation(
            "This request could not be read. Reload and try again.",
        ));
    }
    let id = request.id.as_deref().unwrap_or("").trim();
    let event = validate_event(id, &request)?;
    let hash = create_hash(&event);
    let mut tx = pool.begin().await?;
    super::business_lock::lock_business_key(&mut tx, &format!("calendar-event:{actor_id}:{key}"))
        .await?;
    let saved = sqlx::query_as::<_, (String, String)>(
        "SELECT id, request_hash FROM calendar_events
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((saved_id, saved_hash)) = saved {
        if saved_hash != hash {
            return Err(AppError::idempotency_mismatch());
        }
        tx.commit().await?;
        return get_event(pool, names, &saved_id).await;
    }
    check_time_zone(&mut tx, event.time_zone.as_deref()).await?;
    check_resource_user(&mut tx, names, event.resource_user_id.as_deref(), false).await?;
    let (range_start, range_end) = resolve_span(&mut tx, event.span).await?;
    let series_until = event
        .rrule
        .as_deref()
        .and_then(|rule| recurrence_until(rule, &event.start, range_start, range_end));
    // The insert itself checks the id, so two requests racing for one id get
    // one event and one plain conflict.
    let inserted = sqlx::query(
        "INSERT INTO calendar_events (
            id, title, description, location, meeting_url, color, calendar_id, busy,
            all_day, start_value, end_value, range_start, range_end, time_zone, rrule,
            exdates, recurrence_id, reminders, attendees, organizer, resource_user_id,
            created_by_user_id, updated_by_user_id, idempotency_key, request_hash,
            recurrence_until
         ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
            $16, $17, $18, $19, $20, $21, $22, $22, $23, $24, $25
         )
         ON CONFLICT (id) DO NOTHING",
    )
    .bind(&event.id)
    .bind(&event.title)
    .bind(&event.description)
    .bind(&event.location)
    .bind(&event.meeting_url)
    .bind(&event.color)
    .bind(&event.calendar_id)
    .bind(event.busy)
    .bind(event.all_day)
    .bind(&event.start)
    .bind(&event.end)
    .bind(range_start)
    .bind(range_end)
    .bind(&event.time_zone)
    .bind(&event.rrule)
    .bind(&event.exdates)
    .bind(&event.recurrence_id)
    .bind(event.reminders.as_ref().map(Json))
    .bind(event.attendees.as_ref().map(Json))
    .bind(&event.organizer)
    .bind(&event.resource_user_id)
    .bind(actor_id)
    .bind(key)
    .bind(&hash)
    .bind(series_until)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if inserted == 0 {
        return Err(AppError::conflict(
            "This event already exists. Reload the calendar and try again.",
        ));
    }
    write_audit(
        &mut tx,
        actor_id,
        "calendar_event.create",
        &event.id,
        1,
        Some((&event, range_start, range_end)),
    )
    .await?;
    tx.commit().await?;
    get_event(pool, names, &event.id).await
}

/// Locks a live event for a change and checks the expected version.
/// Returns its author and lane person.
async fn lock_live_event(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    expected_version: i32,
) -> Result<(String, Option<String>), AppError> {
    let row = sqlx::query(
        "SELECT created_by_user_id, resource_user_id, version FROM calendar_events
         WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(event_not_found)?;
    let version: i32 = row.try_get("version")?;
    if version != expected_version {
        return Err(AppError::version_conflict(version));
    }
    Ok((
        row.try_get("created_by_user_id")?,
        row.try_get("resource_user_id")?,
    ))
}

/// Replaces every editable field of a live event. Any staff member may edit
/// any event.
pub async fn update_event(
    pool: &PgPool,
    names: StaffNames<'_>,
    actor_id: &str,
    id: &str,
    request: CalendarEventRequest,
) -> Result<CalendarEvent, AppError> {
    if request.idempotency_key.is_some()
        || request
            .id
            .as_deref()
            .is_some_and(|body_id| body_id.trim() != id)
    {
        return Err(AppError::validation(
            "This request could not be read. Reload and try again.",
        ));
    }
    let Some(expected_version) = request.expected_version else {
        return Err(AppError::validation(
            "This request could not be read. Reload and try again.",
        ));
    };
    if !valid_event_id(id) {
        return Err(event_not_found());
    }
    let event = validate_event(id, &request)?;
    let mut tx = pool.begin().await?;
    let (_, current_resource) = lock_live_event(&mut tx, id, expected_version).await?;
    check_time_zone(&mut tx, event.time_zone.as_deref()).await?;
    check_resource_user(
        &mut tx,
        names,
        event.resource_user_id.as_deref(),
        current_resource.as_deref() == event.resource_user_id.as_deref(),
    )
    .await?;
    let (range_start, range_end) = resolve_span(&mut tx, event.span).await?;
    let series_until = event
        .rrule
        .as_deref()
        .and_then(|rule| recurrence_until(rule, &event.start, range_start, range_end));
    let version: i32 = sqlx::query_scalar(
        "UPDATE calendar_events SET
            title = $2, description = $3, location = $4, meeting_url = $5, color = $6,
            calendar_id = $7, busy = $8, all_day = $9, start_value = $10, end_value = $11,
            range_start = $12, range_end = $13, time_zone = $14, rrule = $15, exdates = $16,
            recurrence_id = $17, reminders = $18, attendees = $19, organizer = $20,
            resource_user_id = $21, updated_by_user_id = $22, recurrence_until = $23,
            updated_at = clock_timestamp(), version = version + 1
         WHERE id = $1
         RETURNING version",
    )
    .bind(id)
    .bind(&event.title)
    .bind(&event.description)
    .bind(&event.location)
    .bind(&event.meeting_url)
    .bind(&event.color)
    .bind(&event.calendar_id)
    .bind(event.busy)
    .bind(event.all_day)
    .bind(&event.start)
    .bind(&event.end)
    .bind(range_start)
    .bind(range_end)
    .bind(&event.time_zone)
    .bind(&event.rrule)
    .bind(&event.exdates)
    .bind(&event.recurrence_id)
    .bind(event.reminders.as_ref().map(Json))
    .bind(event.attendees.as_ref().map(Json))
    .bind(&event.organizer)
    .bind(&event.resource_user_id)
    .bind(actor_id)
    .bind(series_until)
    .fetch_one(&mut *tx)
    .await?;
    write_audit(
        &mut tx,
        actor_id,
        "calendar_event.update",
        id,
        version,
        Some((&event, range_start, range_end)),
    )
    .await?;
    tx.commit().await?;
    get_event(pool, names, id).await
}

/// Marks a live event removed. The owner removes any event; others only
/// events they created.
pub async fn remove_event(
    pool: &PgPool,
    actor_id: &str,
    actor_is_owner: bool,
    id: &str,
    request: CalendarEventRemove,
) -> Result<(), AppError> {
    if !valid_event_id(id) {
        return Err(event_not_found());
    }
    let mut tx = pool.begin().await?;
    let row = sqlx::query(
        "SELECT created_by_user_id, version FROM calendar_events
         WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(event_not_found)?;
    let author: String = row.try_get("created_by_user_id")?;
    if author != actor_id && !actor_is_owner {
        return Err(AppError::forbidden());
    }
    let version: i32 = row.try_get("version")?;
    if version != request.expected_version {
        return Err(AppError::version_conflict(version));
    }
    sqlx::query(
        "UPDATE calendar_events
         SET removed_at = clock_timestamp(), removed_by_user_id = $2
         WHERE id = $1",
    )
    .bind(id)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    write_audit(
        &mut tx,
        actor_id,
        "calendar_event.remove",
        id,
        version,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(all_day: bool, start: &str, end: &str) -> CalendarEventRequest {
        serde_json::from_value(serde_json::json!({
            "id": "ev-12345678",
            "title": "  Supplier visit  ",
            "all_day": all_day,
            "start": start,
            "end": end,
        }))
        .expect("request")
    }

    fn code(result: Result<ValidEvent, AppError>) -> &'static str {
        result.expect_err("refused").code
    }

    #[test]
    fn ids_follow_the_client_shape() {
        assert!(valid_event_id("ev-0b6f1c9e-4c1d-4c1e-9b1a-2f7e3d4c5b6a"));
        assert!(valid_event_id("A1234567"));
        assert!(!valid_event_id("ev-1234"));
        assert!(!valid_event_id("-ev-12345678"));
        assert!(!valid_event_id("ev-1234567@20261103"));
        assert!(!valid_event_id("ev-12345678#2026-11-03"));
        assert!(!valid_event_id(&"a".repeat(81)));
        assert!(valid_event_id(&"a".repeat(80)));
    }

    #[test]
    fn instants_match_the_kloq_formats() {
        assert!(matches!(
            parse_instant("2026-11-03"),
            Some(Instant::Date(_))
        ));
        for value in [
            "2026-11-03T09:30:00+03:00",
            "2026-11-03T09:30:00Z",
            "2026-11-03T09:30+03:00",
            "2026-11-03T09:30Z",
            "2026-11-03T09:30:00-05:30",
        ] {
            assert!(
                matches!(parse_instant(value), Some(Instant::Timed(_))),
                "{value}"
            );
        }
        for value in [
            "2026-11-3",
            "2026-13-03",
            "2026-11-03T09:30:00",
            "2026-11-03T09:30:00.123Z",
            "2026-11-03 09:30:00Z",
            "2026-11-03T9:30:00Z",
            "2026-11-03T09:30:00+0300",
            "1969-12-31",
            "",
        ] {
            assert!(parse_instant(value).is_none(), "{value}");
        }
        assert_eq!(
            parse_timed("2026-11-03T09:30+03:00"),
            parse_timed("2026-11-03T06:30:00Z")
        );
    }

    #[test]
    fn valid_events_are_trimmed_and_blank_values_become_null() {
        let mut timed = request(
            false,
            "2026-11-03T09:00:00+03:00",
            "2026-11-03T10:00:00+03:00",
        );
        timed.description = Some("   ".into());
        timed.exdates = Some(vec![]);
        timed.reminders = Some(vec![]);
        let event = validate_event("ev-12345678", &timed).expect("valid");
        assert_eq!(event.title, "Supplier visit");
        assert_eq!(event.description, None);
        assert_eq!(event.exdates, None);
        assert_eq!(event.reminders, None);
        assert!(matches!(event.span, Span::Timed(_, _)));

        let all_day = request(true, "2026-11-03", "2026-11-04");
        assert!(matches!(
            validate_event("ev-12345678", &all_day).expect("valid").span,
            Span::AllDay(_, _)
        ));
    }

    #[test]
    fn invalid_events_are_refused() {
        let good = || request(false, "2026-11-03T09:00:00Z", "2026-11-03T10:00:00Z");
        assert_eq!(code(validate_event("bad id", &good())), "validation_failed");
        let mut empty_title = good();
        empty_title.title = "   ".into();
        assert_eq!(
            code(validate_event("ev-12345678", &empty_title)),
            "validation_failed"
        );
        let mut long_title = good();
        long_title.title = "x".repeat(201);
        assert_eq!(
            code(validate_event("ev-12345678", &long_title)),
            "validation_failed"
        );
        let backwards = request(false, "2026-11-03T10:00:00Z", "2026-11-03T09:00:00Z");
        assert_eq!(
            code(validate_event("ev-12345678", &backwards)),
            "validation_failed"
        );
        let same_day = request(true, "2026-11-03", "2026-11-03");
        assert_eq!(
            code(validate_event("ev-12345678", &same_day)),
            "validation_failed"
        );
        let mixed = request(true, "2026-11-03T09:00:00Z", "2026-11-04");
        assert_eq!(
            code(validate_event("ev-12345678", &mixed)),
            "validation_failed"
        );
        let too_long = request(true, "2026-01-01", "2027-01-03");
        assert_eq!(
            code(validate_event("ev-12345678", &too_long)),
            "validation_failed"
        );
        let mut color = good();
        color.color = Some("orange".into());
        assert_eq!(
            code(validate_event("ev-12345678", &color)),
            "validation_failed"
        );
        let mut url = good();
        url.meeting_url = Some("http://meet.example.com/x".into());
        assert_eq!(
            code(validate_event("ev-12345678", &url)),
            "validation_failed"
        );
        let mut rrule = good();
        rrule.rrule = Some("INTERVAL=2".into());
        assert_eq!(
            code(validate_event("ev-12345678", &rrule)),
            "validation_failed"
        );
        let mut reminders = good();
        reminders.reminders = Some(vec![
            Reminder {
                minutes_before: 10,
                method: None
            };
            11
        ]);
        assert_eq!(
            code(validate_event("ev-12345678", &reminders)),
            "validation_failed"
        );
        let mut far = good();
        far.reminders = Some(vec![Reminder {
            minutes_before: 40_321,
            method: None,
        }]);
        assert_eq!(
            code(validate_event("ev-12345678", &far)),
            "validation_failed"
        );
        let mut guests = good();
        guests.attendees = Some(vec![
            Attendee {
                email: "a@b.co".into(),
                name: None,
                status: None,
                optional: None
            };
            51
        ]);
        assert_eq!(
            code(validate_event("ev-12345678", &guests)),
            "validation_failed"
        );
        let mut guest_email = good();
        guest_email.attendees = Some(vec![Attendee {
            email: "nobody".into(),
            name: None,
            status: None,
            optional: None,
        }]);
        assert_eq!(
            code(validate_event("ev-12345678", &guest_email)),
            "validation_failed"
        );
        let mut exdates = good();
        exdates.exdates = Some(vec!["2026-11-03".into(); 501]);
        assert_eq!(
            code(validate_event("ev-12345678", &exdates)),
            "validation_failed"
        );
        let mut zone = good();
        zone.time_zone = Some("Asia/Qatar; DROP".into());
        assert_eq!(
            code(validate_event("ev-12345678", &zone)),
            "validation_failed"
        );
    }

    #[test]
    fn nested_shapes_accept_the_kloq_reminder_name_and_refuse_unknown_values() {
        let reminder: Reminder =
            serde_json::from_value(serde_json::json!({"minutesBefore": 15, "method": "email"}))
                .expect("alias");
        assert_eq!(reminder.minutes_before, 15);
        assert_eq!(
            serde_json::to_value(&reminder).unwrap(),
            serde_json::json!({"minutes_before": 15, "method": "email"})
        );
        assert!(
            serde_json::from_value::<Reminder>(
                serde_json::json!({"minutes_before": 5, "method": "sms"})
            )
            .is_err()
        );
        assert!(
            serde_json::from_value::<Attendee>(
                serde_json::json!({"email": "a@b.co", "status": "maybe"})
            )
            .is_err()
        );
        assert!(
            serde_json::from_value::<Attendee>(serde_json::json!({"email": "a@b.co", "role": "x"}))
                .is_err()
        );
    }

    #[test]
    fn ranges_are_one_to_four_hundred_days() {
        assert!(validate_range("2026-11-01", "2026-12-01").is_ok());
        assert!(validate_range("2026-11-01", "2026-11-02").is_ok());
        assert!(validate_range("2026-11-01", "2026-11-01").is_err());
        assert!(validate_range("2026-11-02", "2026-11-01").is_err());
        assert!(validate_range("2026-01-01", "2027-02-05").is_ok());
        assert!(validate_range("2026-01-01", "2027-02-06").is_err());
        assert!(validate_range("2026-11", "2026-12-01").is_err());
    }

    #[test]
    fn app_date_access_follows_register_rules() {
        let cashier = AppDateAccess::for_staff(true, true);
        assert!(cashier.allows("invoice_due") && !cashier.allows("bill_due"));
        assert!(!cashier.allows("lot_expiry") && cashier.allows("warranty_end"));
        let no_quotes = AppDateAccess::for_staff(false, false);
        assert!(!no_quotes.allows("quote_expiry") && no_quotes.allows("bill_due"));
    }

    fn at(value: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(value)
            .expect("instant")
            .with_timezone(&Utc)
    }

    fn series_end(rule: &str) -> Option<DateTime<Utc>> {
        recurrence_until(
            rule,
            "2026-11-02T09:00:00Z",
            at("2026-11-02T09:00:00Z"),
            at("2026-11-02T10:00:00Z"),
        )
    }

    #[test]
    fn until_bounds_the_series_with_zone_slack() {
        // Date only: the end of that day, then the event length and two days.
        assert_eq!(
            series_end("FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231"),
            Some(at("2027-01-03T01:00:00Z"))
        );
        // Prefix, case, trailing `;` and a `Z` read as wall time.
        assert_eq!(
            series_end("RRULE:freq=daily;until=20261110T090000Z;"),
            Some(at("2026-11-12T10:00:00Z"))
        );
        assert_eq!(
            series_end("FREQ=DAILY;UNTIL=20261110T235960"),
            Some(at("2026-11-13T01:00:00Z"))
        );
        // An UNTIL before the start still covers the first occurrence.
        assert_eq!(
            series_end("FREQ=DAILY;UNTIL=20200101"),
            Some(at("2026-11-02T10:00:00Z"))
        );
    }

    #[test]
    fn count_bounds_the_series_only_when_every_period_repeats() {
        // 10 daily repeats: 11 days, the event length and two days.
        assert_eq!(
            series_end("FREQ=DAILY;COUNT=10"),
            Some(at("2026-11-15T10:00:00Z"))
        );
        assert_eq!(
            series_end("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE,FR;COUNT=6"),
            Some(at("2027-02-10T10:00:00Z"))
        );
        assert_eq!(
            series_end("FREQ=DAILY;BYDAY=MO;COUNT=2"),
            Some(at("2026-11-25T10:00:00Z"))
        );
        assert!(series_end("FREQ=MONTHLY;BYDAY=-1FR;COUNT=3").is_some());
        assert!(series_end("FREQ=MONTHLY;BYMONTHDAY=-28,1;COUNT=3").is_some());
        assert!(series_end("FREQ=YEARLY;BYMONTH=2,8;COUNT=3").is_some());
        assert!(series_end("FREQ=YEARLY;BYDAY=4MO;COUNT=3").is_some());
        assert!(series_end("FREQ=MONTHLY;COUNT=3;WKST=SU").is_some());
        // Periods that may hold no repeat, or rules kloq would not read.
        for rule in [
            "FREQ=MONTHLY;BYDAY=5FR;COUNT=3",
            "FREQ=YEARLY;BYMONTH=2;BYDAY=5MO;COUNT=3",
            // Without BYMONTH kloq looks only in the anchor month.
            "FREQ=YEARLY;BYDAY=5MO;COUNT=3",
            "FREQ=YEARLY;BYDAY=20MO;COUNT=3",
            "FREQ=MONTHLY;BYMONTHDAY=31;COUNT=3",
            "FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13;COUNT=3",
            "FREQ=MONTHLY;BYDAY=MO;BYSETPOS=-1;COUNT=3",
            "FREQ=MONTHLY;BYMONTH=6;COUNT=3",
            "FREQ=WEEKLY;BYDAY=1MO;COUNT=3",
            "FREQ=DAILY;BYMONTHDAY=1;COUNT=3",
            "FREQ=DAILY;X-NOTE=1;COUNT=3",
            "FREQ=DAILY;COUNT=99999999",
            "FREQ=DAILY;COUNT=0",
            "FREQ=DAILY;COUNT=3;UNTIL=20261231",
            "FREQ=DAILY;COUNT=3;COUNT=4",
            "FREQ=HOURLY;COUNT=3",
            "FREQ=DAILY;UNTIL=20261332",
            "FREQ=DAILY;;COUNT=3",
            "COUNT=3",
        ] {
            assert_eq!(series_end(rule), None, "{rule}");
        }
        // A monthly repeat on the 31st skips short months.
        assert_eq!(
            recurrence_until(
                "FREQ=MONTHLY;COUNT=3",
                "2026-10-31",
                at("2026-10-30T21:00:00Z"),
                at("2026-10-31T21:00:00Z"),
            ),
            None
        );
        // A timed start on the 28th can land on the 29th in the viewer's zone,
        // and one on the 1st on the previous month's last day.
        for (rule, start, end) in [
            (
                "FREQ=MONTHLY;COUNT=12",
                "2026-08-01T01:00:00+03:00",
                "2026-08-01T02:00:00+03:00",
            ),
            (
                "FREQ=YEARLY;COUNT=3",
                "2028-03-01T01:00:00+03:00",
                "2028-03-01T02:00:00+03:00",
            ),
        ] {
            assert_eq!(
                recurrence_until(rule, start, at(start), at(end)),
                None,
                "{rule} {start}"
            );
        }
        assert!(
            recurrence_until(
                "FREQ=MONTHLY;COUNT=3",
                "2026-08-02T01:00:00+03:00",
                at("2026-08-02T01:00:00+03:00"),
                at("2026-08-02T02:00:00+03:00"),
            )
            .is_some()
        );
        assert!(
            recurrence_until(
                "FREQ=MONTHLY;COUNT=3",
                "2026-08-01",
                at("2026-07-31T21:00:00Z"),
                at("2026-08-01T21:00:00Z"),
            )
            .is_some()
        );
        assert_eq!(
            recurrence_until(
                "FREQ=MONTHLY;COUNT=3",
                "2026-01-28T23:30:00Z",
                at("2026-01-28T23:30:00Z"),
                at("2026-01-29T00:30:00Z"),
            ),
            None
        );
        assert!(
            recurrence_until(
                "FREQ=MONTHLY;COUNT=3",
                "2026-01-28",
                at("2026-01-27T21:00:00Z"),
                at("2026-01-28T21:00:00Z"),
            )
            .is_some()
        );
    }

    #[test]
    fn open_ended_series_have_no_end() {
        assert_eq!(series_end("FREQ=WEEKLY;BYDAY=MO"), None);
        assert_eq!(series_end("FREQ=YEARLY;INTERVAL=2"), None);
    }

    #[test]
    fn labels_are_one_short_line() {
        assert_eq!(short_label("  Call back\nabout the order"), "Call back");
        let long = "x".repeat(200);
        assert_eq!(short_label(&long).chars().count(), 120);
        assert!(short_label(&long).ends_with('…'));
    }
}

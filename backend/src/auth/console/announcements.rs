//! Console announcements (`docs/specs/platform.md`, Console sign-up and
//! announcements). A Super admin posts a notice to every shop, chosen shops
//! or the shops in one country, in English and optionally Arabic, for a
//! window; ending one keeps the row. Shops read the notices meant for them
//! and each person may hide a dismissible one for themself.

use chrono::{DateTime, Duration, Utc};
use serde::Serialize;
use serde_json::{Value, json};

use crate::AppState;
use crate::auth::console::audit::{Entry, TableAction};
use crate::auth::console::session::ConsoleSession;
use crate::auth::console::shop_actions::{Begun, begin};
use crate::auth::extract::AuthUser;
use crate::db::require_pool;
use crate::error::AppError;

/// Listed on the Console page, newest first.
const LIST_LIMIT: i64 = 200;
/// The most shops one announcement may name.
pub const SHOPS_LIMIT: usize = 500;
/// The furthest ahead an announcement may start.
const START_LIMIT_DAYS: i64 = 90;

/// One announcement as the Console lists it.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct Announcement {
    pub announcement_id: String,
    pub kind: String,
    pub audience: String,
    pub business_ids: Vec<String>,
    pub country_code: Option<String>,
    pub title_en: String,
    pub body_en: String,
    pub title_ar: String,
    pub body_ar: String,
    pub starts_at: DateTime<Utc>,
    pub ends_at: Option<DateTime<Utc>>,
    pub dismissible: bool,
    pub created_by_name: Option<String>,
    pub created_at: DateTime<Utc>,
    pub ended_at: Option<DateTime<Utc>>,
    pub ended_by_name: Option<String>,
    /// People who hid it.
    pub dismissed: i64,
}

pub async fn list(state: &AppState) -> Result<Vec<Announcement>, AppError> {
    let control = require_pool(&state.control)?;
    Ok(sqlx::query_as::<_, Announcement>(
        "SELECT a.announcement_id, a.kind, a.audience, a.business_ids, a.country_code,
                a.title_en, a.body_en, a.title_ar, a.body_ar, a.starts_at, a.ends_at,
                a.dismissible, c.display_name AS created_by_name, a.created_at, a.ended_at,
                e.display_name AS ended_by_name,
                (SELECT count(*) FROM kawave_control.console_announcement_dismissals d
                 WHERE d.announcement_id = a.announcement_id) AS dismissed
         FROM kawave_control.console_announcements a
         LEFT JOIN kawave_control.console_operators c ON c.operator_id = a.created_by
         LEFT JOIN kawave_control.console_operators e ON e.operator_id = a.ended_by
         ORDER BY a.created_at DESC, a.announcement_id
         LIMIT $1",
    )
    .bind(LIST_LIMIT)
    .fetch_all(control)
    .await?)
}

/// A new announcement as the Console sends it, before checks.
#[derive(Debug, Clone)]
pub struct AnnouncementWrite {
    pub kind: String,
    pub audience: String,
    pub business_ids: Vec<String>,
    pub country_code: Option<String>,
    pub title_en: String,
    pub body_en: String,
    pub title_ar: String,
    pub body_ar: String,
    /// Empty: now.
    pub starts_at: Option<DateTime<Utc>>,
    pub ends_at: Option<DateTime<Utc>>,
    pub dismissible: bool,
}

fn checked_title(raw: &str, required: bool) -> Result<String, AppError> {
    let title = raw.trim();
    let count = title.chars().count();
    if (required && count == 0) || count > 120 || title.chars().any(char::is_control) {
        return Err(AppError::validation(
            "Enter a title of up to 120 characters.",
        ));
    }
    Ok(title.to_string())
}

fn checked_body(raw: &str) -> Result<String, AppError> {
    let body = raw.trim();
    if body.chars().count() > 1000 {
        return Err(AppError::validation(
            "Keep the message to 1,000 characters.",
        ));
    }
    Ok(body.to_string())
}

/// The announcement as stored: words trimmed, the audience complete and the
/// window sound.
pub fn checked(
    write: &AnnouncementWrite,
    now: DateTime<Utc>,
) -> Result<AnnouncementWrite, AppError> {
    if !matches!(write.kind.as_str(), "news" | "maintenance" | "problem") {
        return Err(AppError::validation("Choose what kind of notice this is."));
    }
    let mut business_ids = Vec::new();
    let mut country_code = None;
    match write.audience.as_str() {
        "all" => {}
        "shops" => {
            business_ids = write
                .business_ids
                .iter()
                .map(|id| id.trim().to_string())
                .filter(|id| !id.is_empty())
                .collect();
            business_ids.sort();
            business_ids.dedup();
            if business_ids.is_empty() || business_ids.len() > SHOPS_LIMIT {
                return Err(AppError::validation("Choose 1 to 500 shops."));
            }
        }
        "country" => {
            let code = write
                .country_code
                .as_deref()
                .map(|code| code.trim().to_ascii_uppercase())
                .unwrap_or_default();
            if crate::locale::country(&code).is_none() {
                return Err(AppError::validation("Choose a country."));
            }
            country_code = Some(code);
        }
        _ => return Err(AppError::validation("Choose who sees this notice.")),
    }
    let starts_at = write.starts_at.unwrap_or(now).max(now);
    if starts_at > now + Duration::days(START_LIMIT_DAYS) {
        return Err(AppError::validation(
            "Start the notice within the next 90 days.",
        ));
    }
    if write.ends_at.is_some_and(|ends_at| ends_at <= starts_at) {
        return Err(AppError::validation("End the notice after it starts."));
    }
    Ok(AnnouncementWrite {
        kind: write.kind.clone(),
        audience: write.audience.clone(),
        business_ids,
        country_code,
        title_en: checked_title(&write.title_en, true)?,
        body_en: checked_body(&write.body_en)?,
        title_ar: checked_title(&write.title_ar, false)?,
        body_ar: checked_body(&write.body_ar)?,
        starts_at: Some(starts_at),
        ends_at: write.ends_at,
        dismissible: write.dismissible,
    })
}

/// Post an announcement (super admin, code again, a reason and an
/// idempotency key). Named shops must exist.
pub async fn create(
    state: &AppState,
    session: &ConsoleSession,
    write: &AnnouncementWrite,
    action: &TableAction,
) -> Result<Value, AppError> {
    let write = checked(write, Utc::now())?;
    let mut tx = match begin(
        state,
        session,
        "console_announcements",
        &action.idempotency_key,
        "announcement.create",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    if !write.business_ids.is_empty() {
        let known: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.businesses WHERE business_id = ANY($1)",
        )
        .bind(&write.business_ids)
        .fetch_one(&mut *tx)
        .await?;
        if known != write.business_ids.len() as i64 {
            return Err(AppError::validation(
                "One of the shops could not be found. Choose the shops again.",
            ));
        }
    }
    let announcement_id = crate::ids::new_id();
    sqlx::query(
        "INSERT INTO kawave_control.console_announcements
             (announcement_id, kind, audience, business_ids, country_code, title_en, body_en,
              title_ar, body_ar, starts_at, ends_at, dismissible, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)",
    )
    .bind(&announcement_id)
    .bind(&write.kind)
    .bind(&write.audience)
    .bind(&write.business_ids)
    .bind(&write.country_code)
    .bind(&write.title_en)
    .bind(&write.body_en)
    .bind(&write.title_ar)
    .bind(&write.body_ar)
    .bind(write.starts_at)
    .bind(write.ends_at)
    .bind(write.dismissible)
    .bind(&session.operator.operator_id)
    .execute(&mut *tx)
    .await?;
    let response = json!({ "announcement_id": announcement_id });
    // The target is the table `begin` checked, so a retry with the same key
    // replays this answer; the new announcement's id is kept in `after`.
    Entry::by(session, "announcement.create")
        .target("console_announcements", "console_announcements")
        .reason(&action.reason)
        .after(json!({
            "announcement_id": announcement_id,
            "kind": write.kind,
            "audience": write.audience,
            "shops": write.business_ids.len(),
            "country_code": write.country_code,
            "title_en": write.title_en,
            "starts_at": write.starts_at,
            "ends_at": write.ends_at,
            "dismissible": write.dismissible,
        }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// End an announcement now. The row and its dismissals stay.
pub async fn end(
    state: &AppState,
    session: &ConsoleSession,
    announcement_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let mut tx = match begin(
        state,
        session,
        announcement_id,
        &action.idempotency_key,
        "announcement.end",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let ended: Option<Option<DateTime<Utc>>> = sqlx::query_scalar(
        "SELECT ended_at FROM kawave_control.console_announcements
         WHERE announcement_id = $1 FOR UPDATE",
    )
    .bind(announcement_id)
    .fetch_optional(&mut *tx)
    .await?;
    match ended {
        None => return Err(AppError::not_found("That notice could not be found.")),
        Some(Some(_)) => {
            return Err(AppError::conflict("This notice has already ended."));
        }
        Some(None) => {}
    }
    let ended_at: DateTime<Utc> = sqlx::query_scalar(
        "UPDATE kawave_control.console_announcements
         SET ended_at = clock_timestamp(), ended_by = $2
         WHERE announcement_id = $1
         RETURNING ended_at",
    )
    .bind(announcement_id)
    .bind(&session.operator.operator_id)
    .fetch_one(&mut *tx)
    .await?;
    let response = json!({ "ended_at": ended_at });
    Entry::by(session, "announcement.end")
        .target("announcement", announcement_id)
        .reason(&action.reason)
        .after(response.clone())
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

// ---------------------------------------------------------------------------
// Shops

/// A notice as a shop sees it; the app shows the Arabic words when the
/// person reads Arabic and they are not empty.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct ShopNotice {
    pub announcement_id: String,
    pub kind: String,
    pub title_en: String,
    pub body_en: String,
    pub title_ar: String,
    pub body_ar: String,
    pub starts_at: DateTime<Utc>,
    pub ends_at: Option<DateTime<Utc>>,
    pub dismissible: bool,
}

/// A maintenance window that has not ended yet.
#[derive(Debug, Clone, Serialize)]
pub struct MaintenanceWindow {
    pub starts_at: DateTime<Utc>,
    pub ends_at: DateTime<Utc>,
    /// Changes are refused now.
    pub active: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShopNotices {
    pub notices: Vec<ShopNotice>,
    pub maintenance: Option<MaintenanceWindow>,
}

/// The notices for this person's shop now, without the ones they hid, and
/// the maintenance window. Without a control database there are none.
pub async fn for_shop(state: &AppState, user: &AuthUser) -> Result<ShopNotices, AppError> {
    let settings = crate::auth::console::settings::current(state).await;
    let now = Utc::now();
    let maintenance = match (settings.maintenance_starts_at, settings.maintenance_ends_at) {
        (Some(starts_at), Some(ends_at)) if ends_at > now => Some(MaintenanceWindow {
            starts_at,
            ends_at,
            active: settings.in_maintenance(now),
        }),
        _ => None,
    };
    let Ok(control) = require_pool(&state.control) else {
        return Ok(ShopNotices {
            notices: Vec::new(),
            maintenance,
        });
    };
    let pool = user.tenant_pool(state)?;
    let country: Option<String> =
        sqlx::query_scalar("SELECT country_code FROM shop_settings WHERE id = 1")
            .fetch_optional(&pool)
            .await?;
    let notices = sqlx::query_as::<_, ShopNotice>(
        "SELECT a.announcement_id, a.kind, a.title_en, a.body_en, a.title_ar, a.body_ar,
                a.starts_at, a.ends_at, a.dismissible
         FROM kawave_control.console_announcements a
         WHERE a.ended_at IS NULL AND a.starts_at <= now()
           AND (a.ends_at IS NULL OR a.ends_at > now())
           AND (a.audience = 'all'
                OR (a.audience = 'shops' AND $1::text = ANY(a.business_ids))
                OR (a.audience = 'country' AND a.country_code = $2::text))
           AND NOT EXISTS (
                SELECT 1 FROM kawave_control.console_announcement_dismissals d
                WHERE d.announcement_id = a.announcement_id AND d.identity_id = $3::text)
         ORDER BY a.starts_at DESC, a.announcement_id
         LIMIT 5",
    )
    .bind(&user.business_id)
    .bind(country)
    .bind(&user.identity_id)
    .fetch_all(control)
    .await?;
    Ok(ShopNotices {
        notices,
        maintenance,
    })
}

/// Hide a dismissible notice for this person. Hiding it again changes
/// nothing.
pub async fn dismiss(
    state: &AppState,
    user: &AuthUser,
    announcement_id: &str,
) -> Result<(), AppError> {
    let missing = || AppError::not_found("That notice could not be found.");
    let identity_id = user.identity_id.as_deref().ok_or_else(missing)?;
    let control = require_pool(&state.control)?;
    let dismissible: Option<bool> = sqlx::query_scalar(
        "SELECT dismissible FROM kawave_control.console_announcements
         WHERE announcement_id = $1 AND ended_at IS NULL",
    )
    .bind(announcement_id)
    .fetch_optional(control)
    .await?;
    match dismissible {
        None => return Err(missing()),
        Some(false) => return Err(AppError::validation("This notice stays until it ends.")),
        Some(true) => {}
    }
    sqlx::query(
        "INSERT INTO kawave_control.console_announcement_dismissals (announcement_id, identity_id)
         VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(announcement_id)
    .bind(identity_id)
    .execute(control)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write() -> AnnouncementWrite {
        AnnouncementWrite {
            kind: "news".into(),
            audience: "all".into(),
            business_ids: Vec::new(),
            country_code: None,
            title_en: "  New reports  ".into(),
            body_en: String::new(),
            title_ar: String::new(),
            body_ar: String::new(),
            starts_at: None,
            ends_at: None,
            dismissible: true,
        }
    }

    #[test]
    fn announcements_are_checked_as_stored() {
        let now = Utc::now();
        let stored = checked(&write(), now).expect("valid");
        assert_eq!(stored.title_en, "New reports");
        assert_eq!(stored.starts_at, Some(now));

        let mut shops = write();
        shops.audience = "shops".into();
        assert!(checked(&shops, now).is_err());
        shops.business_ids = vec!["b2".into(), " b1 ".into(), "b2".into()];
        assert_eq!(
            checked(&shops, now).expect("valid").business_ids,
            ["b1", "b2"]
        );

        let mut country = write();
        country.audience = "country".into();
        country.country_code = Some("qa".into());
        assert_eq!(
            checked(&country, now)
                .expect("valid")
                .country_code
                .as_deref(),
            Some("QA")
        );
        country.country_code = Some("ZZ".into());
        assert!(checked(&country, now).is_err());

        let mut window = write();
        window.ends_at = Some(now - Duration::minutes(1));
        assert!(checked(&window, now).is_err());
        window.starts_at = Some(now + Duration::days(91));
        window.ends_at = None;
        assert!(checked(&window, now).is_err());

        let mut blank = write();
        blank.title_en = "  ".into();
        assert!(checked(&blank, now).is_err());
        let mut kind = write();
        kind.kind = "sale".into();
        assert!(checked(&kind, now).is_err());
    }
}

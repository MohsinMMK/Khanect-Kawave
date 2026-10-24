//! Shop access approval (control migration 0011, `docs/specs/platform.md`,
//! Shop access). A shop started by signup is held after its setup until the
//! product owner lets it in: with the emailed approve link, with the access
//! code the owner hands to the shop, or with the `khanect-shop-access`
//! operator command. Shops that existed before 0011 are approved.
//!
//! Only hashes are stored. The code and the link are minted once, when the
//! setup is first completed with an approver email set (or later by the
//! recovery worker once one is set); the raw values exist only in the
//! sealed approver email. Approval clears both hashes.

use sqlx::{PgPool, Postgres, Transaction};

use crate::auth::session::{hash_token, tokens_match};
use crate::error::AppError;

/// Wrong codes in a row before the code box locks.
pub const MAX_CODE_FAILURES: i32 = 5;
/// How long the code box stays locked the first time; each further lock
/// for the same shop doubles it, up to [`MAX_CODE_LOCK_MINUTES`].
pub const CODE_LOCK_MINUTES: i64 = 15;
/// The longest lock: a day, so guessing a 6-digit code stays hopeless.
pub const MAX_CODE_LOCK_MINUTES: i64 = 24 * 60;
/// Digits in an access code.
pub const CODE_DIGITS: usize = 6;
/// Who receives new-shop emails. Unset: no email; use the operator command.
pub const APPROVER_ENV: &str = "KHANECT_ACCESS_APPROVER_EMAIL";
/// How many times a declined shop may ask again; a second decline is final
/// (control migration 0014).
pub const MAX_REREQUESTS: i32 = 1;

/// How a shop was let in, as stored in `access_approved_via`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApprovedVia {
    Code,
    Link,
    Command,
    /// A Console operator approved it (control migration 0013).
    Console,
    /// Approval was off in the Console when setup finished (0019).
    Automatic,
}

impl ApprovedVia {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Code => "code",
            Self::Link => "link",
            Self::Command => "command",
            Self::Console => "console",
            Self::Automatic => "automatic",
        }
    }
}

/// Sealed-mail context for the approver email. No secrets in Debug.
#[derive(Clone)]
pub struct ApproverMail {
    pub key: [u8; 32],
    pub from: String,
    pub app_url: String,
    pub recipient: String,
}

impl std::fmt::Debug for ApproverMail {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ApproverMail")
            .field("key", &"[redacted 32 bytes]")
            .field("from", &self.from)
            .field("app_url", &crate::email::redacted_app_url(&self.app_url))
            .field("recipient", &"[redacted]")
            .finish()
    }
}

/// Read and check the approver address. `Ok(None)` when unset.
pub fn approver_from_value(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(raw) = raw.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let email = crate::auth::credentials::normalize_email(raw);
    crate::email::validate_email_address(&email)
        .map_err(|_| format!("{APPROVER_ENV} is not a valid email address"))?;
    Ok(Some(email))
}

/// The code hash is bound to the business, so one shop's code never opens
/// another shop.
pub fn code_hash(business_id: &str, code: &str) -> String {
    hash_token(&format!("kawave-shop-access:{business_id}:{code}"))
}

fn new_code() -> String {
    use rand::TryRng;
    // Rejection sampling keeps every code equally likely.
    const LIMIT: u32 = u32::MAX - (u32::MAX % 1_000_000);
    loop {
        let mut bytes = [0u8; 4];
        rand::rngs::SysRng
            .try_fill_bytes(&mut bytes)
            .expect("os rng");
        let value = u32::from_le_bytes(bytes);
        if value < LIMIT {
            return format!("{:0width$}", value % 1_000_000, width = CODE_DIGITS);
        }
    }
}

/// Digits only: spaces and dashes a person types around the code are ignored.
pub fn normalize_code(raw: &str) -> Option<String> {
    let code: String = raw
        .chars()
        .filter(|ch| !ch.is_whitespace() && *ch != '-')
        .collect();
    (code.len() == CODE_DIGITS && code.chars().all(|ch| ch.is_ascii_digit())).then_some(code)
}

/// Mark a shop created by signup as waiting. Called once from the
/// first-admin commit; later calls and approved shops are untouched.
pub async fn hold_new_shop_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.businesses SET access_status = 'pending'
         WHERE business_id = $1 AND access_status = 'approved'
           AND access_approved_at IS NULL AND access_requested_at IS NULL",
    )
    .bind(business_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Inside the setup-completion transaction: record the request once and,
/// when an approver email is set, mint the code and the approve link and
/// queue the email. Without an approver the shop waits with no code; the
/// recovery worker sends it once an approver is configured. Replays and
/// approved shops do nothing. Returns whether a request was made.
pub async fn request_access_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    owner_identity_id: &str,
    mail: Option<&ApproverMail>,
) -> Result<bool, AppError> {
    let Some(mail) = mail else {
        let recorded = sqlx::query(
            "UPDATE kawave_control.businesses SET access_requested_at = clock_timestamp()
             WHERE business_id = $1 AND access_status = 'pending'
               AND access_code_hash IS NULL AND access_requested_at IS NULL",
        )
        .bind(business_id)
        .execute(&mut **tx)
        .await?;
        if recorded.rows_affected() == 0 {
            return Ok(false);
        }
        tracing::warn!(
            "a new shop is waiting for access and no approver email is set; approve it with khanect-shop-access"
        );
        return Ok(true);
    };
    mint_and_mail_tx(tx, business_id, owner_identity_id, mail).await
}

/// Mint the code and the link for a waiting shop that has none yet and
/// queue the approver email, in the caller's transaction. Each code gets
/// its own outbox key (the outbox keeps the first email per key), so a
/// resend or a second request is never dropped; minting only happens while
/// the shop has no code, under its row lock.
async fn mint_and_mail_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    owner_identity_id: &str,
    mail: &ApproverMail,
) -> Result<bool, AppError> {
    let dedupe_key = format!("shop-access-{business_id}-{}", crate::ids::new_id());
    let code = new_code();
    let link_token = crate::email::new_capability_token();
    let shop: Option<String> = sqlx::query_scalar(
        "UPDATE kawave_control.businesses
         SET access_code_hash = $2, access_link_hash = $3,
             access_requested_at = COALESCE(access_requested_at, clock_timestamp())
         WHERE business_id = $1 AND access_status = 'pending' AND access_code_hash IS NULL
         RETURNING display_name",
    )
    .bind(business_id)
    .bind(code_hash(business_id, &code))
    .bind(hash_token(&link_token))
    .fetch_optional(&mut **tx)
    .await?;
    let Some(shop) = shop else {
        return Ok(false);
    };
    let owner: Option<String> = sqlx::query_scalar(
        "SELECT email_normalized FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(owner_identity_id)
    .fetch_optional(&mut **tx)
    .await?;
    let owner = owner.unwrap_or_default();
    enqueue_approver_email_tx(tx, mail, &dedupe_key, &shop, &owner, &code, &link_token).await?;
    Ok(true)
}

async fn first_owner_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
) -> Result<String, AppError> {
    let owner: Option<String> = sqlx::query_scalar(
        "SELECT m.identity_id FROM kawave_control.memberships m
         WHERE m.business_id = $1 AND m.canonical_role = 'admin'
         ORDER BY m.created_at, m.identity_id LIMIT 1",
    )
    .bind(business_id)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(owner.unwrap_or_default())
}

/// Console resend: a new code and link for a shop that finished setup and
/// waits, emailed to the approver, so the old ones stop working. `false`
/// when the shop is not waiting. The caller holds the business row lock.
pub async fn remint_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    mail: &ApproverMail,
) -> Result<bool, AppError> {
    let cleared = sqlx::query(
        "UPDATE kawave_control.businesses
         SET access_code_hash = NULL, access_link_hash = NULL
         WHERE business_id = $1 AND access_status = 'pending'
           AND access_requested_at IS NOT NULL",
    )
    .bind(business_id)
    .execute(&mut **tx)
    .await?;
    if cleared.rows_affected() == 0 {
        return Ok(false);
    }
    let owner = first_owner_tx(tx, business_id).await?;
    mint_and_mail_tx(tx, business_id, &owner, mail).await
}

/// Decline a shop that finished setup and waits: the code and link stop
/// working and the owner reads `reason` on the waiting page. `false` when
/// the shop was not waiting. The caller holds the business row lock.
pub async fn decline_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    reason: &str,
) -> Result<bool, AppError> {
    let done = sqlx::query(
        "UPDATE kawave_control.businesses
         SET access_status = 'declined', access_code_hash = NULL, access_link_hash = NULL,
             access_failures = 0, access_locked_until = NULL,
             access_declined_at = clock_timestamp(), access_decline_reason = $2,
             access_info_requested_at = NULL
         WHERE business_id = $1 AND access_status = 'pending'
           AND access_requested_at IS NOT NULL",
    )
    .bind(business_id)
    .bind(reason)
    .execute(&mut **tx)
    .await?;
    Ok(done.rows_affected() == 1)
}

fn decline_final() -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "access_declined_final",
        "Khanect declined this shop again, so it cannot ask a third time. Contact Kawave.",
    )
}

/// After a decline the owner fixes the setup and asks again, once: the
/// shop waits again and the approver gets a new code and link. Asking for a
/// shop that waits or is approved changes nothing.
pub async fn ask_again(
    control: &PgPool,
    business_id: &str,
    mail: Option<&ApproverMail>,
) -> Result<(), AppError> {
    let mut tx = control.begin().await?;
    let row: Option<(String, i32)> = sqlx::query_as(
        "SELECT access_status, access_rerequest_count
         FROM kawave_control.businesses WHERE business_id = $1 FOR UPDATE",
    )
    .bind(business_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((status, asked)) = row else {
        return Err(AppError::forbidden());
    };
    if status != "declined" {
        tx.commit().await?;
        return Ok(());
    }
    if asked >= MAX_REREQUESTS {
        return Err(decline_final());
    }
    sqlx::query(
        "UPDATE kawave_control.businesses
         SET access_status = 'pending', access_rerequest_count = access_rerequest_count + 1,
             access_requested_at = clock_timestamp(), access_info_requested_at = NULL
         WHERE business_id = $1",
    )
    .bind(business_id)
    .execute(&mut *tx)
    .await?;
    match mail {
        Some(mail) => {
            let owner = first_owner_tx(&mut tx, business_id).await?;
            mint_and_mail_tx(&mut tx, business_id, &owner, mail).await?;
        }
        None => tracing::warn!(
            "a declined shop asked again and no approver email is set; approve it with khanect-shop-access"
        ),
    }
    tx.commit().await?;
    tracing::info!(business_id, "declined shop asked again");
    Ok(())
}

/// Recovery worker: shops that finished setup while no approver email was
/// set get their code and email now. Returns how many were sent.
pub async fn send_waiting_requests(
    control: &PgPool,
    mail: &ApproverMail,
) -> Result<usize, AppError> {
    let waiting: Vec<(String, String)> = sqlx::query_as(
        "SELECT b.business_id,
                COALESCE((SELECT m.identity_id FROM kawave_control.memberships m
                          WHERE m.business_id = b.business_id AND m.canonical_role = 'admin'
                          ORDER BY m.created_at, m.identity_id LIMIT 1), '')
         FROM kawave_control.businesses b
         WHERE b.access_status = 'pending' AND b.access_code_hash IS NULL
           AND b.access_requested_at IS NOT NULL
         ORDER BY b.access_requested_at LIMIT 50",
    )
    .fetch_all(control)
    .await?;
    let mut sent = 0;
    for (business_id, owner_identity_id) in waiting {
        // One shop that cannot be mailed must not hold up the others.
        match resend_one(control, &business_id, &owner_identity_id, mail).await {
            Ok(true) => sent += 1,
            Ok(false) => {}
            Err(error) => {
                tracing::warn!(
                    code = error.code,
                    business_id,
                    "shop access email not queued"
                );
            }
        }
    }
    Ok(sent)
}

async fn resend_one(
    control: &PgPool,
    business_id: &str,
    owner_identity_id: &str,
    mail: &ApproverMail,
) -> Result<bool, AppError> {
    let mut tx = control.begin().await?;
    sqlx::query("SELECT 1 FROM kawave_control.businesses WHERE business_id = $1 FOR UPDATE")
        .bind(business_id)
        .execute(&mut *tx)
        .await?;
    let queued = mint_and_mail_tx(&mut tx, business_id, owner_identity_id, mail).await?;
    tx.commit().await?;
    Ok(queued)
}

async fn enqueue_approver_email_tx(
    tx: &mut Transaction<'_, Postgres>,
    mail: &ApproverMail,
    dedupe_key: &str,
    shop: &str,
    owner: &str,
    code: &str,
    link_token: &str,
) -> Result<(), AppError> {
    use crate::email::{EnqueueMessage, enqueue_email, escape_html};
    let shop_plain: String = shop.chars().filter(|ch| !ch.is_control()).collect();
    let shop_plain = shop_plain.trim();
    let link = format!(
        "{}/approve-shop#t={link_token}",
        mail.app_url.trim_end_matches('/')
    );
    let text = format!(
        "{shop_plain} ({owner}) finished setting up Khanect Kawave and is waiting for access.\n\n\
         Let them in: {link}\n\n\
         Or give them this access code: {code}\n\n\
         If you don't know this shop, ignore this email. It stays waiting."
    );
    let html = format!(
        "<p><strong>{shop}</strong> ({owner}) finished setting up Khanect Kawave and is waiting for access.</p>\
         <p><a href=\"{link}\">Approve this shop</a></p>\
         <p>Or give them this access code: <strong>{code}</strong></p>\
         <p>If you don't know this shop, ignore this email. It stays waiting.</p>",
        shop = escape_html(shop_plain),
        owner = escape_html(owner),
        link = escape_html(&link),
    );
    let mut subject = format!("New shop waiting: {shop_plain}");
    if subject.chars().count() > 150 {
        subject = subject.chars().take(150).collect();
    }
    let id = crate::ids::new_id();
    let message = EnqueueMessage {
        id: id.clone(),
        recipient: mail.recipient.clone(),
        subject,
        html_body: html,
        text_body: text,
        dedupe_key: dedupe_key.to_string(),
        purpose: "shop_access".to_string(),
        priority: 0,
        expires_at: chrono::Utc::now() + chrono::Duration::days(7),
        not_before: chrono::Utc::now(),
        business_id: None,
    };
    enqueue_email(tx, &mail.key, &message)
        .await
        .map_err(|_| AppError::internal())?;
    Ok(())
}

/// Let a waiting shop in. Clears the code and link. `false` when the shop
/// was not waiting (already approved, or unknown).
pub async fn approve_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    via: ApprovedVia,
) -> Result<bool, AppError> {
    let done = sqlx::query(
        "UPDATE kawave_control.businesses
         SET access_status = 'approved', access_code_hash = NULL, access_link_hash = NULL,
             access_failures = 0, access_locked_until = NULL,
             access_approved_at = clock_timestamp(), access_approved_via = $2
         WHERE business_id = $1 AND access_status = 'pending'",
    )
    .bind(business_id)
    .bind(via.as_str())
    .execute(&mut **tx)
    .await?;
    if done.rows_affected() == 1 {
        tracing::info!(via = via.as_str(), business_id, "shop access approved");
    }
    Ok(done.rows_affected() == 1)
}

fn code_wrong() -> AppError {
    AppError::new(
        axum::http::StatusCode::UNPROCESSABLE_ENTITY,
        "access_code_wrong",
        "That code is not right. Check it and try again.",
    )
}

fn code_locked() -> AppError {
    AppError::new(
        axum::http::StatusCode::TOO_MANY_REQUESTS,
        "rate_limited",
        "Too many wrong codes. Wait 15 minutes and try again.",
    )
}

/// The shop enters the access code it was given. Five wrong codes in a row
/// lock the box for 15 minutes; the wrong attempts are committed even
/// though the request fails.
pub async fn enter_code(control: &PgPool, business_id: &str, raw: &str) -> Result<(), AppError> {
    let Some(code) = normalize_code(raw) else {
        return Err(AppError::validation("Enter the 6-digit access code."));
    };
    let mut tx = control.begin().await?;
    let row: Option<(String, Option<String>, bool, bool)> = sqlx::query_as(
        "SELECT access_status, access_code_hash,
                COALESCE(access_locked_until > clock_timestamp(), FALSE),
                access_requested_at IS NOT NULL
         FROM kawave_control.businesses WHERE business_id = $1 FOR UPDATE",
    )
    .bind(business_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((status, stored, locked, requested)) = row else {
        return Err(AppError::unauthenticated());
    };
    if status == "approved" {
        tx.commit().await?;
        return Ok(());
    }
    if status == "declined" {
        tx.commit().await?;
        return Err(AppError::validation(
            "Khanect declined this shop, so codes no longer work. Read why above.",
        ));
    }
    if locked {
        tx.commit().await?;
        return Err(code_locked());
    }
    let Some(stored) = stored else {
        tx.commit().await?;
        return Err(AppError::validation(if requested {
            "No access code has been sent for this shop yet. Ask Khanect for it."
        } else {
            "Finish setting up your shop first. The code is sent when setup is done."
        }));
    };
    if tokens_match(&code_hash(business_id, &code), &stored) {
        approve_tx(&mut tx, business_id, ApprovedVia::Code).await?;
        tx.commit().await?;
        return Ok(());
    }
    // Misses add up until approval (the column's ceiling is 1000). Every
    // fifth one locks the box, each lock twice as long as the last, so the
    // lock ending never hands out a fresh batch of cheap guesses.
    let locked_now: bool = sqlx::query_scalar(
        "UPDATE kawave_control.businesses
         SET access_failures = LEAST(access_failures + 1, 1000),
             access_locked_until = CASE WHEN LEAST(access_failures + 1, 1000) % $2 = 0
                 THEN clock_timestamp() + make_interval(mins => LEAST(
                     $3::int * power(2, LEAST(LEAST(access_failures + 1, 1000) / $2 - 1, 10))::int,
                     $4::int))
                 ELSE NULL END
         WHERE business_id = $1
         RETURNING access_locked_until IS NOT NULL",
    )
    .bind(business_id)
    .bind(MAX_CODE_FAILURES)
    .bind(CODE_LOCK_MINUTES as i32)
    .bind(MAX_CODE_LOCK_MINUTES as i32)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Err(if locked_now {
        code_locked()
    } else {
        code_wrong()
    })
}

/// What the approve page shows before the button is pressed.
#[derive(Debug, Clone, serde::Serialize)]
pub struct LinkView {
    pub shop_name: String,
    pub owner_email: String,
}

fn link_invalid() -> AppError {
    AppError::new(
        axum::http::StatusCode::NOT_FOUND,
        "access_link_invalid",
        "This link was already used or is no longer valid.",
    )
}

async fn link_view(
    executor: &mut sqlx::PgConnection,
    business_id: &str,
    shop_name: String,
) -> Result<LinkView, AppError> {
    let owner: Option<String> = sqlx::query_scalar(
        "SELECT i.email_normalized
         FROM kawave_control.memberships m
         JOIN kawave_control.identities i ON i.identity_id = m.identity_id
         WHERE m.business_id = $1 AND m.canonical_role = 'admin'
         ORDER BY m.created_at, m.identity_id LIMIT 1",
    )
    .bind(business_id)
    .fetch_optional(executor)
    .await?;
    Ok(LinkView {
        shop_name,
        owner_email: owner.unwrap_or_default(),
    })
}

/// The approve page: which shop this link lets in. Reads only.
pub async fn inspect_link(control: &PgPool, token: &str) -> Result<LinkView, AppError> {
    if !crate::auth::lifecycle::valid_cap_token(token) {
        return Err(link_invalid());
    }
    let mut connection = control.acquire().await?;
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT business_id, display_name FROM kawave_control.businesses
         WHERE access_link_hash = $1 AND access_status = 'pending'",
    )
    .bind(hash_token(token))
    .fetch_optional(&mut *connection)
    .await?;
    let (business_id, shop_name) = row.ok_or_else(link_invalid)?;
    link_view(&mut connection, &business_id, shop_name).await
}

/// The approve button. Single use: approval clears the link.
pub async fn approve_link(control: &PgPool, token: &str) -> Result<LinkView, AppError> {
    if !crate::auth::lifecycle::valid_cap_token(token) {
        return Err(link_invalid());
    }
    let mut tx = control.begin().await?;
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT business_id, display_name FROM kawave_control.businesses
         WHERE access_link_hash = $1 AND access_status = 'pending' FOR UPDATE",
    )
    .bind(hash_token(token))
    .fetch_optional(&mut *tx)
    .await?;
    let (business_id, shop_name) = row.ok_or_else(link_invalid)?;
    let view = link_view(&mut tx, &business_id, shop_name).await?;
    approve_tx(&mut tx, &business_id, ApprovedVia::Link).await?;
    tx.commit().await?;
    Ok(view)
}

/// One waiting shop, for the operator command. No secrets.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct PendingShop {
    pub business_id: String,
    pub shop_name: String,
    pub owner_email: String,
    pub requested_at: Option<chrono::DateTime<chrono::Utc>>,
    /// The approver email with the code and link was queued.
    pub emailed: bool,
}

/// Waiting shops, oldest first. A shop still in setup has no request time.
pub async fn list_pending(control: &PgPool) -> Result<Vec<PendingShop>, AppError> {
    let shops = sqlx::query_as::<_, PendingShop>(
        "SELECT b.business_id, b.display_name AS shop_name,
                COALESCE((SELECT i.email_normalized
                          FROM kawave_control.memberships m
                          JOIN kawave_control.identities i ON i.identity_id = m.identity_id
                          WHERE m.business_id = b.business_id AND m.canonical_role = 'admin'
                          ORDER BY m.created_at, m.identity_id LIMIT 1), '') AS owner_email,
                b.access_requested_at AS requested_at,
                b.access_code_hash IS NOT NULL AS emailed
         FROM kawave_control.businesses b
         WHERE b.access_status = 'pending'
         ORDER BY b.access_requested_at NULLS LAST, b.created_at",
    )
    .fetch_all(control)
    .await?;
    Ok(shops)
}

/// Operator approval by business id. `false` when the shop was not waiting.
pub async fn approve_by_command(control: &PgPool, business_id: &str) -> Result<bool, AppError> {
    let mut tx = control.begin().await?;
    let approved = approve_tx(&mut tx, business_id, ApprovedVia::Command).await?;
    tx.commit().await?;
    Ok(approved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_six_digits() {
        for _ in 0..200 {
            let code = new_code();
            assert_eq!(code.len(), CODE_DIGITS);
            assert!(code.chars().all(|ch| ch.is_ascii_digit()));
        }
    }

    #[test]
    fn typed_codes_ignore_spaces_and_dashes() {
        assert_eq!(normalize_code(" 123 456 ").as_deref(), Some("123456"));
        assert_eq!(normalize_code("123-456").as_deref(), Some("123456"));
        assert_eq!(normalize_code("12345"), None);
        assert_eq!(normalize_code("1234567"), None);
        assert_eq!(normalize_code("12a456"), None);
        assert_eq!(normalize_code("١٢٣٤٥٦"), None);
    }

    #[test]
    fn code_hash_is_bound_to_the_shop() {
        assert_ne!(code_hash("shop-a", "123456"), code_hash("shop-b", "123456"));
        assert_eq!(code_hash("shop-a", "123456").len(), 64);
    }

    #[test]
    fn approver_address_is_checked() {
        assert_eq!(approver_from_value(None), Ok(None));
        assert_eq!(approver_from_value(Some("  ")), Ok(None));
        assert_eq!(
            approver_from_value(Some(" Owner@Example.com ")),
            Ok(Some("owner@example.com".to_string()))
        );
        assert!(approver_from_value(Some("not an email")).is_err());
        // Same normaliser as stored identity emails, not ASCII-only folding.
        assert_eq!(
            approver_from_value(Some(" ÖWNER@Example.com ")),
            Ok(Some("öwner@example.com".to_string()))
        );
    }
}

//! Console email: setup links, email-change links, security alerts and the
//! "you're in" note to an approved shop. Console mail goes out whenever
//! delivery works, whether or not shop registration is open
//! (`LifecycleConfig::resolve_console_mail`).
//!
//! Links carry the raw token in the URL fragment, so it never reaches a
//! server log; only its hash is stored.

use sqlx::{PgPool, Postgres, Transaction};

use crate::auth::console::audit::{Actor, Entry};
use crate::auth::lifecycle::MailCtx;
use crate::auth::session::{hash_token, random_token};
use crate::email::{EnqueueMessage, enqueue_email, escape_html};
use crate::error::AppError;

/// How long a setup or email-change link works.
pub const LINK_HOURS: i64 = 24;
/// Most pending operators one worker pass mails.
const SETUP_BATCH: i64 = 20;

pub(crate) fn plain(value: &str) -> String {
    value
        .chars()
        .filter(|ch| !ch.is_control())
        .collect::<String>()
        .trim()
        .to_string()
}

fn subject(text: String) -> String {
    if text.chars().count() > 150 {
        text.chars().take(150).collect()
    } else {
        text
    }
}

/// Queue one Console email in the caller's transaction. `paragraphs` are
/// plain text; `link` (label, url) is added as its own line.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn queue_tx(
    tx: &mut Transaction<'_, Postgres>,
    mail: &MailCtx,
    recipient: &str,
    subject_line: String,
    paragraphs: &[String],
    link: Option<(&str, &str)>,
    dedupe_key: String,
    purpose: &str,
    expires_hours: i64,
) -> Result<(), AppError> {
    let mut text = paragraphs.join("\n\n");
    let mut html: String = paragraphs
        .iter()
        .map(|paragraph| format!("<p>{}</p>", escape_html(paragraph)))
        .collect();
    if let Some((label, url)) = link {
        text.push_str(&format!("\n\n{label}: {url}"));
        html.push_str(&format!(
            "<p><a href=\"{url}\">{label}</a></p>",
            url = escape_html(url),
            label = escape_html(label),
        ));
    }
    let message = EnqueueMessage {
        id: crate::ids::new_id(),
        recipient: recipient.to_string(),
        subject: subject(subject_line),
        html_body: html,
        text_body: text,
        dedupe_key,
        purpose: purpose.to_string(),
        priority: 0,
        expires_at: chrono::Utc::now() + chrono::Duration::hours(expires_hours),
        not_before: chrono::Utc::now(),
        business_id: None,
    };
    enqueue_email(tx, &mail.key, &message)
        .await
        .map_err(|_| AppError::internal())?;
    Ok(())
}

fn app_link(mail: &MailCtx, path: &str, token: &str) -> String {
    format!("{}{path}#t={token}", mail.app_url.trim_end_matches('/'))
}

/// Insert a single-use link, ending any open link of the same purpose.
/// Returns the raw token for the email.
pub async fn mint_link_tx(
    tx: &mut Transaction<'_, Postgres>,
    operator_id: &str,
    purpose: &str,
    new_email: Option<&str>,
) -> Result<String, AppError> {
    sqlx::query(
        "UPDATE kawave_control.console_setup_links SET replaced_at = now()
         WHERE operator_id = $1 AND purpose = $2 AND used_at IS NULL AND replaced_at IS NULL",
    )
    .bind(operator_id)
    .bind(purpose)
    .execute(&mut **tx)
    .await?;
    let token = random_token();
    sqlx::query(
        "INSERT INTO kawave_control.console_setup_links
             (link_id, operator_id, purpose, token_hash, new_email, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(hours => $6))",
    )
    .bind(crate::ids::new_id())
    .bind(operator_id)
    .bind(purpose)
    .bind(hash_token(&token))
    .bind(new_email)
    .bind(LINK_HOURS as i32)
    .execute(&mut **tx)
    .await?;
    Ok(token)
}

/// Worker catch-up: mail a setup link to every pending operator whose mail
/// is due (set by `khanect-console create` and `reset-two-factor`). Rows
/// another worker holds are skipped. Returns how many were sent.
pub async fn send_due_setup_links(control: &PgPool, mail: &MailCtx) -> Result<usize, AppError> {
    let mut tx = control.begin().await?;
    let due: Vec<(String, String, String, bool)> = sqlx::query_as(
        "SELECT operator_id, email_normalized, display_name, password_hash IS NOT NULL
         FROM kawave_control.console_operators
         WHERE status = 'pending' AND setup_mail_due_at IS NOT NULL
           AND setup_mail_due_at <= now()
         ORDER BY setup_mail_due_at, operator_id
         LIMIT $1
         FOR UPDATE SKIP LOCKED",
    )
    .bind(SETUP_BATCH)
    .fetch_all(&mut *tx)
    .await?;
    for (operator_id, email, name, has_password) in &due {
        let token = mint_link_tx(&mut tx, operator_id, "setup", None).await?;
        let link = app_link(mail, "/console/setup", &token);
        let opening = if *has_password {
            "Your Khanect Console authenticator was reset. Open the link, enter your password and add the Console to your authenticator app again."
        } else {
            "You have a Khanect Console account. Open the link to choose your password and add the Console to your authenticator app."
        };
        queue_tx(
            &mut tx,
            mail,
            email,
            "Set up your Khanect Console account".to_string(),
            &[
                format!("Hello {},", plain(name)),
                opening.to_string(),
                format!(
                    "The link works once, for {LINK_HOURS} hours. If you did not expect it, ignore this email."
                ),
            ],
            Some(("Set up your account", &link)),
            format!("console-setup-{}", crate::ids::new_id()),
            "console_setup",
            LINK_HOURS,
        )
        .await?;
        sqlx::query(
            "UPDATE kawave_control.console_operators SET setup_mail_due_at = NULL
             WHERE operator_id = $1",
        )
        .bind(operator_id)
        .execute(&mut *tx)
        .await?;
        Entry::new(Actor::System, "operator.setup_link_sent")
            .target("operator", operator_id)
            .write_tx(&mut tx)
            .await?;
    }
    tx.commit().await?;
    Ok(due.len())
}

/// Mail a link that confirms a new sign-in email from its own inbox.
pub async fn queue_email_change_tx(
    tx: &mut Transaction<'_, Postgres>,
    mail: &MailCtx,
    operator_id: &str,
    new_email: &str,
) -> Result<(), AppError> {
    let token = mint_link_tx(tx, operator_id, "email_change", Some(new_email)).await?;
    let link = app_link(mail, "/console/confirm-email", &token);
    queue_tx(
        tx,
        mail,
        new_email,
        "Confirm your new Khanect Console email".to_string(),
        &[
            "Open the link to use this address to sign in to the Khanect Console.".to_string(),
            format!(
                "The link works once, for {LINK_HOURS} hours. If you did not ask for this, ignore this email."
            ),
        ],
        Some(("Confirm this email", &link)),
        format!("console-email-{}", crate::ids::new_id()),
        "console_email_change",
        LINK_HOURS,
    )
    .await
}

/// A test email from the Console Email page to the operator's own address.
pub async fn queue_test_tx(
    tx: &mut Transaction<'_, Postgres>,
    mail: &MailCtx,
    recipient: &str,
) -> Result<(), AppError> {
    queue_tx(
        tx,
        mail,
        recipient,
        "Khanect Console test email".to_string(),
        &[
            "This is a test email from the Khanect Console. Email is working.".to_string(),
            "You asked for it from the Email page. Nothing else changed.".to_string(),
        ],
        None,
        format!("console-test-{}", crate::ids::new_id()),
        "console_test",
        1,
    )
    .await
}

/// A security change on an operator's account.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Alert {
    NewDevice,
    PasswordChanged,
    AuthenticatorReplaced,
    RecoveryCodesReplaced,
    EmailChanged,
}

impl Alert {
    fn words(self) -> (&'static str, &'static str) {
        match self {
            Alert::NewDevice => (
                "New sign-in to your Khanect Console account",
                "Someone signed in to your Khanect Console account from a new device.",
            ),
            Alert::PasswordChanged => (
                "Your Khanect Console password was changed",
                "The password for your Khanect Console account was changed and every session was signed out.",
            ),
            Alert::AuthenticatorReplaced => (
                "Your Khanect Console authenticator was replaced",
                "Your Khanect Console account now uses a new authenticator app, and every session was signed out.",
            ),
            Alert::RecoveryCodesReplaced => (
                "New Khanect Console recovery codes",
                "New recovery codes were made for your Khanect Console account. The old ones no longer work.",
            ),
            Alert::EmailChanged => (
                "Your Khanect Console email was changed",
                "Your Khanect Console account now signs in with a different email address.",
            ),
        }
    }
}

/// Send a security alert after the change committed. Best effort: mail
/// being off or failing never undoes the change, so failures are logged.
pub async fn send_alert(
    control: &PgPool,
    mail: Option<MailCtx>,
    recipient: &str,
    alert: Alert,
    device: Option<&str>,
) {
    let Some(mail) = mail else {
        return;
    };
    let (subject_line, opening) = alert.words();
    let mut paragraphs = vec![opening.to_string()];
    if let Some(device) = device.map(plain).filter(|d| !d.is_empty()) {
        paragraphs.push(format!(
            "Device: {}",
            device.chars().take(200).collect::<String>()
        ));
    }
    paragraphs.push(
        "If this was not you, sign in, change your password and replace your authenticator now."
            .to_string(),
    );
    let result = async {
        let mut tx = control.begin().await?;
        queue_tx(
            &mut tx,
            &mail,
            recipient,
            subject_line.to_string(),
            &paragraphs,
            None,
            format!("console-alert-{}", crate::ids::new_id()),
            "console_alert",
            24,
        )
        .await?;
        tx.commit().await?;
        Ok::<(), AppError>(())
    }
    .await;
    if let Err(error) = result {
        tracing::warn!(code = error.code, "Console security alert not queued");
    }
}

/// Tell an approved shop it can start, in the approval's transaction.
pub async fn queue_shop_approved_tx(
    tx: &mut Transaction<'_, Postgres>,
    mail: &MailCtx,
    business_id: &str,
    recipient: &str,
    shop_name: &str,
) -> Result<(), AppError> {
    let shop = plain(shop_name);
    let sign_in = format!("{}/sign-in", mail.app_url.trim_end_matches('/'));
    queue_tx(
        tx,
        mail,
        recipient,
        format!("You're in: {shop}"),
        &[
            format!("{shop} is approved. You can start using Khanect Kawave now."),
            "Sign in with the email and password you set up.".to_string(),
        ],
        Some(("Sign in", &sign_in)),
        format!("shop-approved-{business_id}"),
        "shop_approved",
        24 * 7,
    )
    .await
}

/// What the Console told a shop's owners. English only: shop identities
/// have no language yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShopNotice {
    Declined,
    DetailsRequested,
    Suspended,
    Reactivated,
    SignedOut,
    Closed,
    ExportOffered,
    PlanChanged,
}

impl ShopNotice {
    fn purpose(self) -> &'static str {
        match self {
            ShopNotice::Declined => "shop_declined",
            ShopNotice::DetailsRequested => "shop_info_request",
            ShopNotice::Suspended => "shop_suspended",
            ShopNotice::Reactivated => "shop_reactivated",
            ShopNotice::SignedOut => "shop_signed_out",
            ShopNotice::Closed => "shop_closed",
            ShopNotice::ExportOffered => "shop_export_offered",
            ShopNotice::PlanChanged => "shop_plan_changed",
        }
    }
}

/// Tell a shop's owner what the Console did, in the change's transaction.
/// `message` is the operator's reason or question, shown as written.
pub async fn queue_shop_notice_tx(
    tx: &mut Transaction<'_, Postgres>,
    mail: &MailCtx,
    recipient: &str,
    shop_name: &str,
    notice: ShopNotice,
    message: &str,
    can_ask_again: bool,
) -> Result<(), AppError> {
    let shop = plain(shop_name);
    let base = mail.app_url.trim_end_matches('/');
    let message = message.trim().to_string();
    let (subject_line, paragraphs, link): (String, Vec<String>, Option<(&str, String)>) =
        match notice {
            ShopNotice::Declined => (
                format!("{shop} was not approved"),
                vec![
                    format!("Khanect did not approve {shop}. The reason:"),
                    message,
                    if can_ask_again {
                        "Fix the details, then sign in and ask again.".to_string()
                    } else {
                        "This decision is final. Reply to this email if you think it is wrong."
                            .to_string()
                    },
                ],
                Some(("Sign in", format!("{base}/sign-in"))),
            ),
            ShopNotice::DetailsRequested => (
                format!("Khanect needs more about {shop}"),
                vec![
                    format!("Before approving {shop}, Khanect asks:"),
                    message,
                    "Reply to this email with the answer.".to_string(),
                ],
                None,
            ),
            ShopNotice::Suspended => (
                format!("{shop} is paused"),
                vec![
                    format!(
                        "Khanect paused {shop}, so nobody can sign in to it for now. Your records are kept."
                    ),
                    format!("The reason: {message}"),
                    "Reply to this email to talk to Khanect.".to_string(),
                ],
                None,
            ),
            ShopNotice::Reactivated => (
                format!("{shop} is open again"),
                vec![format!("Khanect reopened {shop}. You can sign in again.")],
                Some(("Sign in", format!("{base}/sign-in"))),
            ),
            ShopNotice::SignedOut => (
                format!("Everyone was signed out of {shop}"),
                vec![
                    format!(
                        "Khanect signed everyone out of {shop}. Each person can sign in again."
                    ),
                    format!("The reason: {message}"),
                    "Reply to this email if you did not expect this.".to_string(),
                ],
                Some(("Sign in", format!("{base}/sign-in"))),
            ),
            ShopNotice::Closed => (
                format!("{shop} is closed"),
                vec![
                    format!(
                        "Khanect closed {shop}, so nobody can sign in to it. Your records are kept and are not deleted."
                    ),
                    format!("The reason: {message}"),
                    "Reply to this email if you need a copy of your records.".to_string(),
                ],
                None,
            ),
            ShopNotice::ExportOffered => (
                format!("Download a copy of {shop}'s records"),
                vec![
                    format!(
                        "Khanect asks you to download a copy of {shop}'s records. Sign in, then open Settings, Your data."
                    ),
                    message,
                ],
                Some(("Open Your data", format!("{base}/settings/data"))),
            ),
            ShopNotice::PlanChanged => (
                format!("{shop}'s plan changed"),
                vec![
                    message,
                    "Reply to this email if you have a question.".to_string(),
                ],
                None,
            ),
        };
    queue_tx(
        tx,
        mail,
        recipient,
        subject_line,
        &paragraphs,
        link.as_ref().map(|(label, url)| (*label, url.as_str())),
        format!("{}-{}", notice.purpose(), crate::ids::new_id()),
        notice.purpose(),
        24 * 7,
    )
    .await
}

/// What the Console did to one person's account or place in a shop. The
/// in-shop changes go to the person and the shop's owners, so they name
/// the person rather than saying "you".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PersonNotice<'a> {
    Unlocked,
    SignedOut,
    AuthenticatorReset,
    Suspended {
        reason: &'a str,
    },
    Reactivated,
    /// Sent to the old address; the confirm link goes to the new one.
    EmailChangeRequested {
        new_email: &'a str,
    },
    ShopRole {
        shop: &'a str,
        person: &'a str,
        role: &'a str,
    },
    ShopPermissions {
        shop: &'a str,
        person: &'a str,
    },
    ShopRemoved {
        shop: &'a str,
        person: &'a str,
    },
    ShopOwner {
        shop: &'a str,
        person: &'a str,
    },
}

impl PersonNotice<'_> {
    fn purpose(self) -> &'static str {
        match self {
            PersonNotice::Unlocked => "person_unlocked",
            PersonNotice::SignedOut => "person_signed_out",
            PersonNotice::AuthenticatorReset => "person_two_factor_reset",
            PersonNotice::Suspended { .. } => "person_suspended",
            PersonNotice::Reactivated => "person_reactivated",
            PersonNotice::EmailChangeRequested { .. } => "person_email_change",
            PersonNotice::ShopRole { .. } => "member_role",
            PersonNotice::ShopPermissions { .. } => "member_permissions",
            PersonNotice::ShopRemoved { .. } => "member_removed",
            PersonNotice::ShopOwner { .. } => "member_owner",
        }
    }
}

/// The word a shop uses for a stored role.
pub fn role_label(role: &str) -> &'static str {
    match role {
        "admin" | "owner" => "Owner",
        "manager" => "Manager",
        "accountant" => "Accountant",
        "waiter" => "Waiter",
        "kitchen" => "Kitchen",
        "housekeeping" => "Housekeeping",
        _ => "Cashier",
    }
}

/// Tell a person (or a shop's owners) what the Console changed, in the
/// change's transaction.
pub async fn queue_person_notice_tx(
    tx: &mut Transaction<'_, Postgres>,
    mail: &MailCtx,
    recipient: &str,
    notice: PersonNotice<'_>,
) -> Result<(), AppError> {
    let base = mail.app_url.trim_end_matches('/');
    let sign_in = Some(("Sign in", format!("{base}/sign-in")));
    let not_you = "If you did not ask for this, reply to this email.".to_string();
    let (subject_line, paragraphs, link): (String, Vec<String>, Option<(&str, String)>) =
        match notice {
            PersonNotice::Unlocked => (
                "Your Khanect Kawave sign-in is unlocked".to_string(),
                vec!["Khanect support cleared the wrong tries on your account. You can sign in again.".to_string()],
                sign_in,
            ),
            PersonNotice::SignedOut => (
                "You were signed out of Khanect Kawave".to_string(),
                vec![
                    "Khanect support signed you out on every device. Sign in again to keep working.".to_string(),
                    not_you,
                ],
                sign_in,
            ),
            PersonNotice::AuthenticatorReset => (
                "Your Khanect Kawave sign-in code is off".to_string(),
                vec![
                    "Khanect support turned off the authenticator code on your account and signed you out. Sign in with your password, then set a new code up in Settings.".to_string(),
                    not_you,
                ],
                sign_in,
            ),
            PersonNotice::Suspended { reason } => (
                "Your Khanect Kawave account is paused".to_string(),
                vec![
                    "Khanect paused your account, so you cannot sign in for now. Your shops and records are kept.".to_string(),
                    format!("The reason: {}", reason.trim()),
                    "Reply to this email to talk to Khanect.".to_string(),
                ],
                None,
            ),
            PersonNotice::Reactivated => (
                "Your Khanect Kawave account is open again".to_string(),
                vec!["Khanect reopened your account. You can sign in again.".to_string()],
                sign_in,
            ),
            PersonNotice::EmailChangeRequested { new_email } => (
                "Your Khanect Kawave email is changing".to_string(),
                vec![
                    format!(
                        "Khanect support was asked to move your account to {}. It changes only when the link sent there is opened. Until then you sign in with this email.",
                        crate::auth::lifecycle::mask_email(new_email)
                    ),
                    not_you,
                ],
                None,
            ),
            PersonNotice::ShopRole { shop, person, role } => (
                format!("A role changed in {}", plain(shop)),
                vec![format!(
                    "Khanect support changed {}'s role in {} to {}.",
                    plain(person),
                    plain(shop),
                    role_label(role)
                )],
                None,
            ),
            PersonNotice::ShopPermissions { shop, person } => (
                format!("Permissions changed in {}", plain(shop)),
                vec![format!(
                    "Khanect support changed what {} can do in {}.",
                    plain(person),
                    plain(shop)
                )],
                None,
            ),
            PersonNotice::ShopRemoved { shop, person } => (
                format!("Someone left {}", plain(shop)),
                vec![format!(
                    "Khanect support removed {} from {}. Their past records stay.",
                    plain(person),
                    plain(shop)
                )],
                None,
            ),
            PersonNotice::ShopOwner { shop, person } => (
                format!("A new owner in {}", plain(shop)),
                vec![format!(
                    "Khanect support made {} an owner of {}.",
                    plain(person),
                    plain(shop)
                )],
                None,
            ),
        };
    queue_tx(
        tx,
        mail,
        recipient,
        subject_line,
        &paragraphs,
        link.as_ref().map(|(label, url)| (*label, url.as_str())),
        format!("{}-{}", notice.purpose(), crate::ids::new_id()),
        notice.purpose(),
        24 * 7,
    )
    .await
}

/// The one "finish your setup" email to a shop that stalled in setup.
pub async fn queue_setup_nudge_tx(
    tx: &mut Transaction<'_, Postgres>,
    mail: &MailCtx,
    business_id: &str,
    recipient: &str,
    shop_name: &str,
) -> Result<(), AppError> {
    let shop = plain(shop_name);
    let sign_in = format!("{}/sign-in", mail.app_url.trim_end_matches('/'));
    queue_tx(
        tx,
        mail,
        recipient,
        format!("Finish setting up {shop}"),
        &[
            format!("{shop} is not set up yet. Sign in to finish the setup, then Khanect can approve it."),
            "If you no longer need it, ignore this email.".to_string(),
        ],
        Some(("Sign in", &sign_in)),
        format!("setup-nudge-{business_id}"),
        "setup_nudge",
        24 * 7,
    )
    .await
}

/// Days a shop may sit unfinished in setup before its one nudge.
pub const SETUP_NUDGE_DAYS: i32 = 7;

/// Worker pass: one "finish your setup" email to each shop that has gone
/// `SETUP_NUDGE_DAYS` without finishing setup and was not nudged yet. A
/// paused shop is skipped. Returns how many were queued.
pub async fn send_setup_nudges(control: &PgPool, mail: &MailCtx) -> Result<usize, AppError> {
    let mut tx = control.begin().await?;
    let due: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT b.business_id, b.display_name, i.email_normalized
         FROM kawave_control.businesses b
         JOIN LATERAL (
             SELECT m.identity_id FROM kawave_control.memberships m
             WHERE m.business_id = b.business_id AND m.canonical_role = 'admin'
               AND m.status = 'active'
             ORDER BY m.created_at, m.identity_id LIMIT 1
         ) owner ON TRUE
         JOIN kawave_control.identities i ON i.identity_id = owner.identity_id AND i.is_active
         WHERE b.status = 'ready' AND b.access_status = 'pending'
           AND b.access_requested_at IS NULL AND b.setup_nudged_at IS NULL
           AND b.suspended_at IS NULL
           AND b.created_at <= now() - make_interval(days => $1)
         ORDER BY b.created_at, b.business_id
         LIMIT $2
         FOR UPDATE OF b SKIP LOCKED",
    )
    .bind(SETUP_NUDGE_DAYS)
    .bind(SETUP_BATCH)
    .fetch_all(&mut *tx)
    .await?;
    for (business_id, shop_name, email) in &due {
        queue_setup_nudge_tx(&mut tx, mail, business_id, email, shop_name).await?;
        sqlx::query(
            "UPDATE kawave_control.businesses SET setup_nudged_at = clock_timestamp()
             WHERE business_id = $1",
        )
        .bind(business_id)
        .execute(&mut *tx)
        .await?;
        Entry::new(Actor::System, "shop.setup_nudge")
            .target("business", business_id)
            .business(business_id)
            .write_tx(&mut tx)
            .await?;
    }
    tx.commit().await?;
    Ok(due.len())
}

/// The local hour a morning summary goes out at, in each operator's zone.
pub const SUMMARY_HOUR: i32 = 7;
/// Hours a shop may wait for approval before the "still waiting" email.
pub const LONG_WAIT_HOURS: i32 = 24;
/// Notice rows kept this long, then removed.
const NOTICE_KEEP_DAYS: i32 = 90;

/// Worker pass: the Console emails each operator chose (Profile, Emails
/// to you). A shop that starts waiting, a shop still waiting after
/// `LONG_WAIT_HOURS`, emails that failed today, and a morning summary.
/// `console_notices` claims each one first, so no pass sends a notice
/// twice. The shop approver address already gets its own email for each
/// new request, so an operator with that address is not sent the new-shop
/// notice again. Returns how many were queued.
pub async fn send_console_notices(
    control: &PgPool,
    mail: &MailCtx,
    approver: Option<&str>,
) -> Result<usize, AppError> {
    let mut tx = control.begin().await?;
    let base = mail.app_url.trim_end_matches('/').to_string();
    let claimed: Vec<(String, String, String, String)> = sqlx::query_as(
        "WITH ops AS (
             SELECT operator_id, email_normalized, time_zone, notify_new_shop, notify_long_wait,
                    notify_failed_email, notify_daily_summary,
                    (clock_timestamp() AT TIME ZONE time_zone) AS local_now
             FROM kawave_control.console_operators WHERE status = 'active'
         ), waiting AS (
             SELECT business_id, access_requested_at FROM kawave_control.businesses
             WHERE access_status = 'pending' AND access_requested_at IS NOT NULL
               AND suspended_at IS NULL
         ), due AS (
             SELECT o.operator_id, 'new_shop' AS kind,
                    w.business_id || ':' || floor(extract(epoch FROM w.access_requested_at))::bigint
                        AS subject
             FROM ops o CROSS JOIN waiting w
             WHERE o.notify_new_shop
               AND w.access_requested_at > clock_timestamp() - interval '24 hours'
               AND ($2::text IS NULL OR o.email_normalized <> lower($2))
             UNION ALL
             SELECT o.operator_id, 'long_wait',
                    w.business_id || ':' || floor(extract(epoch FROM w.access_requested_at))::bigint
             FROM ops o CROSS JOIN waiting w
             WHERE o.notify_long_wait
               AND w.access_requested_at <= clock_timestamp() - make_interval(hours => $3)
             UNION ALL
             SELECT o.operator_id, 'failed_email', (o.local_now)::date::text
             FROM ops o
             WHERE o.notify_failed_email AND EXISTS (
                 SELECT 1 FROM kawave_control.email_outbox e
                 WHERE e.status IN ('dead', 'expired') AND e.purpose <> 'console_notice'
                   AND e.created_at > clock_timestamp() - interval '24 hours')
             UNION ALL
             SELECT o.operator_id, 'daily_summary', (o.local_now)::date::text
             FROM ops o
             WHERE o.notify_daily_summary AND extract(hour FROM o.local_now) >= $4
         ), picked AS (
             SELECT * FROM due ORDER BY kind, operator_id, subject LIMIT $1
         ), claimed AS (
             INSERT INTO kawave_control.console_notices (operator_id, kind, subject)
             SELECT operator_id, kind, subject FROM picked
             ON CONFLICT DO NOTHING
             RETURNING operator_id, kind, subject
         )
         SELECT c.operator_id, o.email_normalized, c.kind, c.subject
         FROM claimed c JOIN ops o ON o.operator_id = c.operator_id",
    )
    .bind(SETUP_BATCH)
    .bind(approver)
    .bind(LONG_WAIT_HOURS)
    .bind(SUMMARY_HOUR)
    .fetch_all(&mut *tx)
    .await?;
    for (operator_id, email, kind, notice_subject) in &claimed {
        let (subject_line, paragraphs, link) =
            console_notice_text(&mut tx, &base, kind, notice_subject).await?;
        queue_tx(
            &mut tx,
            mail,
            email,
            subject_line,
            &paragraphs,
            Some(("Open the Console", link.as_str())),
            format!("console-notice-{kind}-{operator_id}-{notice_subject}"),
            "console_notice",
            24,
        )
        .await?;
    }
    sqlx::query(
        "DELETE FROM kawave_control.console_notices
         WHERE sent_at < clock_timestamp() - make_interval(days => $1)",
    )
    .bind(NOTICE_KEEP_DAYS)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(claimed.len())
}

/// The words and link of one Console notice. Counts only: no customer or
/// sales details ever go in a Console email.
async fn console_notice_text(
    tx: &mut Transaction<'_, Postgres>,
    base: &str,
    kind: &str,
    notice_subject: &str,
) -> Result<(String, Vec<String>, String), AppError> {
    match kind {
        "new_shop" | "long_wait" => {
            let business_id = notice_subject.split(':').next().unwrap_or_default();
            let shop: String = sqlx::query_scalar(
                "SELECT display_name FROM kawave_control.businesses WHERE business_id = $1",
            )
            .bind(business_id)
            .fetch_optional(&mut **tx)
            .await?
            .unwrap_or_default();
            let shop = plain(&shop);
            let link = format!("{base}/console/{business_id}");
            Ok(if kind == "new_shop" {
                (
                    format!("{shop} is waiting for approval"),
                    vec![format!("{shop} finished setup and asked to start.")],
                    link,
                )
            } else {
                (
                    format!("{shop} is still waiting"),
                    vec![format!(
                        "{shop} has waited more than {LONG_WAIT_HOURS} hours for approval."
                    )],
                    link,
                )
            })
        }
        "failed_email" => {
            let failed: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM kawave_control.email_outbox
                 WHERE status IN ('dead', 'expired') AND purpose <> 'console_notice'
                   AND created_at > clock_timestamp() - interval '24 hours'",
            )
            .fetch_one(&mut **tx)
            .await?;
            Ok((
                "Some emails could not be sent".to_string(),
                vec![format!(
                    "{failed} email(s) could not be sent in the last 24 hours."
                )],
                format!("{base}/console/email"),
            ))
        }
        _ => {
            let (waiting, failed, signups): (i64, i64, i64) = sqlx::query_as(
                "SELECT
                   (SELECT count(*) FROM kawave_control.businesses
                     WHERE access_status = 'pending' AND access_requested_at IS NOT NULL),
                   (SELECT count(*) FROM kawave_control.businesses WHERE status = 'failed'),
                   (SELECT count(*) FROM kawave_control.businesses
                     WHERE NOT internal AND created_at > clock_timestamp() - interval '24 hours')",
            )
            .fetch_one(&mut **tx)
            .await?;
            Ok((
                "Your Khanect morning summary".to_string(),
                vec![
                    format!("New shops in the last 24 hours: {signups}"),
                    format!("Waiting for approval: {waiting}"),
                    format!("Stopped during creation: {failed}"),
                ],
                format!("{base}/console/overview"),
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subjects_are_cut_and_names_lose_control_characters() {
        assert_eq!(subject("x".repeat(200)).chars().count(), 150);
        assert_eq!(plain("  Al\nNoor\u{7} "), "AlNoor");
    }
}

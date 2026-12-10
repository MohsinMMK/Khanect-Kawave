//! Canonical managed membership commands. Every authority mutation acquires
//! sorted credential locks then the business row; projection, revocation,
//! command receipt and audit commit in one lease-pinned schema transaction.
use crate::auth::credentials::{acquire_credential_lock_tx, normalize_email};
use crate::auth::extract::AuthUser;
use crate::auth::job::Job;
use crate::auth::session::hash_token;
use crate::error::AppError;
use crate::ids::new_id;
use crate::tenancy::{CanonicalRole, ManagedSessionMeta, TenantSelection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Transaction};

#[derive(Clone)]
pub struct ManagedActor {
    pub meta: ManagedSessionMeta,
    pub schema: String,
    pub pool: PgPool,
    /// Control-plane pool: step-up wrong tries count in
    /// `kawave_control.login_throttle`, one counter per person across every
    /// shop, like password change and Google link (BE-22).
    pub control: PgPool,
    _context: crate::tenancy::TenantContext,
}
impl ManagedActor {
    pub fn from_user(user: &AuthUser) -> Result<Self, AppError> {
        match &user.tenant {
            TenantSelection::Managed(context) => Ok(Self {
                meta: context
                    .session
                    .clone()
                    .ok_or_else(AppError::unauthenticated)?,
                schema: context.schema.clone(),
                pool: context.pool.clone(),
                control: context
                    .control
                    .clone()
                    .ok_or_else(AppError::unauthenticated)?,
                _context: (**context).clone(),
            }),
            TenantSelection::Legacy => Err(AppError::forbidden()),
        }
    }
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct MemberRecord {
    pub identity_id: String,
    pub email: String,
    pub display_name: String,
    pub role: String,
    /// The person's work under that role (`Job`); "owner" for an admin.
    pub job: String,
    pub status: String,
    pub membership_version: i32,
}
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct InvitationRecord {
    pub invitation_id: String,
    pub email: String,
    pub role: String,
    pub job: String,
    pub status: String,
    pub version: i32,
    pub expires_at: chrono::DateTime<chrono::Utc>,
}
/// Team list row: the safe member record plus the person's permission list
/// (owner decision 12 Oct 2026). Member mutation responses stay unchanged.
#[derive(Debug, Serialize)]
pub struct TeamMemberView {
    #[serde(flatten)]
    pub member: MemberRecord,
    #[serde(flatten)]
    pub permissions: crate::domain::staff_permissions::PersonPermissions,
}
#[derive(Serialize)]
pub struct TeamView {
    pub members: Vec<TeamMemberView>,
    pub invitations: Vec<InvitationRecord>,
    /// People with or invited to a seat against the plan's people limit.
    pub people_limit: crate::domain::plan_limits::LimitUse,
}

#[derive(Deserialize)]
pub struct MemberPatch {
    pub role: Option<String>,
    #[serde(default)]
    pub job: Option<String>,
    pub status: Option<String>,
    pub expected_membership_version: i32,
    pub idempotency_key: String,
    #[serde(default)]
    pub current_password: String,
    /// Single-use Google confirmation (a verified `confirm` flow id), the
    /// step-up for people without a password.
    #[serde(default)]
    pub google_confirmation: Option<String>,
}
#[derive(Deserialize)]
pub struct LeaveRequest {
    pub expected_membership_version: i32,
    pub idempotency_key: String,
    #[serde(default)]
    pub current_password: String,
    /// Single-use Google confirmation (a verified `confirm` flow id), the
    /// step-up for people without a password.
    #[serde(default)]
    pub google_confirmation: Option<String>,
}
#[derive(Deserialize)]
pub struct InviteRequest {
    pub email: String,
    pub role: String,
    /// The job under that role; the role's own when left out.
    #[serde(default)]
    pub job: Option<String>,
    pub idempotency_key: String,
    #[serde(default)]
    pub current_password: String,
    /// Single-use Google confirmation (a verified `confirm` flow id), the
    /// step-up for people without a password.
    #[serde(default)]
    pub google_confirmation: Option<String>,
}
#[derive(Deserialize)]
pub struct InviteMutation {
    pub expected_version: i32,
    pub idempotency_key: String,
    #[serde(default)]
    pub current_password: String,
    /// Single-use Google confirmation (a verified `confirm` flow id), the
    /// step-up for people without a password.
    #[serde(default)]
    pub google_confirmation: Option<String>,
}
#[derive(Deserialize)]
pub struct InviteAcceptance {
    pub token: String,
    pub current_password: Option<String>,
    pub new_password: Option<String>,
    pub display_name: Option<String>,
}

/// Step-up proof checked again at the command's linearization point.
pub(crate) enum StepUpProof {
    /// The live hash must still equal the verified one.
    Password { hash: String },
    /// A verified Google `confirm` flow, consumed inside the command
    /// transaction (single use, this session only, short window).
    Google { confirmation: String },
}
pub(crate) struct StepUp {
    version: i32,
    proof: StepUpProof,
}
/// Prepare a step-up from either the current password or a Google
/// confirmation. Password work happens here, before any lock; the Google
/// confirmation is only shape-checked here and consumed in `lock_actor`.
/// `control` is the control-plane pool (`ManagedActor::control`), so wrong
/// passwords count once per person, not once per shop.
pub(crate) async fn step_up(
    control: &PgPool,
    identity: &str,
    password: &str,
    google_confirmation: Option<&str>,
) -> Result<StepUp, AppError> {
    if let Some(confirmation) = google_confirmation.filter(|value| !value.is_empty()) {
        if !password.is_empty() || !crate::auth::google::is_flow_id(confirmation) {
            return Err(AppError::unauthenticated());
        }
        let row: Option<(i32, bool)> = sqlx::query_as(
            "SELECT credential_version,is_active FROM kawave_control.identities WHERE identity_id=$1",
        )
        .bind(identity)
        .fetch_optional(control)
        .await?;
        let Some((version, true)) = row else {
            return Err(AppError::unauthenticated());
        };
        return Ok(StepUp {
            version,
            proof: StepUpProof::Google {
                confirmation: confirmation.to_string(),
            },
        });
    }
    if password.is_empty() || password.len() > 2048 {
        return Err(AppError::unauthenticated());
    }
    let row: Option<(String,i32,bool)> = sqlx::query_as("SELECT password_hash,credential_version,is_active FROM kawave_control.identities WHERE identity_id=$1")
        .bind(identity).fetch_optional(control).await?;
    let Some((hash, version, true)) = row else {
        return Err(AppError::unauthenticated());
    };
    if !crate::auth::credentials::has_usable_password_hash(&hash)
        || !crate::auth::credentials::verify_reentry_bounded(
            control,
            &format!("identity:{identity}"),
            password.into(),
            hash.clone(),
        )
        .await?
    {
        return Err(AppError::unauthenticated());
    }
    Ok(StepUp {
        version,
        proof: StepUpProof::Password { hash },
    })
}

async fn lock_ids(tx: &mut Transaction<'_, Postgres>, identities: &[&str]) -> Result<(), AppError> {
    let mut sorted = identities.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    for id in sorted {
        acquire_credential_lock_tx(tx, id).await?;
    }
    Ok(())
}
pub(crate) async fn lock_actor(
    tx: &mut Transaction<'_, Postgres>,
    actor: &ManagedActor,
    participants: &[&str],
    admin: bool,
    proof: Option<&StepUp>,
) -> Result<(), AppError> {
    let mut ids = participants.to_vec();
    ids.push(&actor.meta.identity_id);
    lock_ids(tx, &ids).await?;
    let status: Option<(String, String)> = sqlx::query_as(
        "SELECT status,schema_name FROM kawave_control.businesses WHERE business_id=$1 FOR UPDATE",
    )
    .bind(&actor.meta.business_id)
    .fetch_optional(&mut **tx)
    .await?;
    if status
        .as_ref()
        .is_none_or(|(status, schema)| status != "ready" || schema != &actor.schema)
    {
        return Err(AppError::unauthenticated());
    }
    let schema: String = sqlx::query_scalar("SELECT current_schema()")
        .fetch_one(&mut **tx)
        .await?;
    if schema != actor.schema {
        return Err(AppError::unauthenticated());
    }
    let live: Option<(String,i32,i32,String)> = sqlx::query_as(concat!(
        "SELECT m.canonical_role,m.membership_version,i.credential_version,i.password_hash
         FROM kawave_control.sessions s JOIN kawave_control.identities i ON i.identity_id=s.identity_id
         JOIN kawave_control.memberships m ON m.business_id=s.business_id AND m.identity_id=s.identity_id
         JOIN users u ON u.id=m.actor_user_id
         WHERE s.session_id=$1 AND s.identity_id=$2 AND s.business_id=$3 AND s.actor_user_id=$2
           AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
           AND s.credential_version=i.credential_version AND s.membership_version=m.membership_version
           AND i.is_active AND ", crate::credential_ready_sql!("i."), " AND m.status='active'
           AND m.actor_user_id=$2 AND u.is_active
           AND u.role=CASE m.canonical_role WHEN 'admin' THEN 'owner' ELSE m.canonical_role END"))
        .bind(&actor.meta.session_id).bind(&actor.meta.identity_id).bind(&actor.meta.business_id).fetch_optional(&mut **tx).await?;
    let Some((role, member_version, credential_version, hash)) = live else {
        return Err(AppError::unauthenticated());
    };
    if member_version != actor.meta.membership_version
        || credential_version != actor.meta.credential_version
    {
        return Err(AppError::unauthenticated());
    }
    if admin && role != "admin" {
        return Err(AppError::forbidden());
    }
    let Some(proof) = proof else {
        return Ok(());
    };
    check_step_up_tx(
        tx,
        proof,
        &actor.meta.identity_id,
        &actor.meta.session_id,
        credential_version,
        &hash,
    )
    .await
}

/// Check a prepared step-up against the live credential, inside the
/// command transaction and under the identity's credential lock: the proof
/// version must still be current, a password proof must still match the live
/// hash, and a Google confirmation is consumed (single use, this session).
pub(crate) async fn check_step_up_tx(
    tx: &mut Transaction<'_, Postgres>,
    proof: &StepUp,
    identity_id: &str,
    session_id: &str,
    credential_version: i32,
    live_password_hash: &str,
) -> Result<(), AppError> {
    if proof.version != credential_version {
        return Err(AppError::unauthenticated());
    }
    match &proof.proof {
        StepUpProof::Password { hash: proven } => {
            if proven != live_password_hash {
                return Err(AppError::unauthenticated());
            }
        }
        StepUpProof::Google { confirmation } => {
            crate::auth::google::consume_confirmation_tx(tx, confirmation, identity_id, session_id)
                .await?;
        }
    }
    Ok(())
}

fn request_hash(value: &serde_json::Value) -> Result<String, AppError> {
    Ok(hex::encode(Sha256::digest(
        serde_json::to_vec(value).map_err(|_| AppError::internal())?,
    )))
}
pub(crate) fn scoped_request_hash(
    actor: &ManagedActor,
    operation: &str,
    command: serde_json::Value,
) -> Result<String, AppError> {
    request_hash(&serde_json::json!({
        "business_id": actor.meta.business_id,
        "identity_id": actor.meta.identity_id,
        "operation": operation,
        "command": command,
    }))
}
pub(crate) async fn replay(
    tx: &mut Transaction<'_, Postgres>,
    actor: &ManagedActor,
    operation: &str,
    key: &str,
    hash: &str,
) -> Result<Option<serde_json::Value>, AppError> {
    if key.trim().is_empty() || key.trim().len() > 80 {
        return Err(AppError::validation(
            "Something went wrong with this request. Reload the page and try again.",
        ));
    }
    let row:Option<(String,serde_json::Value)>=sqlx::query_as("SELECT request_hash,response FROM kawave_control.membership_commands WHERE business_id=$1 AND identity_id=$2 AND operation=$3 AND request_key=$4")
        .bind(&actor.meta.business_id).bind(&actor.meta.identity_id).bind(operation).bind(key.trim()).fetch_optional(&mut **tx).await?;
    match row {
        Some((stored, _)) if stored != hash => Err(AppError::idempotency_mismatch()),
        Some((_, body)) => Ok(Some(body)),
        None => Ok(None),
    }
}
pub(crate) async fn receipt(
    tx: &mut Transaction<'_, Postgres>,
    actor: &ManagedActor,
    operation: &str,
    key: &str,
    hash: &str,
    response: &serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query("INSERT INTO kawave_control.membership_commands(business_id,identity_id,operation,request_key,request_hash,response) VALUES($1,$2,$3,$4,$5,$6)")
        .bind(&actor.meta.business_id).bind(&actor.meta.identity_id).bind(operation).bind(key.trim()).bind(hash).bind(response).execute(&mut **tx).await?;
    Ok(())
}
async fn audit(
    tx: &mut Transaction<'_, Postgres>,
    actor: Option<&str>,
    action: &str,
    entity: &str,
    id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query("INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,payload) VALUES($1,$2,$3,$4,$5,$6)")
        .bind(new_id()).bind(actor).bind(action).bind(entity).bind(id).bind(payload).execute(&mut **tx).await?;
    Ok(())
}
/// A requested job, which must belong to the membership role.
fn requested_job(canonical_role: &str, job: Option<&str>) -> Result<Option<Job>, AppError> {
    let role =
        crate::auth::extract::Role::parse(CanonicalRole::parse(canonical_role)?.domain_alias())?;
    Job::requested(role, job)
}
async fn member(
    tx: &mut Transaction<'_, Postgres>,
    business: &str,
    identity: &str,
) -> Result<MemberRecord, AppError> {
    sqlx::query_as(concat!("SELECT m.identity_id,i.email_normalized AS email,i.display_name,m.canonical_role AS role,", crate::job_sql!("u.job", "m.canonical_role"), ",m.status,m.membership_version FROM kawave_control.memberships m JOIN kawave_control.identities i ON i.identity_id=m.identity_id LEFT JOIN users u ON u.id=m.identity_id WHERE m.business_id=$1 AND m.identity_id=$2"))
        .bind(business).bind(identity).fetch_optional(&mut **tx).await?.ok_or_else(||AppError::not_found("Staff member not found."))
}
async fn invitation(
    tx: &mut Transaction<'_, Postgres>,
    business: &str,
    id: &str,
) -> Result<InvitationRecord, AppError> {
    sqlx::query_as(concat!("SELECT invitation_id,email_normalized AS email,canonical_role AS role,", crate::job_sql!("job", "canonical_role"), ",status,version,expires_at FROM kawave_control.invitations WHERE business_id=$1 AND invitation_id=$2 FOR UPDATE"))
        .bind(business).bind(id).fetch_optional(&mut **tx).await?.ok_or_else(||AppError::not_found("Invitation not found."))
}

pub async fn list_team(actor: &ManagedActor) -> Result<TeamView, AppError> {
    let mut tx = actor.pool.begin().await?;
    lock_actor(&mut tx, actor, &[], true, None).await?;
    let records:Vec<MemberRecord>=sqlx::query_as(concat!("SELECT m.identity_id,i.email_normalized AS email,i.display_name,m.canonical_role AS role,", crate::job_sql!("u.job", "m.canonical_role"), ",m.status,m.membership_version FROM kawave_control.memberships m JOIN kawave_control.identities i ON i.identity_id=m.identity_id LEFT JOIN users u ON u.id=m.identity_id WHERE m.business_id=$1 ORDER BY i.email_normalized"))
        .bind(&actor.meta.business_id).fetch_all(&mut *tx).await?;
    let ids: Vec<String> = records.iter().map(|m| m.identity_id.clone()).collect();
    let mut people = crate::domain::staff_permissions::load_people(&mut *tx, &ids).await?;
    let members = records
        .into_iter()
        .map(|member| {
            let permissions = match people.remove(&member.identity_id) {
                Some(found) => found,
                // Not yet projected: the membership role's defaults.
                None => {
                    let role = crate::auth::extract::Role::parse(
                        CanonicalRole::parse(&member.role)?.domain_alias(),
                    )?;
                    let job = Job::of_role(role);
                    crate::domain::staff_permissions::PersonPermissions {
                        job,
                        permissions: crate::auth::capabilities::permission_views(job, &[]),
                        permissions_version: 1,
                    }
                }
            };
            Ok(TeamMemberView {
                member,
                permissions,
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    let invitations=sqlx::query_as(concat!("SELECT invitation_id,email_normalized AS email,canonical_role AS role,", crate::job_sql!("job", "canonical_role"), ",status,version,expires_at FROM kawave_control.invitations WHERE business_id=$1 ORDER BY created_at DESC LIMIT 200"))
        .bind(&actor.meta.business_id).fetch_all(&mut *tx).await?;
    let people_limit =
        crate::domain::plan_limits::people_use(&mut tx, &actor.meta.business_id).await?;
    tx.commit().await?;
    Ok(TeamView {
        members,
        invitations,
        people_limit,
    })
}

/// The membership change itself, shared by Settings › Team and the
/// Console: the version compare-and-set, the last-active-owner rule, the
/// shop's actor projection and the person's sessions in this shop ended.
/// The caller holds the credential locks and the business row. Returns the
/// prior record and the role and status now set.
async fn change_member_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    target: &str,
    role: Option<&str>,
    job: Option<&str>,
    status: Option<&str>,
    expected_version: i32,
    owner_handover: bool,
) -> Result<(MemberRecord, String, String), AppError> {
    let old = member(tx, business_id, target).await?;
    if old.membership_version != expected_version {
        return Err(AppError::version_conflict(old.membership_version));
    }
    let role = role.unwrap_or(&old.role).to_string();
    let status = status.unwrap_or(&old.status).to_string();
    let job = requested_job(&role, job)?;
    // A handover keeps the owner count: the old owner steps down in the
    // same transaction.
    let handover = owner_handover && role == "admin";
    crate::domain::plan_limits::ensure_seat_tx(
        tx,
        business_id,
        crate::domain::plan_limits::SeatChange {
            identity_id: target,
            role: &role,
            takes_seat: status == "active" && old.status != "active",
            role_changes: status == "active" && role != old.role && !handover,
        },
    )
    .await?;
    if old.role == "admin" && old.status == "active" && (role != "admin" || status != "active") {
        let remaining: i64 = sqlx::query_scalar(concat!("SELECT count(*) FROM kawave_control.memberships m JOIN kawave_control.identities i ON i.identity_id=m.identity_id JOIN users u ON u.id=m.actor_user_id WHERE m.business_id=$1 AND m.identity_id<>$2 AND m.actor_user_id=m.identity_id AND m.canonical_role='admin' AND m.status='active' AND i.is_active AND ", crate::credential_ready_sql!("i."), " AND u.is_active AND u.role='owner'"))
            .bind(business_id).bind(target).fetch_one(&mut **tx).await?;
        if remaining == 0 {
            return Err(AppError::last_active_admin());
        }
    }
    let changed=sqlx::query("UPDATE kawave_control.memberships SET canonical_role=$3,status=$4,membership_version=membership_version+1,updated_at=clock_timestamp() WHERE business_id=$1 AND identity_id=$2 AND membership_version=$5")
        .bind(business_id).bind(target).bind(&role).bind(&status).bind(old.membership_version).execute(&mut **tx).await?.rows_affected();
    if changed != 1 {
        return Err(AppError::version_conflict(old.membership_version));
    }
    crate::tenancy::project_actor_tx(tx, target, CanonicalRole::parse(&role)?).await?;
    if let Some(job) = job {
        crate::domain::staff_permissions::set_job_tx(tx, target, job).await?;
    }
    sqlx::query("UPDATE users SET is_active=$2,updated_at=clock_timestamp() WHERE id=$1")
        .bind(target)
        .bind(status == "active")
        .execute(&mut **tx)
        .await?;
    crate::tenancy::revoke_managed_sessions_for_member_tx(tx, business_id, target).await?;
    Ok((old, role, status))
}

pub async fn patch_member(
    actor: &ManagedActor,
    target: &str,
    request: MemberPatch,
    leave: bool,
) -> Result<serde_json::Value, AppError> {
    uuid::Uuid::parse_str(target).map_err(|_| AppError::not_found("Staff member not found."))?;
    if request.role.is_none() && request.job.is_none() && request.status.is_none() {
        return Err(AppError::validation("Choose a role or a status to change."));
    }
    if let Some(role) = &request.role {
        CanonicalRole::parse(role).map_err(|_| AppError::validation("Choose a valid role."))?;
    }
    if request
        .status
        .as_deref()
        .is_some_and(|s| !matches!(s, "active" | "suspended" | "revoked"))
    {
        return Err(AppError::validation("Choose a valid status."));
    }
    if leave
        && (target != actor.meta.identity_id
            || request.role.is_some()
            || request.job.is_some()
            || request.status.as_deref() != Some("revoked"))
    {
        return Err(AppError::forbidden());
    }
    let proof = step_up(
        &actor.control,
        &actor.meta.identity_id,
        &request.current_password,
        request.google_confirmation.as_deref(),
    )
    .await?;
    let mut tx = actor.pool.begin().await?;
    lock_actor(&mut tx, actor, &[target], !leave, Some(&proof)).await?;
    let operation = if leave {
        "member.leave"
    } else {
        "member.patch"
    };
    let hash = scoped_request_hash(
        actor,
        operation,
        serde_json::json!({"target":target,"role":request.role,"job":request.job,"status":request.status,"version":request.expected_membership_version}),
    )?;
    if let Some(body) = replay(&mut tx, actor, operation, &request.idempotency_key, &hash).await? {
        tx.commit().await?;
        return Ok(body);
    }
    let (old, role, status) = change_member_tx(
        &mut tx,
        &actor.meta.business_id,
        target,
        request.role.as_deref(),
        request.job.as_deref(),
        request.status.as_deref(),
        request.expected_membership_version,
        false,
    )
    .await?;
    // Issuer-version binding also makes every older invitation unusable.
    let record = member(&mut tx, &actor.meta.business_id, target).await?;
    let body = serde_json::to_value(&record).map_err(|_| AppError::internal())?;
    audit(&mut tx,Some(&actor.meta.actor_user_id),operation,"membership",target,serde_json::json!({"business_id":actor.meta.business_id,"prior_version":old.membership_version,"version":old.membership_version+1,"role":role,"prior_job":old.job,"job":record.job,"status":status,"request_key":request.idempotency_key.trim()})).await?;
    receipt(
        &mut tx,
        actor,
        operation,
        &request.idempotency_key,
        &hash,
        &body,
    )
    .await?;
    tx.commit().await?;
    Ok(body)
}

async fn enqueue_invite(
    tx: &mut Transaction<'_, Postgres>,
    mail: &crate::auth::lifecycle::MailCtx,
    record: &InvitationRecord,
    raw: &str,
) -> Result<(), AppError> {
    let link =
        crate::email::build_fragment_link(&mail.app_url, crate::email::CredentialPage::Invite, raw)
            .map_err(|_| AppError::internal())?;
    let message = crate::email::EnqueueMessage {
        id: new_id(),
        recipient: record.email.clone(),
        subject: "Khanect Kawave business invitation".into(),
        html_body: format!(
            "<p>You have been invited to a business.</p><p><a href=\"{}\">Review invitation</a></p>",
            crate::email::escape_html(&link)
        ),
        text_body: format!("Review your business invitation:\n{link}\n"),
        dedupe_key: format!("invite-{}-{}", record.invitation_id, record.version),
        purpose: "invite".into(),
        priority: 0,
        expires_at: record.expires_at,
        not_before: chrono::Utc::now(),
        business_id: None,
    };
    crate::email::enqueue_email(tx, &mail.key, &message)
        .await
        .map_err(|_| AppError::internal())?;
    Ok(())
}

pub async fn create_invitation(
    actor: &ManagedActor,
    mail: &crate::auth::lifecycle::MailCtx,
    request: InviteRequest,
) -> Result<serde_json::Value, AppError> {
    let email = normalize_email(&request.email);
    crate::email::validate_email_address(&email)
        .map_err(|_| AppError::validation("Enter a valid email address."))?;
    CanonicalRole::parse(&request.role)
        .map_err(|_| AppError::validation("Choose a valid role."))?;
    let job = requested_job(&request.role, request.job.as_deref())?;
    let proof = step_up(
        &actor.control,
        &actor.meta.identity_id,
        &request.current_password,
        request.google_confirmation.as_deref(),
    )
    .await?;
    let mut tx = actor.pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("lifecycle-email:{email}"))
        .execute(&mut *tx)
        .await?;
    let recipient: Option<String> = sqlx::query_scalar(
        "SELECT identity_id FROM kawave_control.identities WHERE email_normalized=$1",
    )
    .bind(&email)
    .fetch_optional(&mut *tx)
    .await?;
    let recipient = recipient.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    lock_actor(&mut tx, actor, &[&recipient], true, Some(&proof)).await?;
    let hash = scoped_request_hash(
        actor,
        "invite.create",
        serde_json::json!({"email":email,"role":request.role,"job":request.job}),
    )?;
    if let Some(body) = replay(
        &mut tx,
        actor,
        "invite.create",
        &request.idempotency_key,
        &hash,
    )
    .await?
    {
        tx.commit().await?;
        return Ok(body);
    }
    sqlx::query("INSERT INTO kawave_control.identities(identity_id,email_normalized,password_hash) VALUES($1,$2,'!') ON CONFLICT(email_normalized) DO NOTHING").bind(&recipient).bind(&email).execute(&mut *tx).await?;
    let existing:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM kawave_control.memberships WHERE business_id=$1 AND identity_id=$2 AND status='active')").bind(&actor.meta.business_id).bind(&recipient).fetch_one(&mut *tx).await?;
    if existing {
        return Err(AppError::conflict(
            "This person is already an active staff member.",
        ));
    }
    crate::domain::plan_limits::ensure_seat_tx(
        &mut tx,
        &actor.meta.business_id,
        crate::domain::plan_limits::SeatChange {
            identity_id: &recipient,
            role: &request.role,
            takes_seat: true,
            role_changes: true,
        },
    )
    .await?;
    // A later invitation invalidates every earlier pending invitation for this recipient/business.
    sqlx::query("UPDATE kawave_control.invitations SET status='revoked',version=version+1,updated_at=clock_timestamp() WHERE business_id=$1 AND recipient_identity_id=$2 AND status='pending'").bind(&actor.meta.business_id).bind(&recipient).execute(&mut *tx).await?;
    let id = new_id();
    let raw = crate::email::new_capability_token();
    sqlx::query("INSERT INTO kawave_control.invitations(invitation_id,business_id,recipient_identity_id,email_normalized,canonical_role,issued_by_identity_id,issued_by_membership_version,token_hash,recipient_credential_version,expires_at,job) SELECT $1,$2,$3,$4,$5,$6,$7,$8,credential_version,clock_timestamp()+interval '48 hours',$9 FROM kawave_control.identities WHERE identity_id=$3 AND is_active")
        .bind(&id).bind(&actor.meta.business_id).bind(&recipient).bind(&email).bind(&request.role).bind(&actor.meta.identity_id).bind(actor.meta.membership_version).bind(hash_token(&raw)).bind(job.and_then(Job::to_stored)).execute(&mut *tx).await?;
    let record = invitation(&mut tx, &actor.meta.business_id, &id).await?;
    enqueue_invite(&mut tx, mail, &record, &raw).await?;
    let body = serde_json::to_value(&record).map_err(|_| AppError::internal())?;
    audit(&mut tx,Some(&actor.meta.actor_user_id),"invite.create","invitation",&id,serde_json::json!({"business_id":actor.meta.business_id,"role":record.role,"job":record.job,"version":record.version,"request_key":request.idempotency_key.trim()})).await?;
    receipt(
        &mut tx,
        actor,
        "invite.create",
        &request.idempotency_key,
        &hash,
        &body,
    )
    .await?;
    tx.commit().await?;
    Ok(body)
}

/// Resend (`mail` set) or cancel a pending invitation, shared by Settings ›
/// Team and the Console. The caller holds the address lock, the credential
/// locks and the business row. `issuer` (identity, membership version) is
/// the owner the invitation is issued from again, which acceptance checks.
async fn reissue_invitation_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    id: &str,
    recipient: &str,
    expected_version: i32,
    mail: Option<&crate::auth::lifecycle::MailCtx>,
    issuer: (&str, i32),
) -> Result<InvitationRecord, AppError> {
    let resend = mail.is_some();
    let old = invitation(tx, business_id, id).await?;
    if old.version != expected_version {
        return Err(AppError::version_conflict(old.version));
    }
    if old.status != "pending" {
        return Err(AppError::conflict(
            "This invitation has already been accepted or cancelled.",
        ));
    }
    // Resending an expired invitation takes its seat again.
    if resend && old.expires_at <= chrono::Utc::now() {
        crate::domain::plan_limits::ensure_seat_tx(
            tx,
            business_id,
            crate::domain::plan_limits::SeatChange {
                identity_id: recipient,
                role: &old.role,
                takes_seat: true,
                role_changes: true,
            },
        )
        .await?;
    }
    let raw = crate::email::new_capability_token();
    sqlx::query("UPDATE kawave_control.invitations SET status=$3,token_hash=$4,version=version+1,issued_by_identity_id=$5,issued_by_membership_version=$6,recipient_credential_version=(SELECT credential_version FROM kawave_control.identities WHERE identity_id=$7),expires_at=CASE WHEN $8 THEN clock_timestamp()+interval '48 hours' ELSE expires_at END,updated_at=clock_timestamp() WHERE business_id=$1 AND invitation_id=$2")
        .bind(business_id).bind(id).bind(if resend {"pending"} else {"revoked"}).bind(hash_token(&raw)).bind(issuer.0).bind(issuer.1).bind(recipient).bind(resend).execute(&mut **tx).await?;
    let record = invitation(tx, business_id, id).await?;
    if let Some(mail) = mail {
        enqueue_invite(tx, mail, &record, &raw).await?;
    }
    Ok(record)
}

pub async fn mutate_invitation(
    actor: &ManagedActor,
    mail: Option<&crate::auth::lifecycle::MailCtx>,
    id: &str,
    request: InviteMutation,
    resend: bool,
) -> Result<serde_json::Value, AppError> {
    let proof = step_up(
        &actor.control,
        &actor.meta.identity_id,
        &request.current_password,
        request.google_confirmation.as_deref(),
    )
    .await?;
    // Recipient comes from a business-scoped probe, never an arbitrary schema.
    let probe:Option<(String,String)>=sqlx::query_as("SELECT recipient_identity_id,email_normalized FROM kawave_control.invitations WHERE business_id=$1 AND invitation_id=$2")
        .bind(&actor.meta.business_id).bind(id).fetch_optional(&actor.pool).await?;
    let (recipient, email) = probe.ok_or_else(|| AppError::not_found("Invitation not found."))?;
    let mut tx = actor.pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("lifecycle-email:{email}"))
        .execute(&mut *tx)
        .await?;
    lock_actor(&mut tx, actor, &[&recipient], true, Some(&proof)).await?;
    let operation = if resend {
        "invite.resend"
    } else {
        "invite.revoke"
    };
    let hash = scoped_request_hash(
        actor,
        operation,
        serde_json::json!({"id":id,"version":request.expected_version}),
    )?;
    if let Some(body) = replay(&mut tx, actor, operation, &request.idempotency_key, &hash).await? {
        tx.commit().await?;
        return Ok(body);
    }
    let record = reissue_invitation_tx(
        &mut tx,
        &actor.meta.business_id,
        id,
        &recipient,
        request.expected_version,
        if resend {
            Some(mail.ok_or_else(AppError::delivery_unavailable)?)
        } else {
            None
        },
        (&actor.meta.identity_id, actor.meta.membership_version),
    )
    .await?;
    let body = serde_json::to_value(&record).map_err(|_| AppError::internal())?;
    audit(
        &mut tx,
        Some(&actor.meta.actor_user_id),
        operation,
        "invitation",
        id,
        serde_json::json!({"business_id":actor.meta.business_id,"version":record.version,"request_key":request.idempotency_key.trim()}),
    )
    .await?;
    receipt(
        &mut tx,
        actor,
        operation,
        &request.idempotency_key,
        &hash,
        &body,
    )
    .await?;
    tx.commit().await?;
    Ok(body)
}

/// Who made a Console change inside a shop (CON-4). The shop's own staff
/// audit records it with no staff actor and `actor_kind` `console`, so the
/// shop's history shows it.
pub struct ConsoleChange<'a> {
    pub operator_id: &'a str,
    pub operator_name: &'a str,
    pub reason: &'a str,
    pub idempotency_key: &'a str,
    /// A Console "make owner" with the old owner stepping down in the same
    /// transaction: the promotion leaves the owner limit alone.
    pub owner_handover: bool,
}

impl ConsoleChange<'_> {
    pub(crate) fn payload(
        &self,
        business_id: &str,
        fields: serde_json::Value,
    ) -> serde_json::Value {
        let mut payload = serde_json::json!({
            "actor_kind": "console",
            "operator_id": self.operator_id,
            "operator_name": self.operator_name,
            "business_id": business_id,
            "reason": self.reason,
            "request_key": self.idempotency_key.trim(),
        });
        if let (Some(payload), serde_json::Value::Object(fields)) =
            (payload.as_object_mut(), fields)
        {
            payload.extend(fields);
        }
        payload
    }

    async fn audit_tx(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        business_id: &str,
        action: &str,
        entity: &str,
        id: &str,
        fields: serde_json::Value,
    ) -> Result<(), AppError> {
        audit(
            tx,
            None,
            action,
            entity,
            id,
            self.payload(business_id, fields),
        )
        .await
    }
}

/// Lock one shop for a Console change on its schema-pinned pool, in the
/// shop commands' order: the participants' credential locks, then the
/// business row, which must be ready with the lease's schema in force.
pub async fn console_lock_shop_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    schema: &str,
    participants: &[&str],
) -> Result<(), AppError> {
    lock_ids(tx, participants).await?;
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT status,schema_name FROM kawave_control.businesses WHERE business_id=$1 FOR UPDATE",
    )
    .bind(business_id)
    .fetch_optional(&mut **tx)
    .await?;
    let current: String = sqlx::query_scalar("SELECT current_schema()")
        .fetch_one(&mut **tx)
        .await?;
    match row {
        Some((status, found)) if status == "ready" && found == schema && current == schema => {
            Ok(())
        }
        Some(_) => Err(AppError::conflict(
            "This shop is not set up yet, so its people cannot be changed.",
        )),
        None => Err(AppError::not_found("Shop not found.")),
    }
}

/// Console role or status change for one person in a shop, through the
/// same rules as Settings › Team. Returns the prior and the new record.
pub async fn console_change_member_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    target: &str,
    role: Option<&str>,
    job: Option<&str>,
    status: Option<&str>,
    expected_version: i32,
    change: &ConsoleChange<'_>,
) -> Result<(MemberRecord, MemberRecord), AppError> {
    if let Some(role) = role {
        CanonicalRole::parse(role).map_err(|_| AppError::validation("Choose a valid role."))?;
    }
    let (old, role, status) = change_member_tx(
        tx,
        business_id,
        target,
        role,
        job,
        status,
        expected_version,
        change.owner_handover,
    )
    .await?;
    let new = member(tx, business_id, target).await?;
    change
        .audit_tx(
            tx,
            business_id,
            "member.patch",
            "membership",
            target,
            serde_json::json!({"prior_version":old.membership_version,"version":new.membership_version,"prior_role":old.role,"prior_job":old.job,"prior_status":old.status,"role":role,"job":new.job,"status":status}),
        )
        .await?;
    Ok((old, new))
}

/// The person's current record in a shop (no lock).
pub async fn console_member_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    target: &str,
) -> Result<MemberRecord, AppError> {
    member(tx, business_id, target).await
}

/// The shop's oldest valid owner (an active owner whose account is ready)
/// at their current membership version: the issuer of Console invitations
/// and the stored author of Console permission changes.
pub async fn console_owner_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
) -> Result<(String, i32), AppError> {
    let issuer: Option<(String, i32)> = sqlx::query_as(concat!("SELECT m.identity_id,m.membership_version FROM kawave_control.memberships m JOIN kawave_control.identities i ON i.identity_id=m.identity_id JOIN users u ON u.id=m.actor_user_id WHERE m.business_id=$1 AND m.canonical_role='admin' AND m.status='active' AND m.actor_user_id=m.identity_id AND i.is_active AND ", crate::credential_ready_sql!("i."), " AND u.role='owner' AND u.is_active ORDER BY m.created_at, m.identity_id LIMIT 1"))
        .bind(business_id).fetch_optional(&mut **tx).await?;
    issuer
        .ok_or_else(|| AppError::conflict("This shop has no active owner to make the change for."))
}

/// A pending invitation's recipient and address (no lock), for the
/// Console's lock order: address lock, then credential locks.
pub async fn console_invitation_probe(
    pool: &PgPool,
    business_id: &str,
    id: &str,
) -> Result<(String, String), AppError> {
    let probe: Option<(String,String)> = sqlx::query_as("SELECT recipient_identity_id,email_normalized FROM kawave_control.invitations WHERE business_id=$1 AND invitation_id=$2")
        .bind(business_id).bind(id).fetch_optional(pool).await?;
    probe.ok_or_else(|| AppError::not_found("Invitation not found."))
}

/// Take the address lock that invitation and lifecycle mail share.
pub async fn console_lock_address_tx(
    tx: &mut Transaction<'_, Postgres>,
    email: &str,
) -> Result<(), AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("lifecycle-email:{email}"))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Console resend (`mail` set) or cancel of a pending invitation, issued
/// again from the shop's oldest active owner. The caller holds the address
/// lock and `console_lock_shop_tx` with the recipient and that owner.
pub async fn console_reissue_invitation_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    id: &str,
    recipient: &str,
    expected_version: i32,
    mail: Option<&crate::auth::lifecycle::MailCtx>,
    change: &ConsoleChange<'_>,
) -> Result<InvitationRecord, AppError> {
    let issuer = console_owner_tx(tx, business_id).await?;
    let record = reissue_invitation_tx(
        tx,
        business_id,
        id,
        recipient,
        expected_version,
        mail,
        (&issuer.0, issuer.1),
    )
    .await?;
    let action = if mail.is_some() {
        "invite.resend"
    } else {
        "invite.revoke"
    };
    change
        .audit_tx(
            tx,
            business_id,
            action,
            "invitation",
            id,
            serde_json::json!({"version":record.version}),
        )
        .await?;
    Ok(record)
}

#[derive(sqlx::FromRow)]
struct InvitationAdmission {
    invitation_id: String,
    business_id: String,
    recipient_identity_id: String,
    issued_by_identity_id: String,
    password_hash: String,
    credential_version: i32,
    email_normalized: String,
    version: i32,
    credential_ready: bool,
    password_ready: bool,
    google_subject: Option<String>,
}

/// How the recipient proves themselves when accepting an invitation.
enum AcceptMethod<'a> {
    /// An existing password, or a new one for a fresh account.
    Password {
        current: Option<String>,
        new: Option<String>,
        display: Option<String>,
    },
    /// A verified Google ID token whose email is the invited email.
    Google(&'a crate::auth::google::GoogleIdentity),
}

/// Refusal from the shared acceptance core. Google refusals carry a fixed
/// callback code; everything else is an ordinary API error.
enum AcceptRefusal {
    Error(AppError),
    Google(crate::auth::google::Failure),
}
impl From<AppError> for AcceptRefusal {
    fn from(error: AppError) -> Self {
        Self::Error(error)
    }
}
impl From<sqlx::Error> for AcceptRefusal {
    fn from(error: sqlx::Error) -> Self {
        Self::Error(error.into())
    }
}

pub(crate) fn is_invite_token(raw: &str) -> bool {
    raw.len() == 43
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub async fn accept_invitation(
    state: &crate::AppState,
    request: InviteAcceptance,
) -> Result<serde_json::Value, AppError> {
    if !is_invite_token(&request.token) {
        return Err(AppError::unauthenticated());
    }
    let method = AcceptMethod::Password {
        current: request.current_password,
        new: request.new_password,
        display: request.display_name,
    };
    match accept_invitation_core(state, &hash_token(&request.token), method).await {
        Ok(_) => Ok(serde_json::json!({"accepted":true,"signed_out":true})),
        Err(AcceptRefusal::Error(error)) => Err(error),
        Err(AcceptRefusal::Google(_)) => Err(AppError::unauthenticated()),
    }
}

/// Accept with Google (owner decision 17 Oct 2026). The Google email must be
/// the invited email. Returns the business to sign in to, or the fixed
/// failure for the callback redirect.
pub async fn accept_invitation_with_google(
    state: &crate::AppState,
    invitation_token_hash: &str,
    google: &crate::auth::google::GoogleIdentity,
) -> Result<Result<String, crate::auth::google::Failure>, AppError> {
    match accept_invitation_core(state, invitation_token_hash, AcceptMethod::Google(google)).await {
        Ok(business) => Ok(Ok(business)),
        Err(AcceptRefusal::Google(failure)) => Ok(Err(failure)),
        // Stale or consumed invitations read as expired, not as an outage.
        Err(AcceptRefusal::Error(error)) if error.is_auth_failure() => {
            Ok(Err(crate::auth::google::Failure::Expired))
        }
        Err(AcceptRefusal::Error(error)) => Err(error),
    }
}

/// Shared acceptance: probe, prove, then one locked transaction that
/// rechecks everything, consumes the invitation and grants the membership.
async fn accept_invitation_core(
    state: &crate::AppState,
    token_hash: &str,
    method: AcceptMethod<'_>,
) -> Result<String, AcceptRefusal> {
    use crate::auth::google::Failure;
    let control = crate::db::require_pool(&state.control)?;
    let probe: Option<InvitationAdmission> = sqlx::query_as(concat!(
        "SELECT n.invitation_id,n.business_id,n.recipient_identity_id,n.issued_by_identity_id,i.password_hash,i.credential_version,n.email_normalized,n.version,",
        crate::credential_ready_sql!("i."),
        " AS credential_ready,",
        // A pending signup's unconfirmed password is not a password yet.
        crate::password_ready_sql!("i."),
        " AS password_ready,
         (SELECT l.subject FROM kawave_control.identity_links l WHERE l.identity_id=i.identity_id AND l.provider='google') AS google_subject
         FROM kawave_control.invitations n JOIN kawave_control.identities i ON i.identity_id=n.recipient_identity_id
         WHERE n.token_hash=$1 AND n.status='pending' AND n.expires_at>clock_timestamp() AND i.is_active"))
        .bind(token_hash).fetch_optional(control).await?;
    let InvitationAdmission {
        invitation_id: id,
        business_id: business,
        recipient_identity_id: recipient,
        issued_by_identity_id: issuer,
        password_hash: hash,
        credential_version,
        email_normalized: email,
        version: invitation_version,
        credential_ready,
        password_ready,
        google_subject,
    } = probe.ok_or_else(AppError::unauthenticated)?;
    // What the transaction will do to the recipient identity.
    let mut new_hash: Option<String> = None;
    let mut display_name: Option<String> = None;
    let mut google_link: Option<&crate::auth::google::GoogleIdentity> = None;
    let mut google_fresh = false;
    match &method {
        AcceptMethod::Password {
            current,
            new,
            display,
        } => {
            if password_ready {
                if new.is_some()
                    || !crate::auth::credentials::verify_reentry_bounded(
                        control,
                        &format!("identity:{recipient}"),
                        current.clone().unwrap_or_default(),
                        hash.clone(),
                    )
                    .await?
                {
                    return Err(AppError::unauthenticated().into());
                }
            } else if credential_ready {
                // A Google-only account: an invitation link alone must never
                // set its password.
                return Err(AppError::conflict(
                    "This account signs in with Google. Accept with Google instead.",
                )
                .into());
            } else {
                let display = display.as_deref().unwrap_or("").trim();
                if display.chars().count() > 200 || display.chars().any(char::is_control) {
                    return Err(AppError::validation("Enter a valid name.").into());
                }
                display_name = Some(display.to_string());
                new_hash = Some(
                    crate::auth::credentials::hash_managed_password_async(
                        new.clone()
                            .ok_or_else(|| AppError::validation("Enter a new password."))?,
                    )
                    .await?,
                );
            }
        }
        AcceptMethod::Google(google) => {
            if google.email != email {
                return Err(AcceptRefusal::Google(Failure::EmailMismatch));
            }
            if let Some(owner) =
                crate::auth::google::linked_identity(control, &google.subject).await?
                && owner != recipient
            {
                return Err(AcceptRefusal::Google(Failure::AlreadyLinked));
            }
            match google_subject.as_deref() {
                Some(subject) if subject != google.subject => {
                    return Err(AcceptRefusal::Google(Failure::AlreadyLinked));
                }
                Some(_) => {}
                None => {
                    // Only Google-authoritative emails attach to an account
                    // someone already uses; others link from Profile first.
                    if credential_ready && !google.email_is_authoritative() {
                        return Err(AcceptRefusal::Google(Failure::LinkRequired));
                    }
                    google_link = Some(google);
                }
            }
            google_fresh = !credential_ready;
            display_name = google.name.clone();
        }
    }
    let lease = crate::tenancy::resolve_registered_business(state, &business).await?;
    let mut tx = lease.pool().begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("lifecycle-email:{email}"))
        .execute(&mut *tx)
        .await?;
    lock_ids(&mut tx, &[&recipient, &issuer]).await?;
    let ready: Option<(String, String)> = sqlx::query_as(
        "SELECT status,schema_name FROM kawave_control.businesses WHERE business_id=$1 FOR UPDATE",
    )
    .bind(&business)
    .fetch_optional(&mut *tx)
    .await?;
    if ready
        .as_ref()
        .is_none_or(|(status, schema)| status != "ready" || schema != lease.schema())
    {
        return Err(AppError::unauthenticated().into());
    }
    type RecipientRow = (String, i32, bool, String, bool, Option<String>);
    let current: Option<RecipientRow> = sqlx::query_as(concat!(
        "SELECT password_hash,credential_version,is_active,email_normalized,",
        crate::credential_ready_sql!("kawave_control.identities."),
        ",(SELECT l.subject FROM kawave_control.identity_links l WHERE l.identity_id=kawave_control.identities.identity_id AND l.provider='google')
         FROM kawave_control.identities WHERE identity_id=$1 FOR UPDATE"))
        .bind(&recipient).fetch_optional(&mut *tx).await?;
    let Some((current_hash, current_version, true, current_email, ready_now, subject_now)) =
        current
    else {
        return Err(AppError::unauthenticated().into());
    };
    if current_hash != hash || current_version != credential_version || current_email != email {
        return Err(AppError::unauthenticated().into());
    }
    match &method {
        AcceptMethod::Password { .. } => {
            if password_ready && !ready_now {
                return Err(AppError::unauthenticated().into());
            }
            if !password_ready && ready_now {
                return Err(AppError::conflict(
                    "This account signs in with Google. Accept with Google instead.",
                )
                .into());
            }
        }
        AcceptMethod::Google(google) => {
            // Another Google account was connected meanwhile (a second tab,
            // or Profile racing this invite): say so, not "try again".
            if subject_now
                .as_deref()
                .is_some_and(|subject| subject != google.subject)
            {
                return Err(AcceptRefusal::Google(Failure::AlreadyLinked));
            }
            if ready_now != credential_ready || subject_now != google_subject {
                return Err(AppError::unauthenticated().into());
            }
        }
    }
    // Lock and then consume using the live clock; predicates alone before a
    // row wait are not evidence that expiry still holds after the wait.
    type LiveRow = (String, String, i32, i32, String, Option<String>);
    let live:Option<LiveRow>=sqlx::query_as("SELECT canonical_role,issued_by_identity_id,issued_by_membership_version,recipient_credential_version,status,job FROM kawave_control.invitations WHERE invitation_id=$1 AND business_id=$2 AND token_hash=$3 AND version=$4 FOR UPDATE")
        .bind(&id).bind(&business).bind(token_hash).bind(invitation_version).fetch_optional(&mut *tx).await?;
    let Some((role, live_issuer, issuer_version, recipient_version, status, job)) = live else {
        return Err(AppError::unauthenticated().into());
    };
    if live_issuer != issuer || recipient_version != current_version || status != "pending" {
        return Err(AppError::unauthenticated().into());
    }
    let issuer_valid:bool=sqlx::query_scalar(concat!("SELECT EXISTS(SELECT 1 FROM kawave_control.memberships m JOIN kawave_control.identities i ON i.identity_id=m.identity_id JOIN users u ON u.id=m.actor_user_id WHERE m.business_id=$1 AND m.identity_id=$2 AND m.canonical_role='admin' AND m.status='active' AND m.membership_version=$3 AND m.actor_user_id=$2 AND i.is_active AND ", crate::credential_ready_sql!("i."), " AND u.role='owner' AND u.is_active)"))
        .bind(&business).bind(&issuer).bind(issuer_version).fetch_one(&mut *tx).await?;
    if !issuer_valid {
        return Err(AppError::unauthenticated().into());
    }
    let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM kawave_control.memberships WHERE business_id=$1 AND identity_id=$2 AND status='active')").bind(&business).bind(&recipient).fetch_one(&mut *tx).await?;
    if exists {
        if let AcceptMethod::Google(google) = &method {
            // Already on the team: a connected Google account just signs in
            // (the old invitation stays as it is); otherwise the password
            // comes first, then Google from Profile.
            return if subject_now.as_deref() == Some(google.subject.as_str()) {
                Ok(business)
            } else {
                Err(AcceptRefusal::Google(Failure::LinkRequired))
            };
        }
        return Err(AppError::conflict("This person is already an active staff member.").into());
    }
    // The invitation held its seat; a limit lowered since still refuses.
    crate::domain::plan_limits::ensure_seat_tx(
        &mut tx,
        &business,
        crate::domain::plan_limits::SeatChange {
            identity_id: &recipient,
            role: &role,
            takes_seat: true,
            role_changes: true,
        },
    )
    .await?;
    let consumed=sqlx::query("UPDATE kawave_control.invitations SET status='accepted',accepted_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp() WHERE invitation_id=$1 AND token_hash=$2 AND status='pending' AND version=$3 AND expires_at>clock_timestamp()")
        .bind(&id).bind(token_hash).bind(invitation_version).execute(&mut *tx).await?.rows_affected();
    if consumed != 1 {
        return Err(AppError::unauthenticated().into());
    }
    let fresh_credential = new_hash.is_some() || google_fresh;
    if let Some(new_hash) = new_hash {
        sqlx::query("UPDATE kawave_control.identities SET password_hash=$2,email_verified_at=clock_timestamp(),password_set_at=clock_timestamp(),credential_version=credential_version+1,display_name=$3 WHERE identity_id=$1")
            .bind(&recipient).bind(new_hash).bind(display_name.as_deref().unwrap_or("")).execute(&mut *tx).await?;
    } else if google_fresh {
        // Google proved the email. Any password set before that proof is
        // dropped, so nobody who pre-registered the address keeps a way in.
        sqlx::query("UPDATE kawave_control.identities SET password_hash='!',password_set_at=NULL,email_verified_at=clock_timestamp(),credential_version=credential_version+1,display_name=CASE WHEN display_name='' THEN $2 ELSE display_name END WHERE identity_id=$1")
            .bind(&recipient).bind(display_name.as_deref().unwrap_or("")).execute(&mut *tx).await?;
    }
    if fresh_credential {
        sqlx::query("UPDATE kawave_control.lifecycle_caps SET revoked_at=clock_timestamp() WHERE identity_id=$1 AND consumed_at IS NULL AND revoked_at IS NULL").bind(&recipient).execute(&mut *tx).await?;
        crate::auth::credentials::revoke_all_identity_sessions_tx(&mut tx, &recipient).await?;
        sqlx::query("UPDATE kawave_control.signup_intents SET status='expired',updated_at=clock_timestamp() WHERE email_normalized=$1 AND status='pending'")
            .bind(&email).execute(&mut *tx).await?;
    }
    if let Some(google) = google_link
        && !crate::auth::google::insert_link_tx(&mut tx, &recipient, google).await?
    {
        return Err(AcceptRefusal::Google(Failure::AlreadyLinked));
    }
    let actor_id =
        crate::tenancy::project_actor_tx(&mut tx, &recipient, CanonicalRole::parse(&role)?).await?;
    // An accepted invitation is a fresh membership: it starts from the
    // invited job's defaults even when the person held adjustments before.
    crate::domain::staff_permissions::reset_for_role_change_tx(&mut tx, &actor_id).await?;
    let domain_role =
        crate::auth::extract::Role::parse(CanonicalRole::parse(&role)?.domain_alias())?;
    let job = Job::stored(domain_role, job.as_deref());
    crate::domain::staff_permissions::set_job_tx(&mut tx, &actor_id, job).await?;
    sqlx::query("INSERT INTO kawave_control.memberships(business_id,identity_id,canonical_role,status,actor_user_id) VALUES($1,$2,$3,'active',$2) ON CONFLICT(business_id,identity_id) DO UPDATE SET canonical_role=$3,status='active',membership_version=kawave_control.memberships.membership_version+1,updated_at=clock_timestamp()")
        .bind(&business).bind(&recipient).bind(&role).execute(&mut *tx).await?;
    crate::tenancy::revoke_managed_sessions_for_member_tx(&mut tx, &business, &recipient).await?;
    let method_name = match method {
        AcceptMethod::Password { .. } => "password",
        AcceptMethod::Google(_) => "google",
    };
    audit(&mut tx,None,"invite.accept","invitation",&id,serde_json::json!({"actor_kind":"external_recipient","business_id":business,"recipient_identity_id":recipient,"issuer_identity_id":issuer,"role":role,"job":job.as_str(),"invitation_version":invitation_version,"method":method_name,"google_linked":google_link.is_some()})).await?;
    tx.commit().await?;
    Ok(business)
}

/// Recipient preview is token-bound and reveals only the facts needed to
/// decide acceptance. Invalid, revoked, expired or stale authority fails closed.
pub async fn inspect_invitation(
    state: &crate::AppState,
    raw: &str,
) -> Result<serde_json::Value, AppError> {
    if !is_invite_token(raw) {
        return Err(AppError::unauthenticated());
    }
    let control = crate::db::require_pool(&state.control)?;
    type Preview = (
        String,
        String,
        String,
        String,
        chrono::DateTime<chrono::Utc>,
        bool,
        bool,
    );
    let row:Option<Preview>=sqlx::query_as(concat!(
        "SELECT n.email_normalized,n.canonical_role,", crate::job_sql!("n.job", "n.canonical_role"), ",b.display_name,n.expires_at,", crate::password_ready_sql!("r."), ",
                EXISTS(SELECT 1 FROM kawave_control.identity_links gl WHERE gl.identity_id=r.identity_id AND gl.provider='google')
         FROM kawave_control.invitations n
         JOIN kawave_control.businesses b ON b.business_id=n.business_id
         JOIN kawave_control.identities r ON r.identity_id=n.recipient_identity_id
         JOIN kawave_control.memberships m ON m.business_id=n.business_id AND m.identity_id=n.issued_by_identity_id
         JOIN kawave_control.identities i ON i.identity_id=m.identity_id
         WHERE n.token_hash=$1 AND n.status='pending' AND n.expires_at>clock_timestamp() AND b.status='ready'
          AND r.is_active AND r.email_normalized=n.email_normalized AND r.credential_version=n.recipient_credential_version
          AND m.canonical_role='admin' AND m.status='active' AND m.membership_version=n.issued_by_membership_version
          AND i.is_active AND ", crate::credential_ready_sql!("i.")))
        .bind(hash_token(raw)).fetch_optional(control).await?;
    let (email, role, job, business_name, expires_at, password_ready, google_linked) =
        row.ok_or_else(AppError::unauthenticated)?;
    // `password_ready` stays for older clients; `sign_in_methods` says how
    // an existing account proves itself (a Google-only account is existing).
    Ok(
        serde_json::json!({"purpose":"invite","status":"valid","email_masked":crate::auth::lifecycle::mask_email(&email),"role":role,"job":job,"business_name":business_name,"expires_at":expires_at,"password_ready":password_ready,"sign_in_methods":{"password":password_ready,"google":google_linked}}),
    )
}

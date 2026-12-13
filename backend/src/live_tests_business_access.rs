//! S1 canonical member/invite proofs. Ignored tests own disposable databases;
//! coordinator schedules `cargo test live_tests_business_access -- --ignored --test-threads=1`.
use crate::auth::{
    extract::{AuthUser, Role},
    session::{CSRF_COOKIE, SESSION_COOKIE, hash_token, random_token},
};
use crate::domain::business_access::{
    self, InviteAcceptance, InviteMutation, InviteRequest, ManagedActor, MemberPatch,
};
use crate::tenancy::{CanonicalRole, TenantContext, TenantSelection};
use crate::test_support::{LIVE_DB, OwnedTestPostgres, SessionCookies, json_request, send};
use crate::{AppState, app};
use axum::http::{Method, StatusCode};
use std::time::Duration;

pub(crate) const PASSWORD: &str = "correct horse battery staple member";
const NEW_PASSWORD: &str = "recipient password chosen independently";
pub(crate) struct Fixture {
    pub(crate) actor: ManagedActor,
    pub(crate) user: AuthUser,
    pub(crate) cookies: SessionCookies,
}
pub(crate) async fn fixture(
    state: &AppState,
    business: &str,
    email: &str,
    role: CanonicalRole,
) -> Fixture {
    let control = crate::db::require_pool(&state.control).unwrap();
    let base = state.database_url.as_deref().unwrap().parse().unwrap();
    let lease = state
        .tenants
        .acquire(control, &base, business)
        .await
        .unwrap();
    let identity = uuid::Uuid::new_v4().to_string();
    let hash = crate::auth::password::hash_password(PASSWORD).unwrap();
    sqlx::query("INSERT INTO kawave_control.identities(identity_id,email_normalized,password_hash,email_verified_at,password_set_at) VALUES($1,$2,$3,clock_timestamp(),clock_timestamp())").bind(&identity).bind(email).bind(hash).execute(control).await.unwrap();
    crate::tenancy::project_actor(lease.pool(), &identity, role)
        .await
        .unwrap();
    sqlx::query("INSERT INTO kawave_control.memberships(business_id,identity_id,canonical_role,actor_user_id) VALUES($1,$2,$3,$2)").bind(business).bind(&identity).bind(role.as_str()).execute(control).await.unwrap();
    let session = uuid::Uuid::new_v4().to_string();
    let raw = random_token();
    let csrf = random_token();
    crate::tenancy::register_managed_session(
        control,
        &session,
        &hash_token(&raw),
        &csrf,
        &identity,
        business,
        &identity,
        1,
        1,
        Duration::from_secs(3600),
    )
    .await
    .unwrap();
    let (meta, _) = crate::tenancy::load_managed_session(control, &lease, &hash_token(&raw), None)
        .await
        .unwrap();
    let user = AuthUser {
        id: identity.clone(),
        job: crate::auth::job::Job::Owner,
        username: email.into(),
        role: Role::parse(role.domain_alias()).unwrap(),
        session_id: session,
        csrf_token: csrf.clone(),
        identity_id: Some(identity),
        business_id: Some(business.into()),
        tenant: TenantSelection::Managed(Box::new(
            TenantContext::from_lease(lease).with_session(meta, control.clone()),
        )),
        permission_overrides: Vec::new(),
        password_pending: false,
        access_pending: false,
    };
    Fixture {
        actor: ManagedActor::from_user(&user).unwrap(),
        user,
        cookies: SessionCookies {
            cookie_header: format!("{SESSION_COOKIE}={raw}; {CSRF_COOKIE}={csrf}"),
            csrf,
        },
    }
}
pub(crate) async fn business(state: &AppState, name: &str) -> String {
    let id = uuid::Uuid::new_v4().to_string();
    let control = crate::db::require_pool(&state.control).unwrap();
    let base = state.database_url.as_deref().unwrap().parse().unwrap();
    crate::tenancy::provision_business_with_id(control, &base, &id, name, &state.tenants)
        .await
        .unwrap();
    id
}
fn patch(role: Option<&str>, status: Option<&str>, key: &str) -> MemberPatch {
    MemberPatch {
        job: None,
        role: role.map(Into::into),
        status: status.map(Into::into),
        expected_membership_version: 1,
        idempotency_key: key.into(),
        current_password: PASSWORD.into(),
        google_confirmation: None,
    }
}
pub(crate) fn mail() -> crate::auth::lifecycle::MailCtx {
    crate::auth::lifecycle::MailCtx {
        key: [7; 32],
        from: "Kawave <notify@example.com>".into(),
        app_url: "http://127.0.0.1:5173".into(),
    }
}
pub(crate) async fn token(pool: &sqlx::PgPool, id: &str) -> String {
    let envelope: String =
        sqlx::query_scalar("SELECT envelope FROM kawave_control.email_outbox WHERE dedupe_key=$1")
            .bind(format!("invite-{id}-1"))
            .fetch_one(pool)
            .await
            .unwrap();
    let opened = crate::email::open_message(&mail().key, &envelope).unwrap();
    opened
        .text
        .split("#t=")
        .nth(1)
        .expect("fragment token")
        .split_whitespace()
        .next()
        .unwrap()
        .into()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable Docker DB; coordinator slot required"]
async fn concurrent_last_admin_self_demotion_and_leave_are_one_locked_command() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Last admin proof").await;
    let a = fixture(&state, &biz, "a@example.com", CanonicalRole::Admin).await;
    let b = fixture(&state, &biz, "b@example.com", CanonicalRole::Admin).await;
    let barrier = std::sync::Arc::new(tokio::sync::Barrier::new(2));
    let (actor_a, id_a, bar_a) = (a.actor.clone(), a.user.id.clone(), barrier.clone());
    let (actor_b, id_b, bar_b) = (b.actor.clone(), b.user.id.clone(), barrier.clone());
    let task_a = tokio::spawn(async move {
        bar_a.wait().await;
        business_access::patch_member(
            &actor_a,
            &id_a,
            patch(Some("accountant"), None, "demote-a"),
            false,
        )
        .await
    });
    let task_b = tokio::spawn(async move {
        bar_b.wait().await;
        business_access::patch_member(
            &actor_b,
            &id_b,
            patch(None, Some("revoked"), "leave-b"),
            true,
        )
        .await
    });
    let results = [task_a.await.unwrap(), task_b.await.unwrap()];
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert_eq!(
        results.iter().find_map(|r| r.as_ref().err()).unwrap().code,
        "last_active_admin"
    );
    let admins:i64=sqlx::query_scalar("SELECT count(*) FROM kawave_control.memberships WHERE business_id=$1 AND canonical_role='admin' AND status='active'").bind(&biz).fetch_one(&pool).await.unwrap();
    assert_eq!(admins, 1);
    let events: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE action IN ('member.patch','member.leave')",
    )
    .fetch_one(&a.actor.pool)
    .await
    .unwrap();
    assert_eq!(events, 1);
    let commands: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.membership_commands WHERE business_id=$1",
    )
    .bind(&biz)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(commands, 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable Docker DB; coordinator slot required"]
async fn reciprocal_admin_removal_revokes_stale_presenter_and_cannot_remove_both() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Mutual removal").await;
    let a = fixture(&state, &biz, "mutual.a@example.com", CanonicalRole::Admin).await;
    let b = fixture(&state, &biz, "mutual.b@example.com", CanonicalRole::Admin).await;
    let (ra, rb) = tokio::join!(
        business_access::patch_member(
            &a.actor,
            &b.user.id,
            patch(None, Some("revoked"), "remove-b"),
            false
        ),
        business_access::patch_member(
            &b.actor,
            &a.user.id,
            patch(None, Some("revoked"), "remove-a"),
            false
        )
    );
    assert_eq!(usize::from(ra.is_ok()) + usize::from(rb.is_ok()), 1);
    let error = ra.as_ref().err().or(rb.as_ref().err()).unwrap();
    assert_eq!(error.code, "unauthenticated");
    let removed = if ra.is_ok() { &b } else { &a };
    assert_eq!(
        crate::test_support::get_authed(app(state.clone()), "/api/auth/me", &removed.cookies)
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let projection: bool = sqlx::query_scalar("SELECT is_active FROM users WHERE id=$1")
        .bind(&removed.user.id)
        .fetch_one(&a.actor.pool)
        .await
        .unwrap();
    assert!(!projection);
    let admins:i64=sqlx::query_scalar("SELECT count(*) FROM kawave_control.memberships WHERE business_id=$1 AND canonical_role='admin' AND status='active'").bind(&biz).fetch_one(&pool).await.unwrap();
    assert_eq!(admins, 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable Docker DB; coordinator slot required"]
async fn member_receipts_scope_versions_legacy_containment_and_projection_rollback() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Member scope").await;
    let foreign = business(&state, "Foreign scope").await;
    let owner = fixture(
        &state,
        &biz,
        "scope.owner@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let staff = fixture(
        &state,
        &biz,
        "scope.staff@example.com",
        CanonicalRole::Cashier,
    )
    .await;
    let outsider = fixture(
        &state,
        &foreign,
        "scope.foreign@example.com",
        CanonicalRole::Cashier,
    )
    .await;
    let router = app(state.clone());
    for (path, body) in [
        (
            "/api/users",
            serde_json::json!({"username":"bypass","password":PASSWORD,"role":"cashier"}),
        ),
        (
            "/api/users/irrelevant",
            serde_json::json!({"password":NEW_PASSWORD}),
        ),
    ] {
        let response = send(
            router.clone(),
            json_request(
                if path == "/api/users" {
                    Method::POST
                } else {
                    Method::PATCH
                },
                path,
                body,
                Some(&owner.cookies),
                true,
            ),
        )
        .await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }
    assert_eq!(
        business_access::patch_member(
            &owner.actor,
            &outsider.user.id,
            patch(Some("accountant"), None, "foreign"),
            false
        )
        .await
        .unwrap_err()
        .code,
        "not_found"
    );
    assert_eq!(
        business_access::list_team(&staff.actor)
            .await
            .err()
            .unwrap()
            .code,
        "forbidden"
    );
    let body = business_access::patch_member(
        &owner.actor,
        &staff.user.id,
        patch(Some("accountant"), None, "role-update"),
        false,
    )
    .await
    .unwrap();
    assert_eq!(body["membership_version"], 2);
    let replay = business_access::patch_member(
        &owner.actor,
        &staff.user.id,
        patch(Some("accountant"), None, "role-update"),
        false,
    )
    .await
    .unwrap();
    assert_eq!(body, replay);
    assert_eq!(
        business_access::patch_member(
            &owner.actor,
            &staff.user.id,
            patch(Some("admin"), None, "role-update"),
            false
        )
        .await
        .unwrap_err()
        .code,
        "idempotency_mismatch"
    );
    assert_eq!(
        business_access::patch_member(
            &owner.actor,
            &staff.user.id,
            patch(Some("admin"), None, "stale"),
            false
        )
        .await
        .unwrap_err()
        .code,
        "version_conflict"
    );
    let projection: String = sqlx::query_scalar("SELECT role FROM users WHERE id=$1")
        .bind(&staff.user.id)
        .fetch_one(&owner.actor.pool)
        .await
        .unwrap();
    assert_eq!(projection, "accountant");
    assert_eq!(
        crate::test_support::get_authed(router.clone(), "/api/auth/me", &staff.cookies)
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    // Force an audit failure after canonical/projection/session writes. All
    // effects must roll back, including the command receipt.
    sqlx::query("CREATE FUNCTION reject_member_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='member.patch' THEN RAISE EXCEPTION 'fixture audit rejection'; END IF; RETURN NEW; END $$").execute(&owner.actor.pool).await.unwrap();
    sqlx::query("CREATE TRIGGER reject_member_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION reject_member_audit()").execute(&owner.actor.pool).await.unwrap();
    let mut next = patch(Some("admin"), None, "rollback");
    next.expected_membership_version = 2;
    assert!(
        business_access::patch_member(&owner.actor, &staff.user.id, next, false)
            .await
            .is_err()
    );
    let live:(String,i32)=sqlx::query_as("SELECT canonical_role,membership_version FROM kawave_control.memberships WHERE business_id=$1 AND identity_id=$2").bind(&biz).bind(&staff.user.id).fetch_one(&pool).await.unwrap();
    assert_eq!(live, ("accountant".into(), 2));
    let receipts:i64=sqlx::query_scalar("SELECT count(*) FROM kawave_control.membership_commands WHERE business_id=$1 AND request_key='rollback'").bind(&biz).fetch_one(&pool).await.unwrap();
    assert_eq!(receipts, 0);
    crate::bootstrap_owner(&pool, "legacyowner", PASSWORD)
        .await
        .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"legacyowner","password":PASSWORD}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let legacy = crate::test_support::cookies_from(&response);
    let response = send(
        router,
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({"username":"legacycashier","password":PASSWORD,"role":"cashier"}),
            Some(&legacy),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
}

/// A pending email signup stores an unconfirmed password; an invitation to
/// the same address still chooses a new password instead of asking for it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable Docker DB; coordinator slot required"]
async fn invite_to_pending_signup_sets_a_new_password() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Invite pending").await;
    let owner = fixture(
        &state,
        &biz,
        "pending.inviter@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let body = business_access::create_invitation(
        &owner.actor,
        &mail(),
        InviteRequest {
            job: None,
            email: "half.signed@example.com".into(),
            role: "cashier".into(),
            idempotency_key: "pending-signup-invite".into(),
            current_password: PASSWORD.into(),
            google_confirmation: None,
        },
    )
    .await
    .unwrap();
    let id = body["invitation_id"].as_str().unwrap();
    let raw = token(&pool, id).await;
    // What an unfinished signup leaves: a hash with no confirmation.
    let pending_hash = crate::auth::credentials::hash_managed_password_async(
        "an unconfirmed signup password".into(),
    )
    .await
    .unwrap();
    sqlx::query(
        "UPDATE kawave_control.identities SET password_hash=$2
         WHERE email_normalized=$1 AND password_set_at IS NULL",
    )
    .bind("half.signed@example.com")
    .bind(&pending_hash)
    .execute(&pool)
    .await
    .unwrap();
    let preview = business_access::inspect_invitation(&state, &raw)
        .await
        .unwrap();
    assert_eq!(preview["password_ready"], false);
    let accepted = business_access::accept_invitation(
        &state,
        InviteAcceptance {
            token: raw.clone(),
            current_password: None,
            new_password: Some(NEW_PASSWORD.into()),
            display_name: Some("Half Signed".into()),
        },
    )
    .await
    .unwrap();
    assert_eq!(accepted["accepted"], true);
    let live: (String, bool) = sqlx::query_as(
        "SELECT password_hash, password_set_at IS NOT NULL FROM kawave_control.identities
         WHERE email_normalized='half.signed@example.com'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_ne!(
        live.0, pending_hash,
        "the invitation's password replaces it"
    );
    assert!(live.1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable Docker DB; coordinator slot required"]
async fn invite_fixed_role_email_business_replay_revocation_expiry_and_issuer_binding() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Invite scope").await;
    let owner = fixture(
        &state,
        &biz,
        "invite.owner@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let other = fixture(
        &state,
        &biz,
        "invite.other@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let create = |email: &str, key: &str| InviteRequest {
        job: None,
        email: email.into(),
        role: "cashier".into(),
        idempotency_key: key.into(),
        current_password: PASSWORD.into(),
        google_confirmation: None,
    };
    let body = business_access::create_invitation(
        &owner.actor,
        &mail(),
        create("new.recipient@example.com", "new-invite"),
    )
    .await
    .unwrap();
    let id = body["invitation_id"].as_str().unwrap();
    let raw = token(&pool, id).await;
    assert!(body.get("token").is_none());
    assert!(body.get("token_hash").is_none());
    let preview = business_access::inspect_invitation(&state, &raw)
        .await
        .unwrap();
    assert_eq!(preview["role"], "cashier");
    assert_eq!(preview["password_ready"], false);
    let acceptance = || InviteAcceptance {
        token: raw.clone(),
        current_password: None,
        new_password: Some(NEW_PASSWORD.into()),
        display_name: Some("Fictional Recipient".into()),
    };
    sqlx::query("UPDATE kawave_control.businesses SET status='suspended' WHERE business_id=$1")
        .bind(&biz)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        business_access::accept_invitation(&state, acceptance())
            .await
            .is_err()
    );
    let pending: String =
        sqlx::query_scalar("SELECT status FROM kawave_control.invitations WHERE invitation_id=$1")
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(pending, "pending");
    sqlx::query("UPDATE kawave_control.businesses SET status='ready' WHERE business_id=$1")
        .bind(&biz)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        business_access::accept_invitation(&state, acceptance())
            .await
            .unwrap()["accepted"],
        true
    );
    assert_eq!(
        business_access::accept_invitation(&state, acceptance())
            .await
            .unwrap_err()
            .code,
        "unauthenticated"
    );
    // The invited job: shown on the invitation, given on acceptance, and
    // refused when it belongs to another role.
    let mut as_manager = create("a.manager@example.com", "manager-as-cashier");
    as_manager.job = Some("manager".into());
    assert_eq!(
        business_access::create_invitation(&owner.actor, &mail(), as_manager)
            .await
            .unwrap_err()
            .code,
        "validation_failed"
    );
    let mut as_waiter = create("a.waiter@example.com", "waiter-invite");
    as_waiter.job = Some("waiter".into());
    let invited = business_access::create_invitation(&owner.actor, &mail(), as_waiter)
        .await
        .unwrap();
    assert_eq!(invited["job"], "waiter");
    let waiter_token = token(&pool, invited["invitation_id"].as_str().unwrap()).await;
    let preview = business_access::inspect_invitation(&state, &waiter_token)
        .await
        .unwrap();
    assert_eq!(
        (&preview["role"], &preview["job"]),
        (&"cashier".into(), &"waiter".into())
    );
    business_access::accept_invitation(
        &state,
        InviteAcceptance {
            token: waiter_token,
            current_password: None,
            new_password: Some(NEW_PASSWORD.into()),
            display_name: Some("Fictional Waiter".into()),
        },
    )
    .await
    .unwrap();
    let jobs: Vec<Option<String>> =
        sqlx::query_scalar("SELECT job FROM users WHERE role='cashier' ORDER BY job")
            .fetch_all(&owner.actor.pool)
            .await
            .unwrap();
    assert_eq!(jobs, [Some("waiter".to_string()), None]);
    let role:String=sqlx::query_scalar("SELECT m.canonical_role FROM kawave_control.memberships m JOIN kawave_control.identities i ON i.identity_id=m.identity_id WHERE m.business_id=$1 AND i.email_normalized='new.recipient@example.com'").bind(&biz).fetch_one(&pool).await.unwrap();
    assert_eq!(role, "cashier");
    let accept_events:i64=sqlx::query_scalar("SELECT count(*) FROM audit_events WHERE action='invite.accept' AND actor_user_id IS NULL AND payload->>'actor_kind'='external_recipient'").fetch_one(&owner.actor.pool).await.unwrap();
    assert_eq!(accept_events, 2);
    for (email, key, mode) in [
        ("revoke@example.com", "revoke", "revoke"),
        ("expire@example.com", "expire", "expire"),
        ("issuer@example.com", "issuer", "issuer"),
    ] {
        let invitation =
            business_access::create_invitation(&owner.actor, &mail(), create(email, key))
                .await
                .unwrap();
        let id = invitation["invitation_id"].as_str().unwrap();
        let raw = token(&pool, id).await;
        match mode {
            "revoke" => {
                business_access::mutate_invitation(
                    &owner.actor,
                    None,
                    id,
                    InviteMutation {
                        expected_version: 1,
                        idempotency_key: "revoke-command".into(),
                        current_password: PASSWORD.into(),
                        google_confirmation: None,
                    },
                    false,
                )
                .await
                .unwrap();
            }
            "expire" => {
                sqlx::query("UPDATE kawave_control.invitations SET expires_at=clock_timestamp()-interval '1 second' WHERE invitation_id=$1").bind(id).execute(&pool).await.unwrap();
            }
            _ => {
                business_access::patch_member(
                    &other.actor,
                    &owner.user.id,
                    patch(Some("accountant"), None, "demote-issuer"),
                    false,
                )
                .await
                .unwrap();
            }
        }
        assert_eq!(
            business_access::accept_invitation(
                &state,
                InviteAcceptance {
                    token: raw,
                    current_password: None,
                    new_password: Some(NEW_PASSWORD.into()),
                    display_name: None
                }
            )
            .await
            .unwrap_err()
            .code,
            "unauthenticated"
        );
    }
    let response =
        crate::test_support::get_authed(app(state), "/api/auth/me", &owner.cookies).await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable Docker DB; coordinator slot required"]
async fn invitation_expiry_after_unchanged_row_wait_mints_no_membership() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Invite row wait").await;
    let owner = fixture(
        &state,
        &biz,
        "rowwait.owner@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let body = business_access::create_invitation(
        &owner.actor,
        &mail(),
        InviteRequest {
            job: None,
            email: "rowwait.recipient@example.com".into(),
            role: "accountant".into(),
            idempotency_key: "row-wait".into(),
            current_password: PASSWORD.into(),
            google_confirmation: None,
        },
    )
    .await
    .unwrap();
    let id = body["invitation_id"].as_str().unwrap().to_string();
    let raw = token(&pool, &id).await;
    let mut holder = pool.begin().await.unwrap();
    sqlx::query(
        "SELECT invitation_id FROM kawave_control.invitations WHERE invitation_id=$1 FOR UPDATE",
    )
    .bind(&id)
    .fetch_one(&mut *holder)
    .await
    .unwrap();
    let worker_state = state.clone();
    let worker = tokio::spawn(async move {
        business_access::accept_invitation(
            &worker_state,
            InviteAcceptance {
                token: raw,
                current_password: None,
                new_password: Some(NEW_PASSWORD.into()),
                display_name: None,
            },
        )
        .await
    });
    tokio::time::timeout(Duration::from_secs(15),async {
        loop {
            let waiting:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%SELECT canonical_role,issued_by_identity_id%' AND query LIKE '%FOR UPDATE%')").fetch_one(&pool).await.unwrap();
            if waiting {break;}tokio::task::yield_now().await;
        }
    }).await.expect("accept genuinely waits on unchanged invitation row");
    sqlx::query("UPDATE kawave_control.invitations SET expires_at=clock_timestamp()-interval '1 second' WHERE invitation_id=$1").bind(&id).execute(&mut *holder).await.unwrap();
    holder.commit().await.unwrap();
    assert_eq!(worker.await.unwrap().unwrap_err().code, "unauthenticated");
    let facts:(String,i32,bool)=sqlx::query_as("SELECT status,version,accepted_at IS NULL FROM kawave_control.invitations WHERE invitation_id=$1").bind(&id).fetch_one(&pool).await.unwrap();
    assert_eq!(facts, ("pending".into(), 1, true));
    let members: i64 =
        sqlx::query_scalar("SELECT count(*) FROM kawave_control.memberships WHERE business_id=$1")
            .bind(&biz)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(members, 1);
    let events: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_events WHERE action='invite.accept'")
            .fetch_one(&owner.actor.pool)
            .await
            .unwrap();
    assert_eq!(events, 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable Docker DB; coordinator slot required"]
async fn resend_invalidates_old_invite_and_existing_identity_password_cannot_be_replaced() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Invite resend").await;
    let other = business(&state, "Existing account").await;
    let owner = fixture(
        &state,
        &biz,
        "resend.owner@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let existing = fixture(
        &state,
        &other,
        "existing.recipient@example.com",
        CanonicalRole::Cashier,
    )
    .await;
    let body = business_access::create_invitation(
        &owner.actor,
        &mail(),
        InviteRequest {
            job: None,
            email: "existing.recipient@example.com".into(),
            role: "admin".into(),
            idempotency_key: "existing".into(),
            current_password: PASSWORD.into(),
            google_confirmation: None,
        },
    )
    .await
    .unwrap();
    let id = body["invitation_id"].as_str().unwrap();
    let old = token(&pool, id).await;
    let before:(String,i32)=sqlx::query_as("SELECT password_hash,credential_version FROM kawave_control.identities WHERE identity_id=$1").bind(&existing.user.id).fetch_one(&pool).await.unwrap();
    business_access::mutate_invitation(
        &owner.actor,
        Some(&mail()),
        id,
        InviteMutation {
            expected_version: 1,
            idempotency_key: "resend".into(),
            current_password: PASSWORD.into(),
            google_confirmation: None,
        },
        true,
    )
    .await
    .unwrap();
    assert_eq!(
        business_access::accept_invitation(
            &state,
            InviteAcceptance {
                token: old,
                current_password: Some(PASSWORD.into()),
                new_password: None,
                display_name: None
            }
        )
        .await
        .unwrap_err()
        .code,
        "unauthenticated"
    );
    let envelope: String =
        sqlx::query_scalar("SELECT envelope FROM kawave_control.email_outbox WHERE dedupe_key=$1")
            .bind(format!("invite-{id}-2"))
            .fetch_one(&pool)
            .await
            .unwrap();
    let opened = crate::email::open_message(&mail().key, &envelope).unwrap();
    let raw = opened
        .text
        .split("#t=")
        .nth(1)
        .unwrap()
        .split_whitespace()
        .next()
        .unwrap()
        .to_string();
    assert_eq!(
        business_access::accept_invitation(
            &state,
            InviteAcceptance {
                token: raw.clone(),
                current_password: Some(PASSWORD.into()),
                new_password: Some(NEW_PASSWORD.into()),
                display_name: None
            }
        )
        .await
        .unwrap_err()
        .code,
        "unauthenticated"
    );
    assert_eq!(
        business_access::accept_invitation(
            &state,
            InviteAcceptance {
                token: raw,
                current_password: Some(PASSWORD.into()),
                new_password: None,
                display_name: None
            }
        )
        .await
        .unwrap()["accepted"],
        true
    );
    let after:(String,i32)=sqlx::query_as("SELECT password_hash,credential_version FROM kawave_control.identities WHERE identity_id=$1").bind(&existing.user.id).fetch_one(&pool).await.unwrap();
    assert_eq!(before, after);
    let roles:Vec<String>=sqlx::query_scalar("SELECT canonical_role FROM kawave_control.memberships WHERE identity_id=$1 ORDER BY canonical_role").bind(&existing.user.id).fetch_all(&pool).await.unwrap();
    assert_eq!(roles, vec!["admin".to_string(), "cashier".to_string()]);
    assert_eq!(
        crate::test_support::get_authed(app(state), "/api/auth/me", &existing.cookies)
            .await
            .status(),
        StatusCode::OK
    );
}

#[tokio::test]
#[ignore = "owned disposable Docker DB; coordinator slot required"]
async fn inactive_local_admin_projection_cannot_satisfy_last_admin_guard() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state = AppState::for_tests_with_url(crate::DatabaseState::Configured(pool), &db.url);
    let biz = business(&state, "Usable admin projection").await;
    let owner = fixture(
        &state,
        &biz,
        "usable.owner@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let broken = fixture(
        &state,
        &biz,
        "inactive.owner@example.com",
        CanonicalRole::Admin,
    )
    .await;
    sqlx::query("UPDATE users SET is_active=false WHERE id=$1")
        .bind(&broken.user.id)
        .execute(&owner.actor.pool)
        .await
        .unwrap();
    let error = business_access::patch_member(
        &owner.actor,
        &owner.user.id,
        patch(Some("cashier"), None, "projection-guard"),
        false,
    )
    .await
    .unwrap_err();
    assert_eq!(error.code, "last_active_admin");
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM users WHERE role='owner' AND is_active")
            .fetch_one(&owner.actor.pool)
            .await
            .unwrap();
    assert_eq!(count, 1);
    let receipts: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.membership_commands WHERE business_id=$1",
    )
    .bind(&biz)
    .fetch_one(&owner.actor.pool)
    .await
    .unwrap();
    assert_eq!(receipts, 0);
}

#[tokio::test]
#[ignore = "owned disposable Docker DB; coordinator slot required"]
async fn registered_business_resolver_pins_clone_and_rejects_schema_selectors() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let a = business(&state, "Resolver business A").await;
    let b = business(&state, "Resolver business B").await;
    let lease_a = crate::tenancy::resolve_registered_business(&state, &a)
        .await
        .unwrap();
    let copy_a = lease_a.clone();
    let schema_a = lease_a.schema().to_owned();
    drop(lease_a);
    let mut tx_a = copy_a.pool().begin().await.unwrap();
    let lease_b = crate::tenancy::resolve_registered_business(&state, &b)
        .await
        .unwrap();
    let current_a: String = sqlx::query_scalar("SELECT current_schema()")
        .fetch_one(&mut *tx_a)
        .await
        .unwrap();
    let current_b: String = sqlx::query_scalar("SELECT current_schema()")
        .fetch_one(lease_b.pool())
        .await
        .unwrap();
    assert_eq!(current_a, schema_a);
    assert_ne!(current_a, current_b);
    assert_eq!(copy_a.business_id(), a);
    tx_a.rollback().await.unwrap();
    let legacy = crate::tenancy::resolve_registered_business(&state, "legacy-public")
        .await
        .unwrap();
    assert_eq!(legacy.schema(), "public");
    for invalid in [
        "public".to_owned(),
        schema_a,
        a.to_uppercase(),
        uuid::Uuid::new_v4().to_string(),
    ] {
        let error = match crate::tenancy::resolve_registered_business(&state, &invalid).await {
            Ok(_) => panic!("unregistered selector admitted"),
            Err(error) => error,
        };
        assert_eq!(error.code, "not_found");
    }
    sqlx::query("UPDATE kawave_control.businesses SET status='suspended' WHERE business_id=$1")
        .bind(&b)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        crate::tenancy::resolve_registered_business(&state, &b)
            .await
            .is_err()
    );
}

#[path = "live_tests_business_setup.rs"]
mod configuration;

#[path = "live_tests_shop_location.rs"]
mod shop_location;

#[path = "live_tests_business_context.rs"]
mod context;

/// Sell's and POS's bootstraps read on at most two of a shop's three
/// connections (`pos.rs` `BOOTSTRAP_LANES`). With one connection already busy,
/// as during a posting, two tills opening Sell, one opening POS and a write
/// all finish: none waits out the pool and answers `503 pool_saturated`.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable Docker DB; coordinator slot required"]
async fn sell_loads_and_a_write_share_a_busy_shop_pool() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Busy till").await;
    let owner = fixture(&state, &biz, "busy.owner@example.com", CanonicalRole::Admin).await;
    let router = app(state.clone());

    let mut busy = owner.actor.pool.begin().await.unwrap();
    sqlx::query("SELECT 1").execute(&mut *busy).await.unwrap();

    let get =
        |path: &'static str| crate::test_support::get_authed(router.clone(), path, &owner.cookies);
    let write = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/parties",
            serde_json::json!({"display_name": "Walk-in regular", "is_customer": true, "is_supplier": false}),
            Some(&owner.cookies),
            true,
        ),
    );
    let (sell_a, sell_b, pos, created) = tokio::join!(
        get("/api/pos/sell-bootstrap"),
        get("/api/pos/sell-bootstrap"),
        get("/api/pos/bootstrap"),
        write
    );
    busy.rollback().await.unwrap();

    assert_eq!(sell_a.status(), StatusCode::OK);
    assert_eq!(sell_b.status(), StatusCode::OK);
    assert_eq!(pos.status(), StatusCode::OK);
    assert_eq!(created.status(), StatusCode::CREATED);
}

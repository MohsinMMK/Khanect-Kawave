//! AI plans, questions and a shop's own key (`docs/specs/ai.md`, control
//! migration 0026). Ignored tests own disposable databases; the AI is a
//! stand-in on a loopback address and every key is made up.
use std::sync::{Arc, Mutex};

use axum::extract::State;
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::ai::ledger::{self, Asker, Held, QuestionState, Spent};
use crate::ai::{AiConfig, StopCode, keys, notices};
use crate::auth::console::ai as console_ai;
use crate::error::AppError;
use crate::live_tests_business_access::{PASSWORD, business, fixture};
use crate::live_tests_console::{
    OPERATOR_EMAIL, console_state, operator_id, ready_operator, sign_in, with_mail,
};
use crate::tenancy::{CanonicalRole, RegisteredBusinessLease, resolve_registered_business};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
};
use crate::{AppState, DatabaseState, app, bootstrap_owner};

pub(crate) const GOOD_KEY: &str = "test-key-good-0000abcd";
const OTHER_KEY: &str = "test-key-good-1111wxyz";
/// In every made-up key, so any leak is found by one search.
const KEY_MARK: &str = "test-key";

/// A provider that answers by the key it is given and remembers what it was
/// asked.
#[derive(Clone, Default)]
struct StandIn {
    asked: Arc<Mutex<Vec<(String, Value)>>>,
    refuse_all: Arc<std::sync::atomic::AtomicBool>,
}

impl StandIn {
    async fn start() -> (Self, String) {
        let stand_in = Self::default();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let router = Router::new().fallback(answer).with_state(stand_in.clone());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        (stand_in, base)
    }

    fn asked(&self) -> Vec<(String, Value)> {
        self.asked.lock().unwrap().clone()
    }

    fn refuse(&self, refuse: bool) {
        self.refuse_all
            .store(refuse, std::sync::atomic::Ordering::SeqCst);
    }
}

async fn answer(
    State(stand_in): State<StandIn>,
    uri: Uri,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let key = headers["authorization"].to_str().unwrap().to_string();
    let path = uri.path().to_string();
    stand_in.asked.lock().unwrap().push((path.clone(), body));
    let failed = |status: StatusCode, code: &str| {
        let message = format!("{code} for {key}");
        (
            status,
            Json(json!({"error": {"message": message, "code": code}})),
        )
            .into_response()
    };
    if key.contains("refused")
        || stand_in
            .refuse_all
            .load(std::sync::atomic::Ordering::SeqCst)
    {
        return failed(StatusCode::UNAUTHORIZED, "invalid_api_key");
    }
    if key.contains("nocredit") {
        return failed(StatusCode::TOO_MANY_REQUESTS, "insufficient_quota");
    }
    if key.contains("down") {
        return failed(StatusCode::BAD_GATEWAY, "server_error");
    }
    Json(if path == "/v1/responses" {
        json!({
            "id": "resp_1", "object": "response", "created_at": 1, "status": "completed",
            "model": "stand-in",
            "output": [{"type": "message", "id": "msg_1", "role": "assistant",
                        "status": "completed",
                        "content": [{"type": "output_text", "text": "ready", "annotations": []}]}],
            "usage": {"input_tokens": 5, "output_tokens": 1, "total_tokens": 6}
        })
    } else {
        json!({
            "id": "c", "object": "chat.completion", "created": 1, "model": "stand-in",
            "choices": [{"index": 0, "finish_reason": "stop",
                         "message": {"role": "assistant", "content": "ready"}}],
            "usage": {"prompt_tokens": 5, "completion_tokens": 1, "total_tokens": 6}
        })
    })
    .into_response()
}

pub(crate) struct Reply {
    pub(crate) status: StatusCode,
    pub(crate) body: Value,
}

impl Reply {
    pub(crate) fn code(&self) -> &str {
        self.body["error"]["code"].as_str().unwrap_or("")
    }

    #[track_caller]
    pub(crate) fn ok(self) -> Value {
        assert!(self.status.is_success(), "{} {}", self.status, self.body);
        self.body
    }

    #[track_caller]
    pub(crate) fn refused(&self, status: u16, code: &str) {
        assert_eq!(
            (self.status.as_u16(), self.code()),
            (status, code),
            "{}",
            self.body
        );
    }
}

/// One request; no answer ever holds any part of a key but its end.
pub(crate) async fn call(
    router: &Router,
    method: Method,
    path: &str,
    body: Value,
    cookies: Option<&SessionCookies>,
) -> Reply {
    let response = send(
        router.clone(),
        json_request(method, path, body, cookies, true),
    )
    .await;
    let status = response.status();
    let body = json_body(response).await;
    assert!(!body.to_string().contains(KEY_MARK), "{path} {body}");
    Reply { status, body }
}

/// A Console write, with a reason and a fresh request key when none is in
/// the body.
async fn write(
    router: &Router,
    method: Method,
    path: &str,
    mut body: Value,
    cookies: &SessionCookies,
) -> Reply {
    let fields = body.as_object_mut().unwrap();
    fields.entry("reason").or_insert(json!("test"));
    fields
        .entry("idempotency_key")
        .or_insert(json!(format!("key-{}", uuid::Uuid::new_v4())));
    call(router, method, path, body, Some(cookies)).await
}

pub(crate) async fn shop_lease(state: &AppState, id: &str) -> RegisteredBusinessLease {
    resolve_registered_business(state, id).await.unwrap()
}

/// Take a question in a transaction of its own, as the chat will.
async fn take(
    pool: &PgPool,
    config: &AiConfig,
    person: &str,
    chat: &str,
    question: &str,
) -> Result<Held, AppError> {
    let mut tx = pool.begin().await?;
    let (held, _place) = ledger::take(
        &mut tx,
        config,
        Asker {
            user_id: person,
            is_owner: true,
            agent_id: "agent",
            chat_id: chat,
            question_id: question,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(held)
}

#[track_caller]
fn stopped(result: Result<Held, AppError>) -> AppError {
    result.expect_err("a stop")
}

async fn finish(pool: &PgPool, held: &Held) -> bool {
    let mut conn = pool.acquire().await.unwrap();
    ledger::finish(&mut conn, &held.id, &Spent::default())
        .await
        .unwrap()
}

async fn release(pool: &PgPool, held: &Held, code: StopCode) -> Option<StopCode> {
    let mut conn = pool.acquire().await.unwrap();
    ledger::release(&mut conn, &held.id, code, &Spent::default())
        .await
        .unwrap()
}

async fn state_of(pool: &PgPool, question: &str) -> Option<QuestionState> {
    let mut conn = pool.acquire().await.unwrap();
    ledger::state_of_question(&mut conn, question)
        .await
        .unwrap()
}

/// Put the shop on Kawave AI with a gift of `questions`.
pub(crate) async fn give(control: &PgPool, shop: &str, questions: i32) {
    let operator = match sqlx::query_scalar::<_, String>(
        "SELECT operator_id FROM kawave_control.console_operators LIMIT 1",
    )
    .fetch_optional(control)
    .await
    .unwrap()
    {
        Some(id) => id,
        None => {
            crate::auth::console::operators::create(control, OPERATOR_EMAIL, "Ops")
                .await
                .unwrap();
            operator_id(control, OPERATOR_EMAIL).await
        }
    };
    sqlx::query(
        "INSERT INTO kawave_control.ai_allowances
             (allowance_id, business_id, source, questions, starts_at, ends_at, operator_id)
         VALUES ($1, $2, 'gift', $3, now() - interval '1 day', now() + interval '1 day', $4)",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(shop)
    .bind(questions)
    .bind(operator)
    .execute(control)
    .await
    .unwrap();
    set_payer(control, shop, "kawave").await;
}

pub(crate) async fn set_payer(control: &PgPool, shop: &str, payer: &str) {
    sqlx::query(
        "INSERT INTO kawave_control.ai_settings (business_id, payer) VALUES ($1, $2)
         ON CONFLICT (business_id) DO UPDATE SET payer = EXCLUDED.payer",
    )
    .bind(shop)
    .bind(payer)
    .execute(control)
    .await
    .unwrap();
}

pub(crate) async fn run(control: &PgPool, statement: &'static str, shop: &str) {
    sqlx::query(statement)
        .bind(shop)
        .execute(control)
        .await
        .unwrap();
}

pub(crate) async fn count(control: &PgPool, query: &'static str) -> i64 {
    sqlx::query_scalar(query).fetch_one(control).await.unwrap()
}

/// Every text the server keeps outside the sealed row, searched for a key.
async fn assert_no_key_kept(control: &PgPool, shop: &PgPool) {
    for (pool, query) in [
        (
            shop,
            "SELECT count(*) FROM audit_events a WHERE a::text LIKE '%test-key%'",
        ),
        (
            control,
            "SELECT count(*) FROM kawave_control.console_audit a WHERE a::text LIKE '%test-key%'",
        ),
        (
            control,
            "SELECT count(*) FROM kawave_control.ai_keys a WHERE a::text LIKE '%test-key%'",
        ),
        (
            control,
            "SELECT count(*) FROM kawave_control.ai_usage a WHERE a::text LIKE '%test-key%'",
        ),
        (
            control,
            "SELECT count(*) FROM kawave_control.ai_requests a WHERE a::text LIKE '%test-key%'",
        ),
    ] {
        assert_eq!(count(pool, query).await, 0, "{query}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn the_owner_alone_chooses_who_pays_and_manages_the_key() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, control) = console_state(&db).await;
    let (stand_in, base) = StandIn::start().await;
    state.ai = Arc::new(AiConfig::for_tests(&base, None, true));
    let shop = business(&state, "Key Shop").await;
    let other = business(&state, "Other Shop").await;
    let owner = fixture(&state, &shop, "owner@example.com", CanonicalRole::Admin).await;
    let other_owner = fixture(&state, &other, "other@example.com", CanonicalRole::Admin).await;
    let mut staff = Vec::new();
    for (email, role) in [
        ("books@example.com", CanonicalRole::Accountant),
        ("till@example.com", CanonicalRole::Cashier),
    ] {
        staff.push(fixture(&state, &shop, email, role).await.cookies);
    }
    let lease = shop_lease(&state, &shop).await;
    let router = app(state.clone());
    let me = Some(&owner.cookies);
    let key_body =
        |key: &str| json!({"provider": "openai", "key": key, "current_password": PASSWORD});

    // Nobody but the owner reads or changes anything.
    for (method, path, body) in [
        (Method::GET, "/api/ai", Value::Null),
        (
            Method::PUT,
            "/api/ai/settings",
            json!({"payer": "off", "person_limit": null, "month_limit": null, "expected_version": 1}),
        ),
        (
            Method::POST,
            "/api/ai/requests",
            json!({"plan_id": "x", "months": 1, "idempotency_key": "key-00001"}),
        ),
        (Method::POST, "/api/ai/requests/x/cancel", json!({})),
        (Method::PUT, "/api/ai/key", key_body(GOOD_KEY)),
        (Method::POST, "/api/ai/key/check", json!({})),
        (
            Method::POST,
            "/api/ai/key/remove",
            json!({"current_password": PASSWORD}),
        ),
    ] {
        for cookies in &staff {
            let reply = call(&router, method.clone(), path, body.clone(), Some(cookies)).await;
            assert_eq!(reply.status, StatusCode::FORBIDDEN, "{path}");
        }
        let reply = call(&router, method, path, body, None).await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{path}");
    }

    let page = call(&router, Method::GET, "/api/ai", Value::Null, me)
        .await
        .ok();
    assert_eq!(page["payer"], "off");
    assert_eq!(page["version"], 1);
    assert_eq!(
        page["available"],
        json!({"kawave": false, "own_key": true, "providers": ["openai", "deepseek"]})
    );
    assert_eq!(page["extra"], json!({"left": 0, "ends_at": null}));

    // Limits need no proof; another payer does, and a stale page is told.
    let settings = |payer: &str, limit: Value, version: i64, password: Option<&str>| {
        let mut body = json!({"payer": payer, "person_limit": limit, "month_limit": null,
                              "expected_version": version});
        if let Some(password) = password {
            body["current_password"] = json!(password);
        }
        body
    };
    let put = |body: Value| call(&router, Method::PUT, "/api/ai/settings", body, me);
    let page = put(settings("off", json!(5), 1, None)).await.ok();
    assert_eq!(
        (&page["person_limit"], &page["version"]),
        (&json!(5), &json!(2))
    );
    put(settings("off", json!(6), 1, None))
        .await
        .refused(409, "version_conflict");
    assert_eq!(
        put(settings("off", json!(0), 2, None)).await.status,
        StatusCode::BAD_REQUEST
    );
    let mut unknown = settings("off", json!(5), 2, None);
    unknown["surprise"] = json!(true);
    assert_eq!(put(unknown).await.status, StatusCode::BAD_REQUEST);
    for password in [None, Some("not the password")] {
        let reply = put(settings("kawave", json!(5), 2, password)).await;
        assert!(reply.status.is_client_error(), "{}", reply.body);
    }
    put(settings("own_key", json!(5), 2, Some(PASSWORD)))
        .await
        .refused(409, "ai_no_key");
    let page = put(settings("kawave", json!(5), 2, Some(PASSWORD)))
        .await
        .ok();
    assert_eq!(
        (&page["payer"], &page["version"]),
        (&json!("kawave"), &json!(3))
    );

    // A wrong password never reaches the provider.
    let save = |key: &str| call(&router, Method::PUT, "/api/ai/key", key_body(key), me);
    let mut wrong = key_body(GOOD_KEY);
    wrong["current_password"] = json!("not the password");
    let reply = call(&router, Method::PUT, "/api/ai/key", wrong, me).await;
    assert!(reply.status.is_client_error());
    assert!(stand_in.asked().is_empty());
    assert_eq!(save("short").await.status, StatusCode::BAD_REQUEST);
    save("test-key-refused-000000")
        .await
        .refused(422, "ai_key_refused");
    save("test-key-nocredit-00000")
        .await
        .refused(422, "ai_key_no_credit");
    save("test-key-down-000000000")
        .await
        .refused(503, "ai_key_unreachable");
    assert_eq!(
        count(&control, "SELECT count(*) FROM kawave_control.ai_keys").await,
        0
    );

    let page = save(GOOD_KEY).await.ok();
    assert_eq!(page["payer"], "own_key");
    assert_eq!(page["key"]["last_four"], "abcd");
    assert_eq!(page["key"]["status"], "ok");
    assert_eq!(page["key"]["added_by"], "owner@example.com");
    let (path, body) = stand_in.asked().pop().unwrap();
    assert_eq!(path, "/v1/responses");
    assert_eq!(body["store"], false);

    // Four tries so far: one more, then wait. The other shop is not held up.
    let page = call(&router, Method::POST, "/api/ai/key/check", json!({}), me)
        .await
        .ok();
    assert_eq!(page["key"]["status"], "ok");
    let reply = call(&router, Method::POST, "/api/ai/key/check", json!({}), me).await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
    let page = call(
        &router,
        Method::PUT,
        "/api/ai/key",
        json!({"provider": "deepseek", "key": OTHER_KEY, "current_password": PASSWORD}),
        Some(&other_owner.cookies),
    )
    .await
    .ok();
    assert_eq!(page["key"]["last_four"], "wxyz");
    assert_eq!(stand_in.asked().pop().unwrap().0, "/chat/completions");
    run(
        lease.pool(),
        "DELETE FROM login_throttle WHERE throttle_key = E'ai-key\n' || $1",
        &shop,
    )
    .await;

    // A key refused later keeps its row and says so.
    stand_in.refuse(true);
    let page = call(&router, Method::POST, "/api/ai/key/check", json!({}), me)
        .await
        .ok();
    assert_eq!(page["key"]["status"], "refused");
    let error = stopped(take(lease.pool(), &state.ai, &owner.user.id, "chat", "q").await);
    assert_eq!(error.code, "ai_key_problem");
    assert_eq!(error.details.unwrap()["status"], "refused");
    stand_in.refuse(false);
    call(&router, Method::POST, "/api/ai/key/check", json!({}), me)
        .await
        .ok();

    // The right key opens; a row copied from the other shop does not.
    let held = take(lease.pool(), &state.ai, &owner.user.id, "chat", "q")
        .await
        .unwrap();
    assert_eq!(held.access.key.expose(), GOOD_KEY);
    assert!(!format!("{held:?}").contains(KEY_MARK));
    assert!(finish(lease.pool(), &held).await);
    run(
        &control,
        "UPDATE kawave_control.ai_keys mine SET sealed_key = theirs.sealed_key,
                provider = theirs.provider
         FROM kawave_control.ai_keys theirs
         WHERE mine.business_id = $1 AND theirs.business_id <> $1",
        &shop,
    )
    .await;
    let error = stopped(take(lease.pool(), &state.ai, &owner.user.id, "chat", "q2").await);
    assert_eq!(error.code, "ai_key_problem");
    let page = call(&router, Method::GET, "/api/ai", Value::Null, me)
        .await
        .ok();
    assert_eq!(page["key"]["status"], "refused", "it opens no more");
    let page = call(&router, Method::POST, "/api/ai/key/check", json!({}), me)
        .await
        .ok();
    assert_eq!(page["key"]["status"], "refused", "nor when it is checked");
    assert_eq!(
        count(
            &control,
            "SELECT count(*) FROM kawave_control.ai_keys WHERE status = 'ok'"
        )
        .await,
        2,
        "neither reading nor checking changes a row"
    );

    // Removing it needs the proof, deletes the row and turns AI off.
    let remove = |body: Value| call(&router, Method::POST, "/api/ai/key/remove", body, me);
    assert!(remove(json!({})).await.status.is_client_error());
    let page = remove(json!({"current_password": PASSWORD})).await.ok();
    assert_eq!(
        (&page["payer"], &page["key"]),
        (&json!("off"), &Value::Null)
    );
    call(&router, Method::POST, "/api/ai/key/check", json!({}), me)
        .await
        .refused(409, "ai_no_key");
    let left: String = sqlx::query_scalar("SELECT business_id FROM kawave_control.ai_keys")
        .fetch_one(&control)
        .await
        .unwrap();
    assert_eq!(left, other, "only this shop's key is gone");

    assert_no_key_kept(&control, lease.pool()).await;
    assert!(
        count(
            lease.pool(),
            "SELECT count(*) FROM audit_events WHERE action IN ('ai_key.save', 'ai_key.remove')"
        )
        .await
            == 2
    );

    // Without the sealing key no key is tried or kept.
    let mut no_seal = state.clone();
    no_seal.ai = Arc::new(AiConfig::for_tests(&base, None, false));
    let before = stand_in.asked().len();
    call(
        &app(no_seal),
        Method::PUT,
        "/api/ai/key",
        key_body(GOOD_KEY),
        me,
    )
    .await
    .refused(409, "ai_own_key_unavailable");
    assert_eq!(stand_in.asked().len(), before);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_question_is_taken_once_and_counted_only_when_answered() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, control) = console_state(&db).await;
    state.ai = Arc::new(AiConfig::for_tests(
        "http://127.0.0.1:9",
        Some(GOOD_KEY),
        true,
    ));
    let ai = state.ai.clone();
    let shop = business(&state, "Ask Shop").await;
    let other = business(&state, "Quiet Shop").await;
    let lease = shop_lease(&state, &shop).await;
    let other_lease = shop_lease(&state, &other).await;
    let pool = lease.pool();

    assert_eq!(
        stopped(take(pool, &ai, "p1", "c1", "q1").await).code,
        "ai_off"
    );
    set_payer(&control, &shop, "kawave").await;
    assert_eq!(
        stopped(take(pool, &ai, "p1", "c1", "q1").await).code,
        "ai_no_plan"
    );
    give(&control, &shop, 1).await;

    // Two people ask for the last question at the same moment.
    let barrier = Arc::new(tokio::sync::Barrier::new(2));
    let mut tasks = Vec::new();
    for (person, chat, question) in [("p1", "c1", "q1"), ("p2", "c2", "q2")] {
        let (pool, ai, barrier) = (pool.clone(), ai.clone(), barrier.clone());
        tasks.push(tokio::spawn(async move {
            barrier.wait().await;
            take(&pool, &ai, person, chat, question).await
        }));
    }
    let (mut won, mut lost) = (Vec::new(), Vec::new());
    for task in tasks {
        match task.await.unwrap() {
            Ok(held) => won.push(held),
            Err(error) => lost.push(error.code),
        }
    }
    assert_eq!((won.len(), lost), (1, vec!["ai_limit_reached"]));
    let held = won.pop().unwrap();

    // Given back, it can be asked again; a late finish counts nothing.
    assert_eq!(
        release(pool, &held, StopCode::KeyRefused).await,
        Some(StopCode::ServiceDown),
        "trouble with Kawave's key is the service's"
    );
    assert_eq!(release(pool, &held, StopCode::Stopped).await, None);
    assert!(!finish(pool, &held).await);
    let held = take(pool, &ai, "p1", "c1", "q1").await.unwrap();
    assert_eq!(state_of(pool, "q1").await, Some(QuestionState::Writing));
    assert_eq!(state_of(pool, "q9").await, None);
    assert_eq!(
        state_of(other_lease.pool(), "q1").await,
        None,
        "another shop's question is not seen"
    );
    assert!(finish(pool, &held).await);
    assert!(!finish(pool, &held).await);
    assert_eq!(state_of(pool, "q1").await, Some(QuestionState::Answered));
    assert_eq!(
        stopped(take(pool, &ai, "p1", "c1", "q3").await).code,
        "ai_limit_reached"
    );

    // One at a time in a chat, and an answered question is never taken
    // again.
    give(&control, &shop, 100).await;
    let first = take(pool, &ai, "p1", "c1", "q4").await.unwrap();
    for (chat, question) in [("c1", "q5"), ("c3", "q4"), ("c3", "q1")] {
        assert_eq!(
            stopped(take(pool, &ai, "p2", chat, question).await).code,
            "ai_answer_pending"
        );
    }
    // Two at once per person, three per shop.
    let second = take(pool, &ai, "p1", "c5", "q6").await.unwrap();
    assert_eq!(
        stopped(take(pool, &ai, "p1", "c6", "q7").await).code,
        "ai_busy"
    );
    let third = take(pool, &ai, "p2", "c6", "q7").await.unwrap();
    assert_eq!(
        stopped(take(pool, &ai, "p3", "c7", "q8").await).code,
        "ai_busy"
    );
    // A refused question waits for no other shop's: here one is being taken
    // and holds the row of the daily count.
    set_payer(&control, &other, "kawave").await;
    let mut taking = control.begin().await.unwrap();
    sqlx::query("SELECT 1 FROM kawave_control.ai_service FOR UPDATE")
        .execute(&mut *taking)
        .await
        .unwrap();
    let refused = |pool: PgPool, person: &'static str, chat: &'static str| {
        let ai = ai.clone();
        async move {
            let refused = take(&pool, &ai, person, chat, "q8");
            let refused = tokio::time::timeout(std::time::Duration::from_secs(5), refused);
            stopped(refused.await.expect("no wait for the other shop")).code
        }
    };
    assert_eq!(refused(pool.clone(), "p3", "c7").await, "ai_busy");
    assert_eq!(refused(pool.clone(), "p3", "c1").await, "ai_answer_pending");
    let quiet = other_lease.pool().clone();
    assert_eq!(refused(quiet, "p3", "c7").await, "ai_no_plan");
    taking.rollback().await.unwrap();

    // The sweep gives back what nobody answers; a late finish is too late.
    run(
        &control,
        "UPDATE kawave_control.ai_usage SET taken_at = taken_at - interval '6 minutes'
         WHERE business_id = $1 AND question_id = 'q4'",
        &shop,
    )
    .await;
    assert_eq!(ledger::sweep(&control).await.unwrap(), 1);
    assert!(!finish(pool, &first).await);
    assert_eq!(
        state_of(pool, "q4").await,
        Some(QuestionState::Failed(StopCode::Interrupted))
    );
    assert_eq!(ledger::release_all(&control).await.unwrap(), 2);
    assert!(!finish(pool, &second).await && !finish(pool, &third).await);

    // Thirty in ten minutes, whatever became of them.
    run(
        &control,
        "INSERT INTO kawave_control.ai_usage
             (usage_id, business_id, payer, key_id, provider, model, person_id, agent_id, chat_id,
              question_id, status, stop_code, finished_at)
         SELECT 'fill-' || n, $1, 'own_key', 'k', 'openai', 'm', 'p4', 'a', 'cf', 'f' || n,
                'released', 'ai_stopped', now()
         FROM generate_series(1, 30) n",
        &shop,
    )
    .await;
    assert_eq!(
        stopped(take(pool, &ai, "p4", "c8", "q10").await).code,
        "ai_busy"
    );

    // The person's own limit, then the operator's stops.
    run(
        &control,
        "UPDATE kawave_control.ai_settings SET person_limit = 1 WHERE business_id = $1",
        &shop,
    )
    .await;
    let error = stopped(take(pool, &ai, "p1", "c1", "q11").await);
    assert_eq!(error.code, "ai_person_limit");
    assert!(error.details.unwrap()["resets_at"].is_string());
    assert!(take(pool, &ai, "p5", "c9", "q12").await.is_ok());
    give(&control, &other, 5).await;
    // Six were taken on Kawave's key today and only two of them still count
    // for a shop: the ceiling counts them all.
    sqlx::query("UPDATE kawave_control.ai_service SET daily_questions = 6")
        .execute(&control)
        .await
        .unwrap();
    assert_eq!(
        stopped(take(other_lease.pool(), &ai, "p", "c", "q").await).code,
        "ai_paused",
        "the daily ceiling is for every shop together"
    );
    sqlx::query("UPDATE kawave_control.ai_service SET daily_questions = 100, paused = true")
        .execute(&control)
        .await
        .unwrap();
    assert_eq!(
        stopped(take(pool, &ai, "p5", "c10", "q13").await).code,
        "ai_paused"
    );

    // The month figures and the day's count read an index for their time,
    // not every question ever.
    let mut tx = control.begin().await.unwrap();
    sqlx::query("SET LOCAL enable_seqscan = off")
        .execute(&mut *tx)
        .await
        .unwrap();
    for (query, index) in [
        (console_ai::MONTH_OF_ALL, "ai_usage_month_idx"),
        (console_ai::MONTH_OF_SHOP, "ai_usage_shop_idx"),
        (ledger::ASKED_TODAY, "ai_usage_kawave_day_idx"),
    ] {
        let explain = format!("EXPLAIN {query}")
            .replace("$1", "'UTC'")
            .replace("$2", "'shop'");
        let plan: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(explain))
            .fetch_all(&mut *tx)
            .await
            .unwrap();
        let plan = plan.join("\n");
        let condition = plan.lines().find(|line| line.contains("Index Cond"));
        assert!(plan.contains(index), "{plan}");
        assert!(condition.unwrap().contains("taken_at"), "{plan}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn an_own_key_has_its_own_limits_and_its_trouble_marks_it() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, control) = console_state(&db).await;
    let (_stand_in, base) = StandIn::start().await;
    state.ai = Arc::new(AiConfig::for_tests(&base, Some(OTHER_KEY), true));
    let ai = state.ai.clone();
    let shop = business(&state, "Own Key Shop").await;
    let owner = fixture(&state, &shop, "owner@example.com", CanonicalRole::Admin).await;
    let lease = shop_lease(&state, &shop).await;
    let pool = lease.pool();
    let router = app(state.clone());
    let save = || {
        call(
            &router,
            Method::PUT,
            "/api/ai/key",
            json!({"provider": "openai", "key": GOOD_KEY, "current_password": PASSWORD}),
            Some(&owner.cookies),
        )
    };
    save().await.ok();
    // The service being paused is Kawave's matter, not this shop's.
    sqlx::query("UPDATE kawave_control.ai_service SET paused = true")
        .execute(&control)
        .await
        .unwrap();
    run(
        &control,
        "UPDATE kawave_control.ai_settings SET month_limit = 2 WHERE business_id = $1",
        &shop,
    )
    .await;

    let held = take(pool, &ai, "p1", "c1", "q1").await.unwrap();
    assert_eq!(held.access.key.expose(), GOOD_KEY, "never Kawave's key");
    assert_eq!(held.access.payer, crate::ai::Payer::OwnKey);
    assert!(finish(pool, &held).await);
    // A key replaced while a question is answered is not blamed for it.
    let late = take(pool, &ai, "p1", "c1", "q2").await.unwrap();
    save().await.ok();
    assert_eq!(
        release(pool, &late, StopCode::KeyRefused).await,
        Some(StopCode::KeyRefused)
    );
    let status = || async {
        let mut conn = pool.acquire().await.unwrap();
        keys::saved(&mut conn, &shop).await.unwrap().unwrap().status
    };
    assert_eq!(status().await, "ok");
    let held = take(pool, &ai, "p1", "c1", "q2").await.unwrap();
    release(pool, &held, StopCode::KeyNoCredit).await;
    assert_eq!(status().await, "no_credit");
    let error = stopped(take(pool, &ai, "p1", "c1", "q2").await);
    assert_eq!(error.code, "ai_key_problem");
    assert_eq!(error.details.unwrap()["status"], "no_credit");
    save().await.ok();
    assert!(finish(pool, &take(pool, &ai, "p1", "c1", "q2").await.unwrap()).await);
    assert_eq!(
        stopped(take(pool, &ai, "p1", "c1", "q3").await).code,
        "ai_month_limit"
    );
    let page = call(
        &router,
        Method::GET,
        "/api/ai",
        Value::Null,
        Some(&owner.cookies),
    )
    .await
    .ok();
    assert_eq!(page["usage"]["total"], 2);
    assert_eq!(page["available"]["kawave"], false);
    let mut conn = pool.acquire().await.unwrap();
    assert_eq!(ledger::low_for(&mut conn, true).await.unwrap(), None);
}

/// A shop on a Console with plans: 10 questions a month at 1, 6 and 12
/// months, and a pack of 5.
struct Desk {
    state: AppState,
    control: PgPool,
    router: Router,
    operator: SessionCookies,
    shop: String,
    owner: SessionCookies,
    plan: String,
    pack: String,
}

async fn desk(db: &OwnedTestPostgres, prepare: impl FnOnce(&mut AppState)) -> Desk {
    let (mut state, control) = console_state(db).await;
    state.ai = Arc::new(AiConfig::for_tests(
        "http://127.0.0.1:9",
        Some(GOOD_KEY),
        true,
    ));
    prepare(&mut state);
    let shop = business(&state, "Plan Shop").await;
    let owner = fixture(&state, &shop, "owner@example.com", CanonicalRole::Admin)
        .await
        .cookies;
    let router = app(state.clone());
    let (secret, _) = ready_operator(&router, &control, OPERATOR_EMAIL).await;
    let operator = sign_in(&router, &control, OPERATOR_EMAIL, &secret).await;
    let plan = write(
        &router,
        Method::POST,
        "/api/console/ai/plans",
        json!({"kind": "plan", "name": "Small", "questions": 10, "currency": "QAR",
               "price_1": "10.00", "price_6": "50", "price_12": null, "offered": true,
               "position": 1}),
        &operator,
    )
    .await
    .ok();
    assert_eq!(plan["price_6"], "50.00");
    let pack = write(
        &router,
        Method::POST,
        "/api/console/ai/plans",
        json!({"kind": "extra", "name": "Pack", "questions": 5, "currency": "QAR",
               "price_1": "4.00", "price_6": null, "price_12": null, "offered": true,
               "position": 2}),
        &operator,
    )
    .await
    .ok();
    Desk {
        state,
        control,
        router,
        operator,
        shop,
        owner,
        plan: plan["id"].as_str().unwrap().into(),
        pack: pack["id"].as_str().unwrap().into(),
    }
}

impl Desk {
    fn path(&self, rest: &str) -> String {
        format!("/api/console/shops/{}/ai{rest}", self.shop)
    }

    fn payment(&self, plan: &str, months: i32, start: &str) -> Value {
        json!({"plan_id": plan, "months": months, "amount": "10.00", "currency": "QAR",
               "method": "bank_transfer", "reference": "R1", "received_on": "2026-01-02",
               "start": start})
    }

    async fn pay(&self, body: Value) -> Reply {
        write(
            &self.router,
            Method::POST,
            &self.path("/payments"),
            body,
            &self.operator,
        )
        .await
    }

    async fn reverse(&self, payment: &str) -> Reply {
        let path = self.path(&format!("/payments/{payment}/reverse"));
        write(&self.router, Method::POST, &path, json!({}), &self.operator).await
    }

    /// Pay for the plan again, behind what runs now.
    async fn renew(&self, months: i32) -> Value {
        let body = self.payment(&self.plan, months, "after_current");
        self.pay(body).await.ok()
    }

    /// Reverse a payment; which others moved, as the Console is told.
    async fn moved_by(&self, payment: &Value) -> Value {
        let id = payment["payment_id"].as_str().unwrap();
        self.reverse(id).await.ok()["moved"].clone()
    }

    /// When a payment's questions start and end, month by month.
    async fn months(&self, payment: &Value) -> Vec<(DateTime<Utc>, DateTime<Utc>)> {
        sqlx::query_as(
            "SELECT starts_at, ends_at FROM kawave_control.ai_allowances
             WHERE payment_id = $1 AND cancelled_at IS NULL ORDER BY starts_at",
        )
        .bind(payment["payment_id"].as_str().unwrap())
        .fetch_all(&self.control)
        .await
        .unwrap()
    }

    /// Put all the standing months of a payment at other times.
    async fn shift(&self, payment: &Value, by: &str) {
        sqlx::query(
            "UPDATE kawave_control.ai_allowances
             SET starts_at = starts_at + $2::interval, ends_at = ends_at + $2::interval,
                 first_start = first_start + $2::interval
             WHERE payment_id = $1 AND cancelled_at IS NULL",
        )
        .bind(payment["payment_id"].as_str().unwrap())
        .bind(by)
        .execute(&self.control)
        .await
        .unwrap();
    }

    async fn page(&self) -> Value {
        call(
            &self.router,
            Method::GET,
            "/api/ai",
            Value::Null,
            Some(&self.owner),
        )
        .await
        .ok()
    }

    async fn shop_ai(&self) -> Value {
        call(
            &self.router,
            Method::GET,
            &self.path(""),
            Value::Null,
            Some(&self.operator),
        )
        .await
        .ok()
    }

    async fn overview(&self) -> Value {
        call(
            &self.router,
            Method::GET,
            "/api/console/ai",
            Value::Null,
            Some(&self.operator),
        )
        .await
        .ok()
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_request_is_paid_once_and_gives_its_months() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let desk = desk(&db, |_| {}).await;
    let ask = |plan: &str, months: i32, key: &str| {
        call(
            &desk.router,
            Method::POST,
            "/api/ai/requests",
            json!({"plan_id": plan, "months": months, "idempotency_key": key}),
            Some(&desk.owner),
        )
    };

    // A request, its repeat, another in its place, and one cancelled.
    let first = ask(&desk.pack, 1, "ask-1").await;
    assert_eq!(first.status, StatusCode::CREATED);
    let first = first.ok();
    assert_eq!(first["payer"], "off");
    let again = ask(&desk.pack, 1, "ask-1").await;
    assert_eq!(again.status, StatusCode::OK);
    assert_eq!(again.body["request"], first["request"]);
    ask(&desk.plan, 1, "ask-1")
        .await
        .refused(409, "idempotency_mismatch");
    assert_eq!(
        ask(&desk.plan, 12, "ask-2").await.status,
        StatusCode::BAD_REQUEST
    );
    let second = ask(&desk.plan, 6, "ask-3").await.ok();
    let request = &second["request"];
    assert_ne!(request["code"], first["request"]["code"]);
    assert_eq!(request["amount"], "50.00");
    let first_id = first["request"]["id"].as_str().unwrap();
    let (router, owner) = (&desk.router, &desk.owner);
    let cancel = |id: &str| {
        let path = format!("/api/ai/requests/{id}/cancel");
        async move { call(router, Method::POST, &path, json!({}), Some(owner)).await }
    };
    let page = cancel(first_id).await.ok();
    assert_eq!(page["request"]["id"], request["id"], "the open one stays");
    assert_eq!(cancel("missing").await.status, StatusCode::NOT_FOUND);

    let overview = desk.overview().await;
    assert_eq!(overview["requests"][0]["shop_name"], "Plan Shop");
    assert_eq!(overview["shops"][0]["status"], "waiting");
    assert_eq!(overview["service"]["kawave_key_set"], true);

    // The plan changes after the owner asked: what they were shown is given.
    write(
        &desk.router,
        Method::PATCH,
        &format!("/api/console/ai/plans/{}", desk.plan),
        json!({"kind": "plan", "name": "Small", "questions": 8, "currency": "QAR",
               "price_1": "10.00", "price_6": "50.00", "price_12": null, "offered": true,
               "position": 1, "expected_version": 1}),
        &desk.operator,
    )
    .await
    .ok();
    let mut body = desk.payment(&desk.plan, 6, "after_current");
    body["request_id"] = request["id"].clone();
    // Extra questions do not settle a request for a plan.
    let mut pack = desk.payment(&desk.pack, 1, "now");
    pack["request_id"] = request["id"].clone();
    assert_eq!(desk.pay(pack).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(desk.page().await["request"]["id"], request["id"]);
    body["idempotency_key"] = json!("pay-once-1");
    let paid = desk.pay(body.clone()).await.ok();
    let replay = desk.pay(body.clone()).await.ok();
    assert_eq!(paid, replay);
    body["amount"] = json!("11.00");
    assert_eq!(desk.pay(body.clone()).await.status, StatusCode::CONFLICT);
    body["idempotency_key"] = json!("pay-once-2");
    assert_eq!(
        desk.pay(body).await.status,
        StatusCode::CONFLICT,
        "a paid request is not open"
    );

    let shop = desk.shop_ai().await;
    assert_eq!(shop["payments"].as_array().unwrap().len(), 1);
    assert_eq!(shop["payments"][0]["operator_name"], "Ops Person");
    let months = shop["allowances"].as_array().unwrap();
    assert_eq!(months.len(), 6);
    assert!(months.iter().all(|month| month["questions"] == 10));
    for pair in months.windows(2) {
        assert_eq!(
            pair[0]["starts_at"], pair[1]["ends_at"],
            "no gap, no overlap"
        );
    }
    let page = desk.page().await;
    assert_eq!(page["payer"], "kawave");
    assert_eq!(page["request"], Value::Null);
    assert_eq!(page["left"], 10);
    assert_eq!(page["plan"]["state"], "active");
    assert_eq!(page["plan"]["months"], 6);
    assert_eq!(page["plan"]["resets_at"], months[5]["ends_at"]);
    assert_eq!(page["plan"]["next_starts_at"], Value::Null);

    // Paying again follows on; the pack and the gift wait behind the plan.
    let renewed = desk
        .pay(desk.payment(&desk.plan, 1, "after_current"))
        .await
        .ok();
    assert_eq!(renewed["starts_at"], paid["ends_at"]);
    desk.pay(desk.payment(&desk.pack, 1, "now")).await.ok();
    let gift = write(
        &desk.router,
        Method::POST,
        &desk.path("/gift"),
        json!({"questions": 3, "days": 7}),
        &desk.operator,
    )
    .await
    .ok();
    let page = desk.page().await;
    assert_eq!(page["plan"]["next_starts_at"], renewed["starts_at"]);
    assert_eq!(page["extra"]["left"], 8);
    assert_eq!(page["extra"]["ends_at"], gift["ends_at"], "the soonest end");
    assert_eq!(page["left"], 18);

    // A reversal stops what its payment gave, once, and stays in the list.
    let payment = paid["payment_id"].as_str().unwrap();
    let reversal = desk.reverse(payment).await.ok();
    assert_eq!(desk.reverse(payment).await.status, StatusCode::CONFLICT);
    let reversal_id = reversal["payment_id"].as_str().unwrap();
    assert_eq!(desk.reverse(reversal_id).await.status, StatusCode::CONFLICT);
    assert_eq!(desk.reverse("missing").await.status, StatusCode::NOT_FOUND);
    let shop = desk.shop_ai().await;
    let row = shop["payments"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["kind"] == "reversal")
        .unwrap();
    assert_eq!(row["amount"], "-10.00");
    assert_eq!(row["reverses_payment_id"], paid["payment_id"]);
    let page = desk.page().await;
    assert_eq!(page["left"], 8 + 5 + 3, "the term behind it starts now");
    assert_eq!(page["plan"]["next_starts_at"], Value::Null);
    let refused = sqlx::query("UPDATE kawave_control.ai_payments SET amount = 1")
        .execute(&desk.control)
        .await;
    assert!(refused.is_err(), "payments are append-only");
    assert_eq!(
        count(
            &desk.control,
            "SELECT count(*) FROM kawave_control.console_audit WHERE action LIKE 'ai.%'"
        )
        .await,
        8,
        "one row for each change and none for a repeat"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn months_follow_the_first_start_in_the_shops_own_time() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let desk = desk(&db, |_| {}).await;
    let paid = desk.pay(desk.payment(&desk.plan, 1, "now")).await.ok();
    // Nothing follows a term that is still far away.
    desk.shift(&paid, "80 years").await;
    let soon = desk
        .pay(desk.payment(&desk.plan, 1, "after_current"))
        .await
        .ok();
    assert!(soon["ends_at"].as_str().unwrap() < "2099");
    let reversed = desk.reverse(soon["payment_id"].as_str().unwrap()).await;
    let moved = reversed.ok()["moved"].clone();
    assert_eq!(moved[0]["payment_id"], paid["payment_id"]);
    assert!(moved[0]["ends_at"].as_str().unwrap() < "2099", "{moved}");
    // As if it had started late on the 30th in UTC, already the 31st in
    // Qatar, and runs now.
    sqlx::query(
        "UPDATE kawave_control.ai_allowances
         SET first_start = '2099-01-30T22:00:00Z', ends_at = '2099-02-27T22:00:00Z'
         WHERE payment_id = $1 AND cancelled_at IS NULL",
    )
    .bind(paid["payment_id"].as_str().unwrap())
    .execute(&desk.control)
    .await
    .unwrap();
    let renewed = desk
        .pay(desk.payment(&desk.plan, 6, "after_current"))
        .await
        .ok();
    let starts: Vec<String> = sqlx::query_scalar(
        "SELECT to_char(starts_at AT TIME ZONE 'Asia/Qatar', 'YYYY-MM-DD HH24:MI')
         FROM kawave_control.ai_allowances WHERE payment_id = $1 ORDER BY starts_at",
    )
    .bind(renewed["payment_id"].as_str().unwrap())
    .fetch_all(&desk.control)
    .await
    .unwrap();
    assert_eq!(
        starts,
        [
            "2099-02-28 01:00",
            "2099-03-31 01:00",
            "2099-04-30 01:00",
            "2099-05-31 01:00",
            "2099-06-30 01:00",
            "2099-07-31 01:00",
        ]
    );
    // A term moved to its place counts as it would have: the 31st comes back.
    let last = desk
        .pay(desk.payment(&desk.plan, 1, "after_current"))
        .await
        .ok();
    let reversed = desk.reverse(renewed["payment_id"].as_str().unwrap()).await;
    assert_eq!(
        reversed.ok()["moved"],
        json!([{"payment_id": last["payment_id"], "starts_at": "2099-02-27T22:00:00Z",
                "ends_at": "2099-03-30T22:00:00Z"}])
    );
    // The Console shows the shop's time zone, and never the original shop,
    // which nothing can be recorded for.
    assert_eq!(desk.shop_ai().await["time_zone"], "Asia/Qatar");
    give(&desk.control, "legacy-public", 5).await;
    set_payer(&desk.control, "legacy-public", "kawave").await;
    sqlx::query(
        "INSERT INTO kawave_control.ai_requests
             (request_id, business_id, code, plan_id, kind, plan_name, months, questions, amount,
              currency, requested_by, idempotency_key, request_hash)
         SELECT 'old-request', 'legacy-public', 'AI-9999', plan_id, kind, name, 1, questions,
                1, currency, 'someone', 'old-key-1', 'hash'
         FROM kawave_control.ai_plans WHERE plan_id = $1",
    )
    .bind(&desk.plan)
    .execute(&desk.control)
    .await
    .unwrap();
    let overview = desk.overview().await;
    assert_eq!(overview["requests"], json!([]));
    let shops = overview["shops"].clone();
    let listed: Vec<&Value> = shops
        .as_array()
        .unwrap()
        .iter()
        .map(|shop| &shop["business_id"])
        .collect();
    assert_eq!(listed, [&json!(desk.shop)]);
    // Started at once, the new term does not wait.
    let now = desk.pay(desk.payment(&desk.plan, 1, "now")).await.ok();
    assert!(now["ends_at"].as_str().unwrap() < "2099");
    for bad in [
        json!({"months": 2}),
        json!({"amount": "0"}),
        json!({"amount": "1.005"}),
        json!({"currency": "XXX"}),
        json!({"received_on": "2199-01-01"}),
    ] {
        let mut body = desk.payment(&desk.plan, 1, "now");
        body.as_object_mut()
            .unwrap()
            .extend(bad.as_object().unwrap().clone());
        assert_eq!(
            desk.pay(body).await.status,
            StatusCode::BAD_REQUEST,
            "{bad}"
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_reversed_plan_leaves_no_gap_before_the_ones_paid_after_it() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let desk = desk(&db, |_| {}).await;
    let lease = shop_lease(&desk.state, &desk.shop).await;
    let starts = |months: &[(DateTime<Utc>, DateTime<Utc>)]| months[0].0;
    let ends = |months: &[(DateTime<Utc>, DateTime<Utc>)]| months[months.len() - 1].1;
    let joined = |months: &[(DateTime<Utc>, DateTime<Utc>)]| {
        months.windows(2).all(|pair| pair[0].1 == pair[1].0)
    };

    // The running term with two behind it, and questions of other kinds.
    let first = desk.renew(1).await;
    let second = desk.renew(6).await;
    let third = desk.renew(1).await;
    desk.pay(desk.payment(&desk.pack, 1, "now")).await.ok();
    write(
        &desk.router,
        Method::POST,
        &desk.path("/gift"),
        json!({"questions": 3, "days": 7}),
        &desk.operator,
    )
    .await
    .ok();
    let held = take(lease.pool(), &desk.state.ai, "p1", "c1", "q1")
        .await
        .unwrap();
    assert!(finish(lease.pool(), &held).await);
    let others = || async {
        let shop = desk.shop_ai().await;
        let rows = shop["allowances"].as_array().unwrap().iter();
        rows.filter(|row| row["source"] != "plan")
            .cloned()
            .collect::<Vec<_>>()
    };
    let others_before = others().await;
    assert_eq!(others_before.len(), 2);

    let before = Utc::now();
    let moved = desk.moved_by(&first).await;
    let (after_first, after_second) = (desk.months(&second).await, desk.months(&third).await);
    assert_eq!((after_first.len(), after_second.len()), (6, 1));
    assert!(joined(&after_first));
    let late = starts(&after_first) - before;
    assert!(late.num_seconds().abs() < 60, "it starts now, not {late}");
    assert_eq!(starts(&after_second), ends(&after_first));
    assert_eq!(
        moved,
        json!([
            {"payment_id": second["payment_id"], "starts_at": starts(&after_first),
             "ends_at": ends(&after_first)},
            {"payment_id": third["payment_id"], "starts_at": starts(&after_second),
             "ends_at": ends(&after_second)},
        ])
    );
    let shop = desk.shop_ai().await;
    let rows = shop["allowances"].as_array().unwrap();
    let standing = rows.iter().filter(|row| row["cancelled_at"].is_null());
    assert_eq!(standing.count(), 6 + 1 + 2, "each paid month once");
    let reversed_month = rows
        .iter()
        .find(|row| row["payment_id"] == first["payment_id"])
        .unwrap();
    assert_eq!(reversed_month["used"], 1, "what was asked stays counted");
    assert_eq!(shop["month"]["questions"], 1);
    assert_eq!(shop["payments"].as_array().unwrap().len(), 5);
    assert_eq!(others().await, others_before);
    assert_eq!(desk.page().await["left"], 10 + 5 + 3);
    // The overview counts only what is asked from the month that runs now.
    let row = || async { desk.overview().await["shops"][0].clone() };
    assert_eq!(
        (&row().await["questions"], &row().await["left"]),
        (&json!(10), &json!(10))
    );
    let held = take(lease.pool(), &desk.state.ai, "p1", "c1", "q3")
        .await
        .unwrap();
    assert!(finish(lease.pool(), &held).await);
    assert_eq!(row().await["left"], 9);

    // One in the middle: the last one joins the running one.
    let fourth = desk.renew(1).await;
    let moved = desk.moved_by(&third).await;
    assert_eq!(moved.as_array().unwrap().len(), 1);
    assert_eq!(desk.months(&second).await, after_first);
    let joined_fourth = desk.months(&fourth).await;
    assert_eq!(starts(&joined_fourth), ends(&after_first));
    assert_eq!(moved[0]["starts_at"], json!(starts(&joined_fourth)));

    // The last one leaves the rest as it is.
    let fifth = desk.renew(1).await;
    assert_eq!(desk.moved_by(&fifth).await, json!([]));
    assert_eq!(desk.months(&second).await, after_first);
    assert_eq!(desk.months(&fourth).await, joined_fourth);

    // The running term with one behind it.
    let moved = desk.moved_by(&second).await;
    assert_eq!(moved.as_array().unwrap().len(), 1);
    assert_eq!(moved[0]["payment_id"], fourth["payment_id"]);
    // By the clock that set it, which is not this machine's.
    let now: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
        .fetch_one(&desk.control)
        .await
        .unwrap();
    assert!(starts(&desk.months(&fourth).await) <= now);

    // One already over moves nothing: another runs in its place.
    let sixth = desk.renew(1).await;
    let seventh = desk.renew(1).await;
    for payment in [&fourth, &sixth, &seventh] {
        desk.shift(payment, "-35 days").await;
    }
    let (running, waiting) = (desk.months(&sixth).await, desk.months(&seventh).await);
    assert!(starts(&running) < Utc::now() && Utc::now() < starts(&waiting));
    assert_eq!(desk.moved_by(&fourth).await, json!([]));
    assert_eq!(desk.months(&sixth).await, running);
    assert_eq!(desk.months(&seventh).await, waiting);

    // Every one reversed: the shop had a plan, and it is over.
    for payment in [&sixth, &seventh] {
        desk.moved_by(payment).await;
    }
    run(
        &desk.control,
        "UPDATE kawave_control.ai_allowances SET cancelled_at = now() WHERE business_id = $1",
        &desk.shop,
    )
    .await;
    assert_eq!(
        stopped(take(lease.pool(), &desk.state.ai, "p1", "c1", "q2").await).code,
        "ai_plan_ended"
    );
}

/// One owner email or one sweep that fails never holds up the others.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn one_failing_sweep_never_stops_the_others() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let mut spool = None;
    let desk = desk(&db, |state| spool = Some(with_mail(state))).await;
    let lease = shop_lease(&desk.state, &desk.shop).await;
    let alter = |statement: &'static str| {
        let control = desk.control.clone();
        async move { sqlx::raw_sql(statement).execute(&control).await.unwrap() }
    };
    let paid = desk.renew(1).await;
    let held = take(lease.pool(), &desk.state.ai, "p1", "c1", "q1")
        .await
        .unwrap();
    run(
        &desk.control,
        "UPDATE kawave_control.ai_usage SET taken_at = taken_at - interval '6 minutes'
         WHERE business_id = $1",
        &desk.shop,
    )
    .await;

    // Giving questions back fails; the email still goes.
    alter("ALTER TABLE kawave_control.ai_usage RENAME COLUMN stop_code TO hidden").await;
    desk.state.sweep_ai().await;
    assert_eq!(subjects(&desk).await, ["ai_paid"]);
    alter("ALTER TABLE kawave_control.ai_usage RENAME COLUMN hidden TO stop_code").await;
    assert_eq!(
        state_of(lease.pool(), "q1").await,
        Some(QuestionState::Writing)
    );

    // Looking for one kind of email fails, and so does queueing another; the
    // question is given back and the third kind goes.
    alter(
        "ALTER TABLE kawave_control.ai_payments RENAME COLUMN created_at TO hidden;
         CREATE FUNCTION kawave_control.refuse_for_test() RETURNS trigger LANGUAGE plpgsql
             AS $$ BEGIN RAISE EXCEPTION 'refused for a test'; END $$;
         CREATE TRIGGER refuse_for_test BEFORE INSERT ON kawave_control.ai_notices
             FOR EACH ROW WHEN (NEW.kind = 'ends_14')
             EXECUTE FUNCTION kawave_control.refuse_for_test();",
    )
    .await;
    sqlx::query(
        "UPDATE kawave_control.ai_allowances SET ends_at = now() + interval '10 days',
                questions = 1 WHERE payment_id = $1",
    )
    .bind(paid["payment_id"].as_str().unwrap())
    .execute(&desk.control)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO kawave_control.ai_usage
             (usage_id, business_id, allowance_id, payer, provider, model, person_id, agent_id,
              chat_id, question_id, status, finished_at)
         SELECT 'answered', business_id, allowance_id, 'kawave', 'openai', 'm', 'p2', 'a', 'c2',
                'q2', 'answered', now()
         FROM kawave_control.ai_allowances WHERE payment_id = $1",
    )
    .bind(paid["payment_id"].as_str().unwrap())
    .execute(&desk.control)
    .await
    .unwrap();
    desk.state.sweep_ai().await;
    assert!(!finish(lease.pool(), &held).await, "given back");
    assert_eq!(subjects(&desk).await, ["ai_paid", "ai_used_100"]);
    drop(spool);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn the_console_guards_its_changes_and_closing_a_shop_deletes_its_key() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let desk = desk(&db, |_| {}).await;
    let service = |version: i32| {
        json!({"paused": false, "how_to_pay": "Pay at the office.", "daily_questions": 50,
               "expected_version": version})
    };
    let put = |body: Value| {
        write(
            &desk.router,
            Method::PUT,
            "/api/console/ai/service",
            body,
            &desk.operator,
        )
    };
    put(service(9)).await.refused(409, "version_conflict");
    assert_eq!(put(service(1)).await.ok()["version"], 2);
    assert_eq!(desk.page().await["how_to_pay"], "Pay at the office.");
    let plan = json!({"kind": "plan", "name": "small", "questions": 1, "currency": "QAR",
                      "price_1": "1.00", "price_6": null, "price_12": null, "offered": false,
                      "position": 0});
    let add = |body: Value| {
        write(
            &desk.router,
            Method::POST,
            "/api/console/ai/plans",
            body,
            &desk.operator,
        )
    };
    assert_eq!(
        add(plan.clone()).await.status,
        StatusCode::CONFLICT,
        "same name"
    );
    for bad in [
        json!({"name": "A", "offered": true, "price_1": null}),
        json!({"name": "A", "kind": "extra", "price_6": "2.00"}),
        json!({"name": " "}),
        json!({"name": "A", "questions": 0}),
    ] {
        let mut body = plan.clone();
        body.as_object_mut()
            .unwrap()
            .extend(bad.as_object().unwrap().clone());
        assert_eq!(add(body).await.status, StatusCode::BAD_REQUEST, "{bad}");
    }

    // Another operator role reads and changes nothing.
    sqlx::query("UPDATE kawave_control.console_operators SET role = 'support'")
        .execute(&desk.control)
        .await
        .unwrap();
    desk.overview().await;
    desk.shop_ai().await;
    assert_eq!(
        desk.pay(desk.payment(&desk.plan, 1, "now")).await.status,
        StatusCode::FORBIDDEN
    );
    assert_eq!(put(service(2)).await.status, StatusCode::FORBIDDEN);
    sqlx::query("UPDATE kawave_control.console_operators SET role = 'super_admin'")
        .execute(&desk.control)
        .await
        .unwrap();
    // A change needs the code again.
    sqlx::query(
        "UPDATE kawave_control.console_sessions SET stepped_up_at = now() - interval '1 hour'",
    )
    .execute(&desk.control)
    .await
    .unwrap();
    let reply = desk.pay(desk.payment(&desk.plan, 1, "now")).await;
    assert!(reply.status.is_client_error());
    sqlx::query("UPDATE kawave_control.console_sessions SET stepped_up_at = now()")
        .execute(&desk.control)
        .await
        .unwrap();

    let first = desk.pay(desk.payment(&desk.plan, 1, "now")).await.ok();
    let next = desk
        .pay(desk.payment(&desk.plan, 1, "after_current"))
        .await
        .ok();

    // Closing the shop.
    let key = crate::ai::SecretKey::parse(OTHER_KEY).unwrap();
    let sealed = keys::seal(
        &desk.state.ai,
        &desk.shop,
        crate::ai::Provider::OpenAi,
        &key,
    )
    .unwrap()
    .unwrap();
    let mut conn = desk.control.acquire().await.unwrap();
    keys::store(
        &mut conn,
        &desk.shop,
        crate::ai::Provider::OpenAi,
        &sealed,
        "wxyz",
        "owner",
    )
    .await
    .unwrap();
    drop(conn);
    set_payer(&desk.control, &desk.shop, "own_key").await;
    assert_eq!(desk.overview().await["shops"][0]["status"], "own_key");
    call(
        &desk.router,
        Method::POST,
        "/api/ai/requests",
        json!({"plan_id": desk.plan, "months": 1, "idempotency_key": "ask-1"}),
        Some(&desk.owner),
    )
    .await
    .ok();
    let base = format!("/api/console/shops/{}", desk.shop);
    for (path, body) in [
        ("suspend", json!({})),
        ("close", json!({"confirm_name": "Plan Shop"})),
    ] {
        write(
            &desk.router,
            Method::POST,
            &format!("{base}/{path}"),
            body,
            &desk.operator,
        )
        .await
        .ok();
    }
    assert_eq!(
        count(&desk.control, "SELECT count(*) FROM kawave_control.ai_keys").await,
        0
    );
    let shop = desk.shop_ai().await;
    assert_eq!(
        (&shop["payer"], &shop["request"]),
        (&json!("off"), &Value::Null)
    );
    assert_eq!(
        desk.pay(desk.payment(&desk.plan, 1, "now")).await.status,
        StatusCode::CONFLICT
    );
    // A payment of a closed shop is still corrected.
    let reversed = desk.reverse(first["payment_id"].as_str().unwrap()).await;
    assert_eq!(
        reversed.ok()["moved"][0]["payment_id"],
        next["payment_id"],
        "in the shop's own time"
    );
}

async fn subjects(desk: &Desk) -> Vec<String> {
    sqlx::query_scalar(
        "SELECT purpose FROM kawave_control.email_outbox WHERE purpose LIKE 'ai\\_%'
         ORDER BY created_at, purpose",
    )
    .fetch_all(&desk.control)
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn owners_are_told_once_and_only_while_email_is_on() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let mut spool = None;
    let desk = desk(&db, |state| spool = Some(with_mail(state))).await;
    let mut silent = desk.state.clone();
    silent.lifecycle.email_error = Some("off for this test".into());
    let paid = desk.pay(desk.payment(&desk.plan, 1, "now")).await.ok();
    let payment = paid["payment_id"].as_str().unwrap();
    let lease = shop_lease(&desk.state, &desk.shop).await;

    assert_eq!(notices::send_due(&silent).await.unwrap(), 0);
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 1);
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 0);
    assert_eq!(subjects(&desk).await, ["ai_paid"]);

    // Eight of ten answered, then all ten; held ones are not told.
    let ask = |n: i32| {
        let (pool, ai) = (lease.pool().clone(), desk.state.ai.clone());
        async move {
            let person = format!("p{n}");
            let held = take(&pool, &ai, &person, &format!("c{n}"), &format!("q{n}"))
                .await
                .unwrap();
            (pool, held)
        }
    };
    for n in 0..7 {
        let (pool, held) = ask(n).await;
        assert!(finish(&pool, &held).await);
    }
    let (pool, eighth) = ask(7).await;
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 0);
    assert!(finish(&pool, &eighth).await);
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 1);
    for n in 8..10 {
        let (pool, held) = ask(n).await;
        assert!(finish(&pool, &held).await);
    }
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 1);
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 0);
    assert_eq!(
        subjects(&desk).await,
        ["ai_paid", "ai_used_80", "ai_used_100"]
    );

    // Near the end: one email, and the earlier one is not sent after it.
    let set_end = |days: i32| {
        let control = desk.control.clone();
        let payment = payment.to_string();
        async move {
            sqlx::query(
                "UPDATE kawave_control.ai_allowances
                 SET starts_at = now() - interval '40 days', ends_at = now() + make_interval(days => $2)
                 WHERE payment_id = $1",
            )
            .bind(payment)
            .bind(days)
            .execute(&control)
            .await
            .unwrap();
        }
    };
    set_end(2).await;
    assert_eq!(desk.page().await["plan"]["state"], "ending");
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 1);
    set_end(10).await;
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 0);
    set_end(-1).await;
    assert_eq!(desk.page().await["plan"]["state"], "ended");
    assert_eq!(
        stopped(take(lease.pool(), &desk.state.ai, "p", "c", "q").await).code,
        "ai_plan_ended"
    );
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 1);
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 0);

    // A key that stops, stays stopped, works and stops again: two emails.
    let key = crate::ai::SecretKey::parse(OTHER_KEY).unwrap();
    let provider = crate::ai::Provider::OpenAi;
    let sealed = keys::seal(&desk.state.ai, &desk.shop, provider, &key)
        .unwrap()
        .unwrap();
    let mut conn = desk.control.acquire().await.unwrap();
    keys::store(&mut conn, &desk.shop, provider, &sealed, "wxyz", "owner")
        .await
        .unwrap();
    set_payer(&desk.control, &desk.shop, "own_key").await;
    let key_id = keys::saved(&mut conn, &desk.shop)
        .await
        .unwrap()
        .unwrap()
        .key_id;
    for (status, told) in [
        ("refused", 1),
        ("no_credit", 0),
        ("ok", 0),
        ("no_credit", 1),
    ] {
        keys::mark(&mut conn, &key_id, status).await.unwrap();
        assert_eq!(
            notices::send_due(&desk.state).await.unwrap(),
            told,
            "{status}"
        );
    }
    assert_eq!(
        subjects(&desk).await,
        [
            "ai_paid",
            "ai_used_80",
            "ai_used_100",
            "ai_ends_3",
            "ai_ended",
            "ai_key_stopped",
            "ai_key_stopped",
        ]
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_reversal_tells_nobody_that_an_older_plan_ended() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let mut spool = None;
    let desk = desk(&db, |state| spool = Some(with_mail(state))).await;
    let first = desk.renew(1).await;
    let second = desk.renew(1).await;
    // The first ended a few days ago, and the second runs since.
    for payment in [&first, &second] {
        desk.shift(payment, "-34 days").await;
    }
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 2);
    desk.moved_by(&second).await;
    assert_eq!(desk.page().await["plan"]["state"], "ended");
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 0);
    assert_eq!(subjects(&desk).await, ["ai_paid", "ai_paid"]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn the_original_shop_has_only_an_own_key_and_a_missing_schema_has_no_ai() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let mut state = AppState::for_tests_with_url(DatabaseState::Configured(pool.clone()), &db.url);
    state.ai = Arc::new(AiConfig::for_tests(
        "http://127.0.0.1:9",
        Some(GOOD_KEY),
        true,
    ));
    let ai = state.ai.clone();
    let router = app(state);
    let password = "correct-horse-battery";
    bootstrap_owner(&pool, "first_owner", password)
        .await
        .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": "first_owner", "password": password}),
            None,
            true,
        ),
    )
    .await;
    let owner = cookies_from(&response);
    let put = |password: &str, version: i32| {
        call(
            &router,
            Method::PUT,
            "/api/ai/settings",
            json!({"payer": "kawave", "person_limit": null, "month_limit": null,
                   "expected_version": version, "current_password": password}),
            Some(&owner),
        )
    };
    // Nothing can be paid for it, so Kawave AI is not offered to it.
    let page = || call(&router, Method::GET, "/api/ai", Value::Null, Some(&owner));
    assert_eq!(
        page().await.ok()["available"],
        json!({"kawave": false, "own_key": true, "providers": ["openai", "deepseek"]})
    );
    assert!(put("not the password", 1).await.status.is_client_error());
    put(password, 1).await.refused(503, "ai_paused");
    call(
        &router,
        Method::POST,
        "/api/ai/requests",
        json!({"plan_id": "x", "months": 1, "idempotency_key": "key-00001"}),
        Some(&owner),
    )
    .await
    .refused(503, "ai_paused");
    give(&pool, "legacy-public", 5).await;
    assert_eq!(
        stopped(take(&pool, &ai, "p1", "c1", "q1").await).code,
        "ai_paused"
    );
    let low = || async {
        let mut conn = pool.acquire().await.unwrap();
        ledger::low_for(&mut conn, true).await.unwrap()
    };

    // A chat from before, with a question nobody answered at its end.
    sqlx::raw_sql(
        "INSERT INTO agents (id, name, colour, is_default, enabled, created_by_user_id, updated_by_user_id)
             SELECT 'old-agent', 'Helper', '#5e6ad2', TRUE, TRUE, id, id FROM users;
         INSERT INTO agent_chats (id, agent_id, user_id, title, message_count)
             SELECT 'old-chat', 'old-agent', id, 'Hello', 3 FROM users;
         INSERT INTO agent_messages (id, chat_id, sequence, role, text)
             VALUES ('old-message-1', 'old-chat', 1, 'user', 'Hello'),
                    ('old-message-2', 'old-chat', 2, 'assistant', 'Not yet.'),
                    ('old-message-3', 'old-chat', 3, 'user', 'And now?');",
    )
    .execute(&pool)
    .await
    .unwrap();
    let chat_opens = || async {
        let path = "/api/agent-chats/old-chat";
        let chat = call(&router, Method::GET, path, Value::Null, Some(&owner))
            .await
            .ok();
        assert_eq!(chat["messages"].as_array().unwrap().len(), 3);
        assert_eq!(chat["messages"][1]["lookups"], json!([]));
        assert_eq!(
            (&chat["answer"], &chat["low"]),
            (&Value::Null, &Value::Null)
        );
        let again = format!("{path}/answer/old-message-3/retry");
        call(&router, Method::POST, &again, json!({}), Some(&owner)).await
    };
    chat_opens().await.refused(503, "ai_paused");

    // A database without the AI tables: no AI, and every page still opens.
    for table in [
        "ai_notices",
        "ai_keys",
        "ai_usage",
        "ai_allowances",
        "ai_payments",
        "ai_requests",
        "ai_settings",
        "ai_plans",
        "ai_service",
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DROP TABLE kawave_control.{table}"
        )))
        .execute(&pool)
        .await
        .unwrap();
    }
    assert_eq!(
        stopped(take(&pool, &ai, "p1", "c1", "q2").await).code,
        "ai_off"
    );
    assert_eq!(state_of(&pool, "q1").await, None);
    assert_eq!(low().await, None);
    chat_opens().await.refused(409, "ai_off");
    let page = page().await.ok();
    assert_eq!(page["payer"], "off");
    assert_eq!(page["available"]["providers"], json!([]));
    assert_eq!(
        put(password, 1).await.status,
        StatusCode::SERVICE_UNAVAILABLE
    );

    sqlx::query("DROP SCHEMA kawave_control CASCADE")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        stopped(take(&pool, &ai, "p1", "c1", "q2").await).code,
        "ai_off"
    );
    assert_eq!(state_of(&pool, "q1").await, None);
    assert_eq!(low().await, None);
    chat_opens().await.refused(409, "ai_off");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn one_shops_requests_and_payments_are_out_of_anothers_reach() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let mut desk = desk(&db, |_| {}).await;
    let ask = || {
        call(
            &desk.router,
            Method::POST,
            "/api/ai/requests",
            json!({"plan_id": desk.plan, "months": 1, "idempotency_key": "ask-1"}),
            Some(&desk.owner),
        )
    };
    let paid = desk.pay(desk.payment(&desk.plan, 1, "now")).await.ok();
    let payment = paid["payment_id"].as_str().unwrap().to_string();
    let page = ask().await.ok();
    let request = page["request"]["id"].as_str().unwrap().to_string();

    let other = business(&desk.state, "Next Door").await;
    let other_owner = fixture(
        &desk.state,
        &other,
        "next@example.com",
        CanonicalRole::Admin,
    )
    .await
    .cookies;
    let theirs = call(
        &desk.router,
        Method::GET,
        "/api/ai",
        Value::Null,
        Some(&other_owner),
    )
    .await
    .ok();
    assert_eq!(
        (&theirs["payer"], &theirs["plan"], &theirs["request"]),
        (&json!("off"), &Value::Null, &Value::Null)
    );
    let reply = call(
        &desk.router,
        Method::POST,
        &format!("/api/ai/requests/{request}/cancel"),
        json!({}),
        Some(&other_owner),
    )
    .await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);

    // The Console names the shop in the path; another shop's ids do not fit.
    let first = std::mem::replace(&mut desk.shop, other);
    assert_eq!(desk.reverse(&payment).await.status, StatusCode::NOT_FOUND);
    let mut body = desk.payment(&desk.plan, 1, "now");
    body["request_id"] = json!(request);
    assert_eq!(desk.pay(body).await.status, StatusCode::CONFLICT);
    let shop = desk.shop_ai().await;
    assert_eq!(
        (&shop["payer"], &shop["payments"], &shop["allowances"]),
        (&json!("off"), &json!([]), &json!([]))
    );

    desk.shop = first;
    let page = desk.page().await;
    assert_eq!(page["request"]["id"], json!(request), "still open");
    assert_eq!(page["left"], 10, "still paid for");
}

/// Change how many AI questions the default plan (Starter) includes, as the
/// Console does.
async fn include(desk: &Desk, questions: i32) -> Reply {
    let plans = call(
        &desk.router,
        Method::GET,
        "/api/console/plans",
        Value::Null,
        Some(&desk.operator),
    )
    .await
    .ok();
    let starter = plans["plans"]
        .as_array()
        .unwrap()
        .iter()
        .find(|plan| plan["plan_id"] == "starter")
        .unwrap();
    let mut body = starter.clone();
    let fields = body.as_object_mut().unwrap();
    for read_only in ["plan_id", "version", "shop_count", "updated_at"] {
        fields.remove(read_only);
    }
    body["ai_questions_per_month"] = json!(questions);
    body["expected_version"] = starter["version"].clone();
    write(
        &desk.router,
        Method::PATCH,
        "/api/console/plans/starter",
        body,
        &desk.operator,
    )
    .await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_shop_plan_includes_questions_every_month() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let mut spool = None;
    let desk = desk(&db, |state| spool = Some(with_mail(state))).await;
    let ai = desk.state.ai.clone();
    run(
        &desk.control,
        "UPDATE kawave_control.business_plans SET plan_id = 'starter' WHERE business_id = $1",
        &desk.shop,
    )
    .await;
    let lease = shop_lease(&desk.state, &desk.shop).await;
    let pool = lease.pool();
    let answered = |n: i32| {
        let (pool, ai) = (pool.clone(), ai.clone());
        async move {
            let held = take(
                &pool,
                &ai,
                &format!("p{n}"),
                &format!("c{n}"),
                &format!("q{n}"),
            )
            .await?;
            assert!(finish(&pool, &held).await);
            Ok::<_, AppError>(())
        }
    };
    let ask_plan = |plan: &str, key: &str| {
        call(
            &desk.router,
            Method::POST,
            "/api/ai/requests",
            json!({"plan_id": plan, "months": 1, "idempotency_key": key}),
            Some(&desk.owner),
        )
    };

    // Nothing is included until an operator types a number, and the number
    // is always a number.
    let page = desk.page().await;
    assert_eq!(page["included"], Value::Null);
    assert_eq!(page["plans"].as_array().unwrap().len(), 2);
    assert_eq!(include(&desk, -1).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        include(&desk, 100_001).await.status,
        StatusCode::BAD_REQUEST
    );
    include(&desk, 5).await.ok();

    // The owner sees them, and nothing runs until the owner turns AI on.
    let page = desk.page().await;
    assert_eq!(page["payer"], "off");
    assert_eq!(page["included"]["questions"], 5);
    assert_eq!(page["included"]["used"], 0);
    assert_eq!(page["included"]["resets_at"], page["included"]["ends_at"]);
    assert_eq!(page["left"], 5);
    assert_eq!(page["extra"]["left"], 0);
    assert_eq!(page["plan"], Value::Null);
    let kinds: Vec<_> = page["plans"].as_array().unwrap().iter().collect();
    assert_eq!((kinds.len(), &kinds[0]["kind"]), (1, &json!("extra")));
    assert_eq!(
        ask_plan(&desk.plan, "plan-1").await.status,
        StatusCode::NOT_FOUND
    );
    ask_plan(&desk.pack, "pack-1").await.ok();
    assert_eq!(answered(0).await.unwrap_err().code, "ai_off");
    set_payer(&desk.control, &desk.shop, "kawave").await;

    // The first two of a month at once still make one month.
    let barrier = Arc::new(tokio::sync::Barrier::new(2));
    let both = [1, 2].map(|n| {
        let (asked, barrier) = (answered(n), barrier.clone());
        tokio::spawn(async move {
            barrier.wait().await;
            asked.await
        })
    });
    for one in both {
        one.await.unwrap().unwrap();
    }
    const MONTHS: &str =
        "SELECT count(*) FROM kawave_control.ai_allowances WHERE source = 'included'";
    assert_eq!(count(&desk.control, MONTHS).await, 1);
    let page = desk.page().await;
    assert_eq!(
        (&page["included"]["used"], &page["left"]),
        (&json!(2), &json!(3))
    );
    let shop = desk.shop_ai().await;
    assert_eq!(
        shop["included"],
        json!({"plan_name": "Starter", "questions": 5, "used": 2})
    );
    let row = desk.overview().await["shops"][0].clone();
    assert_eq!(row["status"], "waiting", "for the pack");
    call(
        &desk.router,
        Method::POST,
        &format!(
            "/api/ai/requests/{}/cancel",
            page["request"]["id"].as_str().unwrap()
        ),
        json!({}),
        Some(&desk.owner),
    )
    .await
    .ok();
    let row = desk.overview().await["shops"][0].clone();
    assert_eq!(row["status"], "included");
    assert_eq!((&row["left"], &row["questions"]), (&json!(3), &json!(5)));

    // Used up: the owner is told once, and reads when new ones start.
    for n in 3..6 {
        answered(n).await.unwrap();
    }
    let error = answered(6).await.unwrap_err();
    assert_eq!(error.code, "ai_limit_reached");
    let resets = serde_json::to_value(error.details).unwrap()["resets_at"].clone();
    assert_eq!(resets, desk.page().await["included"]["resets_at"]);
    assert_ne!(resets, Value::Null);
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 1);
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 0);
    assert_eq!(subjects(&desk).await, ["ai_used_100"]);

    // A gift goes on after them, and is kept for after them.
    give(&desk.control, &desk.shop, 1).await;
    answered(7).await.unwrap();
    assert_eq!(answered(8).await.unwrap_err().code, "ai_limit_reached");

    // More at once when the plan gives more; what was used stays used.
    include(&desk, 7).await.ok();
    assert_eq!(desk.page().await["included"]["used"], 5);
    answered(9).await.unwrap();
    assert_eq!(count(&desk.control, MONTHS).await, 1);

    // Fewer than were used, and none: nothing is left and nothing breaks.
    include(&desk, 2).await.ok();
    assert_eq!(desk.page().await["left"], 0);
    assert_eq!(answered(10).await.unwrap_err().code, "ai_limit_reached");
    assert_eq!(
        notices::send_due(&desk.state).await.unwrap(),
        1,
        "told anew, though no question was taken on the new number"
    );
    include(&desk, 3).await.ok();
    include(&desk, 0).await.ok();
    assert_eq!(notices::send_due(&desk.state).await.unwrap(), 0);
    let shop = desk.shop_ai().await;
    assert_eq!(shop["included"], Value::Null);
    assert!(
        shop["allowances"]
            .as_array()
            .unwrap()
            .iter()
            .all(|one| one["source"] != "included")
    );
    let page = desk.page().await;
    assert_eq!(
        (&page["included"], &page["left"]),
        (&Value::Null, &json!(0))
    );
    run(
        &desk.control,
        "DELETE FROM kawave_control.ai_usage WHERE business_id = $1 AND question_id = 'q7'",
        &desk.shop,
    )
    .await;
    run(
        &desk.control,
        "DELETE FROM kawave_control.ai_allowances WHERE business_id = $1 AND source = 'gift'",
        &desk.shop,
    )
    .await;
    assert_eq!(
        answered(11).await.unwrap_err().code,
        "ai_no_plan",
        "no AI plan ended: there never was one"
    );

    // A month that moved a little with the shop's time zone is the same
    // month; the next month starts full.
    include(&desk, 7).await.ok();
    run(
        &desk.control,
        "UPDATE kawave_control.ai_allowances
         SET starts_at = starts_at - interval '9 hours', ends_at = ends_at - interval '9 hours'
         WHERE business_id = $1 AND source = 'included'",
        &desk.shop,
    )
    .await;
    assert_eq!(desk.page().await["included"]["used"], 6);
    run(
        &desk.control,
        "UPDATE kawave_control.ai_allowances
         SET starts_at = starts_at - interval '1 month', ends_at = ends_at - interval '1 month'
         WHERE business_id = $1 AND source = 'included'",
        &desk.shop,
    )
    .await;
    assert_eq!(desk.page().await["included"]["used"], 0);
    answered(12).await.unwrap();
    assert_eq!(count(&desk.control, MONTHS).await, 2);

    // An AI plan paid for adds to them and ends without a word.
    let paid = desk.pay(desk.payment(&desk.plan, 1, "now")).await.ok();
    assert_eq!(desk.page().await["left"], 6 + 10);
    desk.shift(&paid, "-40 days").await;
    answered(13).await.unwrap();
    notices::send_due(&desk.state).await.unwrap();
    assert!(!subjects(&desk).await.contains(&"ai_ended".to_string()));

    // A trial that ends before the month does, with none in the plan after
    // it: no new questions are promised, and they stop with the trial.
    let trial = write(
        &desk.router,
        Method::POST,
        "/api/console/plans",
        json!({"name": "Growth", "max_members": null, "max_owners": null,
               "max_accountants": null, "max_cashiers": null, "max_locations": null,
               "max_products": null, "max_document_emails_per_day": null,
               "ai_questions_per_month": 9, "features": [], "is_default": false}),
        &desk.operator,
    )
    .await
    .ok();
    include(&desk, 0).await.ok();
    sqlx::query(
        "INSERT INTO kawave_control.business_plans (business_id, plan_id, trial_ends_at)
         VALUES ($1, $2, clock_timestamp() + interval '1 second')
         ON CONFLICT (business_id) DO UPDATE
         SET plan_id = EXCLUDED.plan_id, trial_ends_at = EXCLUDED.trial_ends_at",
    )
    .bind(&desk.shop)
    .bind(trial["plan_id"].as_str().unwrap())
    .execute(&desk.control)
    .await
    .unwrap();
    let page = desk.page().await;
    assert_eq!(page["included"]["questions"], 9);
    assert_eq!(page["included"]["plan_name"], "Growth");
    assert_eq!(page["included"]["resets_at"], Value::Null);
    tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
    assert_eq!(desk.page().await["included"], Value::Null);
    assert_eq!(answered(14).await.unwrap_err().code, "ai_plan_ended");

    // The shop's own key works on a plan that includes none, with no number
    // from Kawave.
    let key = crate::ai::SecretKey::parse(OTHER_KEY).unwrap();
    let provider = crate::ai::Provider::OpenAi;
    let sealed = keys::seal(&ai, &desk.shop, provider, &key)
        .unwrap()
        .unwrap();
    let mut conn = desk.control.acquire().await.unwrap();
    keys::store(&mut conn, &desk.shop, provider, &sealed, "wxyz", "owner")
        .await
        .unwrap();
    set_payer(&desk.control, &desk.shop, "own_key").await;
    for n in 20..32 {
        answered(n).await.unwrap();
    }
}

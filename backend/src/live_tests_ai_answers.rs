//! Questions and their answers (`docs/specs/ai.md`). Ignored tests own
//! disposable databases. The AI is a stand-in on a loopback address that
//! speaks both providers' streams and keeps every request, so a test can
//! search what really left the server.
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::{Connection, PgPool};
use tokio::sync::Semaphore;

use crate::ai::AiConfig;
use crate::domain::purchase::post_purchase;
use crate::domain::reorder::{ReorderPolicyWrite, upsert_policy};
use crate::domain::sale::post_sale_authorized_dated;
use crate::domain::transaction_date::DateInput;
use crate::live_tests_ai::{GOOD_KEY, call, count, give, run, set_payer, shop_lease};
use crate::live_tests_business_access::{Fixture, PASSWORD, business, fixture};
use crate::live_tests_console::console_state;
use crate::tenancy::{CanonicalRole, RegisteredBusinessLease};
use crate::test_support::{LIVE_DB, OwnedTestPostgres, SessionCookies, get_authed, send};
use crate::{AppState, app};

const SHOP_NAME: &str = "Corniche Phones";
const MARYAM: &str = "Maryam Al-Thani";
const ABDULLAH: &str = "محمد عبد الله";
const SUPPLIER: &str = "Gulf Traders";
const CUT_SHORT: &str = "This answer was cut short, so something may be missing.";
const CUT_SHORT_ARABIC: &str = "توقفت هذه الإجابة قبل نهايتها، وقد ينقصها شيء.";

enum Step {
    Text(&'static str),
    Long(usize),
    Call(&'static str, Value),
    /// Waits until the test opens the gate once.
    Gate,
    Silence,
    Cut,
    /// The provider ends the turn here, for this reason.
    Ends(&'static str),
}
use Step::{Call, Cut, Ends, Gate, Long, Silence, Text};

enum Turn {
    Say(Vec<Step>),
    Fail(u16, &'static str),
    /// Sent as it is.
    Plain(u16, &'static str),
}
use Turn::{Fail, Plain, Say};

/// Plays one turn for each request, in order, and then says "Ready.".
#[derive(Clone)]
struct StandIn {
    turns: Arc<Mutex<VecDeque<Turn>>>,
    asked: Arc<Mutex<Vec<(String, Value)>>>,
    gate: Arc<Semaphore>,
}

impl StandIn {
    async fn start() -> (Self, String) {
        let stand_in = Self {
            turns: Arc::default(),
            asked: Arc::default(),
            gate: Arc::new(Semaphore::new(0)),
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let router = Router::new().fallback(play).with_state(stand_in.clone());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        (stand_in, base)
    }

    fn plays(&self, turns: Vec<Turn>) {
        let mut left = self.turns.lock().unwrap();
        assert!(left.is_empty(), "the last answer did not play every turn");
        left.extend(turns);
    }

    async fn until_asked(&self, times: usize) {
        for _ in 0..200 {
            if self.asked.lock().unwrap().len() >= times {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("not asked {times} times");
    }

    /// Every request since the last look.
    fn asked(&self) -> Vec<(String, Value)> {
        assert!(self.turns.lock().unwrap().is_empty(), "not every turn");
        std::mem::take(&mut *self.asked.lock().unwrap())
    }
}

enum Piece {
    Send(String),
    Gate,
    Silence,
    Cut,
}

async fn play(State(stand_in): State<StandIn>, uri: Uri, Json(body): Json<Value>) -> Response {
    let responses = uri.path() == "/v1/responses";
    if body["stream"] != json!(true) {
        // A key being tried.
        return Json(if responses {
            json!({"id": "r", "object": "response", "created_at": 1, "status": "completed",
                   "model": "stand-in", "output": [message("ready")],
                   "usage": {"input_tokens": 5, "output_tokens": 1, "total_tokens": 6}})
        } else {
            json!({"id": "c", "object": "chat.completion", "created": 1, "model": "stand-in",
                   "choices": [{"index": 0, "finish_reason": "stop",
                                "message": {"role": "assistant", "content": "ready"}}],
                   "usage": {"prompt_tokens": 5, "completion_tokens": 1, "total_tokens": 6}})
        })
        .into_response();
    }
    let round = {
        let mut asked = stand_in.asked.lock().unwrap();
        asked.push((uri.path().to_owned(), body));
        asked.len()
    };
    let turn = stand_in.turns.lock().unwrap().pop_front();
    let steps = match turn.unwrap_or(Say(vec![Text("Ready.")])) {
        Say(steps) => steps,
        Fail(status, code) => {
            return (
                StatusCode::from_u16(status).unwrap(),
                Json(json!({"error": {"message": "not for people", "code": code}})),
            )
                .into_response();
        }
        Plain(status, body) => {
            return (
                StatusCode::from_u16(status).unwrap(),
                [("content-type", "text/event-stream")],
                body,
            )
                .into_response();
        }
    };
    let pieces = if responses {
        responses_pieces(steps, round)
    } else {
        chat_pieces(steps, round)
    };
    let stream = futures_util::stream::unfold(
        (VecDeque::from(pieces), stand_in.gate),
        |(mut pieces, gate)| async move {
            loop {
                match pieces.pop_front()? {
                    Piece::Send(text) => return Some((Ok(Bytes::from(text)), (pieces, gate))),
                    Piece::Gate => gate.acquire().await.unwrap().forget(),
                    Piece::Silence => std::future::pending().await,
                    Piece::Cut => {
                        return Some((Err(std::io::Error::other("cut")), (VecDeque::new(), gate)));
                    }
                }
            }
        },
    );
    (
        [("content-type", "text/event-stream")],
        Body::from_stream(stream),
    )
        .into_response()
}

fn message(text: &str) -> Value {
    json!({"type": "message", "id": "msg_1", "role": "assistant", "status": "completed",
           "content": [{"type": "output_text", "text": text, "annotations": []}]})
}

fn written(step: &Step) -> Option<String> {
    match step {
        Text(text) => Some((*text).to_owned()),
        Long(characters) => Some("ن".repeat(*characters)),
        _ => None,
    }
}

fn ending(steps: &[Step]) -> Option<&'static str> {
    steps.iter().find_map(|step| match step {
        Ends(reason) => Some(*reason),
        _ => None,
    })
}

fn responses_pieces(steps: Vec<Step>, round: usize) -> Vec<Piece> {
    let event = |value: Value| {
        Piece::Send(format!(
            "event: {}\ndata: {value}\n\n",
            value["type"].as_str().unwrap()
        ))
    };
    let response = |status: &str, output: Value| {
        json!({"id": format!("resp_{round}"), "object": "response", "created_at": 1,
               "status": status, "model": "stand-in", "output": output,
               "usage": {"input_tokens": 1000, "input_tokens_details": {"cached_tokens": 400},
                         "output_tokens": 100, "output_tokens_details": {"reasoning_tokens": 20},
                         "total_tokens": 1100}})
    };
    let mut pieces = vec![event(
        json!({"type": "response.created", "response": response("in_progress", json!([]))}),
    )];
    let (mut output, mut text) = (Vec::new(), String::new());
    for (at, step) in steps.iter().enumerate() {
        if let Some(more) = written(step) {
            if text.is_empty() {
                pieces.push(event(
                    json!({"type": "response.output_item.added", "output_index": 0,
                           "item": {"type": "message", "id": "msg_1", "role": "assistant",
                                    "status": "in_progress", "content": []}}),
                ));
                pieces.push(event(
                    json!({"type": "response.content_part.added", "item_id": "msg_1",
                           "output_index": 0, "content_index": 0,
                           "part": {"type": "output_text", "text": "", "annotations": []}}),
                ));
            }
            text.push_str(&more);
            pieces.push(event(
                json!({"type": "response.output_text.delta", "item_id": "msg_1",
                       "output_index": 0, "content_index": 0, "delta": more}),
            ));
            continue;
        }
        match step {
            Call(name, arguments) => {
                if !text.is_empty() && output.is_empty() {
                    output.push(message(&text));
                    pieces.push(event(
                        json!({"type": "response.output_item.done", "output_index": 0,
                               "item": message(&text)}),
                    ));
                }
                let (id, call_id) = (format!("fc_{round}_{at}"), format!("call_{round}_{at}"));
                let index = output.len();
                let item = |arguments: &str, status: &str| {
                    json!({"type": "function_call", "id": id, "call_id": call_id, "name": name,
                           "arguments": arguments, "status": status})
                };
                let arguments = arguments.to_string();
                pieces.push(event(
                    json!({"type": "response.output_item.added", "output_index": index,
                           "item": item("", "in_progress")}),
                ));
                pieces.push(event(
                    json!({"type": "response.function_call_arguments.delta", "item_id": id,
                           "output_index": index, "delta": arguments}),
                ));
                let done = item(&arguments, "completed");
                pieces.push(event(
                    json!({"type": "response.output_item.done", "output_index": index,
                           "item": done}),
                ));
                output.push(done);
            }
            Gate => pieces.push(Piece::Gate),
            Silence => pieces.push(Piece::Silence),
            Cut => pieces.push(Piece::Cut),
            Text(_) | Long(_) | Ends(_) => {}
        }
    }
    if !text.is_empty() && output.is_empty() {
        output.push(message(&text));
        pieces.push(event(
            json!({"type": "response.output_item.done", "output_index": 0, "item": message(&text)}),
        ));
    }
    pieces.push(event(match ending(&steps) {
        None => {
            json!({"type": "response.completed", "response": response("completed", json!(output))})
        }
        Some(reason) => {
            let mut response = response("incomplete", json!(output));
            let reason = match reason {
                "length" => "max_output_tokens",
                other => other,
            };
            response["incomplete_details"] = json!({"reason": reason});
            json!({"type": "response.incomplete", "response": response})
        }
    }));
    pieces
}

fn chat_pieces(steps: Vec<Step>, round: usize) -> Vec<Piece> {
    let chunk = |choices: Value, usage: Value| {
        Piece::Send(format!(
            "data: {}\n\n",
            json!({"id": "c", "object": "chat.completion.chunk", "created": 1,
                   "model": "stand-in", "choices": choices, "usage": usage})
        ))
    };
    let delta = |delta: Value, reason: Value| {
        chunk(
            json!([{"index": 0, "delta": delta, "finish_reason": reason}]),
            Value::Null,
        )
    };
    let mut pieces = vec![delta(json!({"role": "assistant"}), Value::Null)];
    let mut calls = 0;
    for step in &steps {
        if let Some(more) = written(step) {
            pieces.push(delta(json!({"content": more}), Value::Null));
            continue;
        }
        match step {
            Call(name, arguments) => {
                pieces.push(delta(
                    json!({"tool_calls": [{"index": calls, "id": format!("call_{round}_{calls}"),
                           "type": "function",
                           "function": {"name": name, "arguments": arguments.to_string()}}]}),
                    Value::Null,
                ));
                calls += 1;
            }
            Gate => pieces.push(Piece::Gate),
            Silence => pieces.push(Piece::Silence),
            Cut => pieces.push(Piece::Cut),
            Text(_) | Long(_) | Ends(_) => {}
        }
    }
    let reason = ending(&steps).unwrap_or(if calls == 0 { "stop" } else { "tool_calls" });
    pieces.push(delta(json!({}), json!(reason)));
    pieces.push(chunk(
        json!([]),
        json!({"prompt_tokens": 1000, "completion_tokens": 100, "total_tokens": 1100}),
    ));
    pieces.push(Piece::Send("data: [DONE]\n\n".into()));
    pieces
}

/// One open answer stream.
struct Listening {
    body: Body,
    unread: String,
}

impl Listening {
    async fn next(&mut self) -> Option<(String, Value)> {
        loop {
            if let Some((block, rest)) = self.unread.split_once("\n\n") {
                let (block, rest) = (block.to_owned(), rest.to_owned());
                self.unread = rest;
                let field = |name: &str| {
                    block
                        .lines()
                        .find_map(|line| line.strip_prefix(name).map(str::trim))
                };
                // Anything else is the comment that keeps the line open.
                if let (Some(event), Some(data)) = (field("event:"), field("data:")) {
                    return Some((event.to_owned(), serde_json::from_str(data).unwrap()));
                }
                continue;
            }
            let frame = tokio::time::timeout(Duration::from_secs(20), self.body.frame())
                .await
                .expect("an event within 20 seconds")?;
            let data = frame.unwrap().into_data().unwrap();
            self.unread.push_str(std::str::from_utf8(&data).unwrap());
        }
    }

    async fn rest(mut self) -> Vec<(String, Value)> {
        let mut events = Vec::new();
        while let Some(event) = self.next().await {
            events.push(event);
        }
        events
    }
}

/// Every text event joined.
fn told(events: &[(String, Value)]) -> String {
    events
        .iter()
        .filter(|(event, _)| event == "text")
        .map(|(_, data)| data["text"].as_str().unwrap())
        .collect()
}

/// The saved answer. A reader who came after the end gets only this.
#[track_caller]
fn said(events: &[(String, Value)]) -> &str {
    let (event, data) = events.last().unwrap();
    assert_eq!(event, "done", "{data}");
    data["message"]["text"].as_str().unwrap()
}

#[track_caller]
fn failed(events: &[(String, Value)], code: &str) {
    let (event, data) = events.last().unwrap();
    assert_eq!((event.as_str(), &data["code"]), ("failed", &json!(code)));
}

struct Room {
    state: AppState,
    control: PgPool,
    router: Router,
    ai: StandIn,
    shop: String,
    lease: RegisteredBusinessLease,
    owner: Fixture,
    agent: String,
}

/// A shop on Kawave AI with 100 questions and one agent that may read
/// everything.
async fn room(db: &OwnedTestPostgres, limit: Duration) -> Room {
    let (mut state, control) = console_state(db).await;
    let (ai, base) = StandIn::start().await;
    let mut config = AiConfig::for_tests(&base, Some(GOOD_KEY), true);
    config.answer_limit = limit;
    state.ai = Arc::new(config);
    let shop = business(&state, SHOP_NAME).await;
    let owner = fixture(&state, &shop, "owner@example.com", CanonicalRole::Admin).await;
    give(&control, &shop, 100).await;
    let router = app(state.clone());
    let agent = agent(&router, &owner.cookies, "").await;
    Room {
        lease: shop_lease(&state, &shop).await,
        state,
        control,
        router,
        ai,
        shop,
        owner,
        agent,
    }
}

async fn agent(router: &Router, owner: &SessionCookies, instructions: &str) -> String {
    let body = json!({
        "name": "Shop helper", "job": "Answers shop questions", "colour": "#5e6ad2",
        "model": "balanced", "tone": "friendly", "instructions": instructions,
        "can_read": ["sales", "stock", "purchases", "money"], "always_know": "",
        "idempotency_key": "agent-1"
    });
    let made = call(router, Method::POST, "/api/agents", body, Some(owner)).await;
    made.ok()["id"].as_str().unwrap().to_owned()
}

/// A chat and its question, by id.
struct Asked {
    chat: String,
    question: String,
    body: Value,
}

impl Asked {
    fn of(body: Value) -> Self {
        assert_eq!(body["answer"]["state"], "writing", "{body}");
        Self {
            chat: body["chat"]["id"].as_str().unwrap().into(),
            question: body["answer"]["question_id"].as_str().unwrap().into(),
            body,
        }
    }

    fn path(&self, rest: &str) -> String {
        format!(
            "/api/agent-chats/{}/answer/{}{rest}",
            self.chat, self.question
        )
    }
}

impl Room {
    fn pool(&self) -> &PgPool {
        self.lease.pool()
    }

    async fn post(
        &self,
        path: &str,
        body: Value,
        who: &SessionCookies,
    ) -> crate::live_tests_ai::Reply {
        call(&self.router, Method::POST, path, body, Some(who)).await
    }

    async fn get(&self, path: &str, who: &SessionCookies) -> Value {
        call(&self.router, Method::GET, path, Value::Null, Some(who))
            .await
            .ok()
    }

    fn first(&self, text: &str) -> Value {
        json!({"agent_id": self.agent, "text": text,
               "idempotency_key": uuid::Uuid::new_v4().to_string()})
    }

    async fn ask(&self, text: &str, who: &SessionCookies) -> Asked {
        let reply = self.post("/api/agent-chats", self.first(text), who).await;
        assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
        Asked::of(reply.body)
    }

    async fn ask_more(&self, chat: &str, text: &str, who: &SessionCookies) -> Asked {
        let body = json!({"text": text, "idempotency_key": uuid::Uuid::new_v4().to_string()});
        let path = format!("/api/agent-chats/{chat}/messages");
        Asked::of(self.post(&path, body, who).await.ok())
    }

    async fn listen(&self, asked: &Asked, who: &SessionCookies) -> Listening {
        let response = get_authed(self.router.clone(), &asked.path(""), who).await;
        assert_eq!(response.status(), StatusCode::OK);
        let cache = response.headers()["cache-control"].to_str().unwrap();
        assert_eq!(cache, "no-cache, no-transform");
        let mut listening = Listening {
            body: response.into_body(),
            unread: String::new(),
        };
        assert_eq!(listening.next().await.unwrap().0, "ready");
        listening
    }

    async fn events(&self, asked: &Asked, who: &SessionCookies) -> Vec<(String, Value)> {
        self.listen(asked, who).await.rest().await
    }

    /// The owner asks in a new chat and reads the answer from its first word
    /// to its end.
    async fn whole(&self, text: &str, mut turns: Vec<Turn>) -> (Asked, Vec<(String, Value)>) {
        let waits = match turns.first_mut() {
            Some(Say(steps)) => {
                steps.insert(0, Gate);
                1
            }
            _ => 0,
        };
        self.ai.plays(turns);
        let asked = self.ask(text, &self.owner.cookies).await;
        let listening = self.listen(&asked, &self.owner.cookies).await;
        self.ai.gate.add_permits(waits);
        (asked, listening.rest().await)
    }

    async fn answered(&self) -> i64 {
        count(
            &self.control,
            "SELECT count(*) FROM kawave_control.ai_usage WHERE status = 'answered'",
        )
        .await
    }

    /// Nothing is left behind once every answer is over.
    async fn assert_quiet(&self) {
        for _ in 0..50 {
            if self.state.answers.count() == 0 && self.state.ai.slots.available_permits() == 8 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(self.state.answers.count(), 0);
        assert_eq!(self.state.ai.slots.available_permits(), 8);
        let held = "SELECT count(*) FROM kawave_control.ai_usage WHERE status = 'held'";
        assert_eq!(count(&self.control, held).await, 0);
    }

    /// Two customers who owe, a supplier who is owed, sales today and 30
    /// days ago, and one item under its reorder level.
    async fn seed(&self) {
        let pool = self.pool();
        let actor = self.owner.user.id.as_str();
        sqlx::raw_sql(
            "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status)
                 VALUES('ask-period','Ask','1900-01-01','2200-12-31','open');
             INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active,phone,email,customer_payment_terms_days)
                 VALUES('ask-maryam','Maryam Al-Thani',TRUE,FALSE,TRUE,'+974 5555 1234','maryam@example.com',7),
                       ('ask-abdullah','محمد عبد الله',TRUE,FALSE,TRUE,'+974 6666 7777','',7),
                       ('ask-gulf','Gulf Traders',FALSE,TRUE,TRUE,'+974 4444 8888','sales@gulf.example',NULL);
             INSERT INTO services(id,name,is_active,base_selling_price)
                 VALUES('ask-service','Screen repair',TRUE,100.00);
             INSERT INTO catalog_base_units(id,name,symbol) VALUES('ask-unit','Ask pieces','apc');
             INSERT INTO products(id,name,is_active) VALUES('ask-product','Clear case',TRUE);",
        )
        .execute(pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO variants(id,product_id,sku,name,tracking_mode,condition_default,is_active,base_unit_id)
             VALUES('ask-variant','ask-product','CASE-1','Blue','quantity','new',TRUE,'ask-unit')",
        )
        .execute(pool)
        .await
        .unwrap();
        let today: chrono::NaiveDate = sqlx::query_scalar(
            "SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date",
        )
        .fetch_one(pool)
        .await
        .unwrap();
        for (key, party, price, days) in [
            ("ask-old", "ask-maryam", "120.50", 30),
            ("ask-arabic", "ask-abdullah", "75.25", 3),
            ("ask-new", "ask-maryam", "30.00", 0),
        ] {
            let sale = serde_json::from_value(json!({
                "idempotency_key": key, "period_id": "ask-period", "party_id": party,
                "lines": [{"kind": "service", "service_id": "ask-service", "quantity": "1",
                           "unit_price": price}],
                "settlements": [{"method": "on_account", "amount": price}],
            }))
            .unwrap();
            let date = DateInput {
                transaction_date: Some(today - chrono::Duration::days(days)),
                backdate_reason: (days > 0).then(|| "Recorded late".into()),
            };
            post_sale_authorized_dated(pool, actor, true, false, sale, date)
                .await
                .unwrap();
        }
        let purchase = serde_json::from_value(json!({
            "idempotency_key": "ask-purchase", "period_id": "ask-period", "party_id": "ask-gulf",
            "source": "supplier", "devices": null,
            "accessories": [{"variant_id": "ask-variant", "quantity": "2", "unit_cost": "5.00"}],
            "settlements": [{"method": "on_account", "amount": "10.00"}],
        }))
        .unwrap();
        post_purchase(pool, actor, purchase).await.unwrap();
        let rule = ReorderPolicyWrite {
            reorder_point: "5".into(),
            target_quantity: "12".into(),
            preferred_supplier_id: Some("ask-gulf".into()),
        };
        upsert_policy(pool, actor, "ask-variant", rule)
            .await
            .unwrap();
    }

    /// Nothing that names a person, the shop or its staff left the server.
    fn assert_private(&self, asked: &[(String, Value)]) {
        let staff = self.owner.user.id.as_str();
        for (_, body) in asked {
            let body = body.to_string();
            for private in [
                "Maryam",
                "Thani",
                "maryam",
                "محمد",
                "Gulf",
                "5555",
                "6666",
                "4444",
                "example.com",
                "gulf.example",
                "Corniche",
                "owner@",
                "ask-",
                &self.shop,
                staff,
                GOOD_KEY,
            ] {
                assert!(!body.contains(private), "{private} in {body}");
            }
        }
    }
}

/// What each look-up gave the AI, in the order the AI reads it.
fn results(body: &Value) -> Vec<Value> {
    let text = |value: &Value| match value {
        Value::String(text) => serde_json::from_str(text).unwrap(),
        Value::Array(parts) => serde_json::from_str(parts[0]["text"].as_str().unwrap()).unwrap(),
        other => other.clone(),
    };
    let responses = body["input"].as_array().into_iter().flatten();
    let chat = body["messages"].as_array().into_iter().flatten();
    responses
        .filter(|item| item["type"] == "function_call_output")
        .map(|item| text(&item["output"]))
        .chain(
            chat.filter(|item| item["role"] == "tool")
                .map(|item| text(&item["content"])),
        )
        .collect()
}

fn tools(body: &Value) -> Vec<String> {
    body["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|tool| {
            let name = tool["name"].as_str().or(tool["function"]["name"].as_str());
            name.unwrap().to_owned()
        })
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn an_answer_reads_the_screens_figures_and_sends_no_names() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let room = room(&db, Duration::from_secs(60)).await;
    room.seed().await;
    let me = &room.owner.cookies;
    let instructions =
        "Ring +974 4444 8888 at Gulf Traders about orders. Write to sales@gulf.example.";
    let (version, path) = (json!(1), format!("/api/agents/{}/update", room.agent));
    room.post(
        &path,
        json!({"instructions": instructions, "expected_version": version}),
        me,
    )
    .await
    .ok();

    let question = "How much does maryam al-thani (+974 5555 1234, maryam@example.com) owe? And محمد عبد الله?";
    let (asked, events) = room
        .whole(
            question,
            vec![
                Say(vec![
                    Text("Let me look."),
                    Call("who_owes", json!({})),
                    Call("sales_today", json!({})),
                ]),
                Say(vec![
                    Call("who_owes", json!({"name": "[[C1]]", "overdue_only": true})),
                    Call("what_we_owe", json!({})),
                    Call("low_stock", json!({})),
                    Call("sales_by_day", json!({})),
                ]),
                Say(vec![
                    Text("["),
                    Text("[C"),
                    Text("1]] owes 150.50. [[C2]"),
                    Text("] owes 75.25. [[S1]] is owed 10.00; [[C9"),
                    Text("9]] and C1 are codes."),
                ]),
            ],
        )
        .await;

    // The look-ups show as running and done, in pairs, and no text piece
    // holds part of a code.
    let seen: Vec<(String, String, String)> = events
        .iter()
        .filter(|(event, _)| event == "lookup")
        .map(|(_, data)| {
            let field = |name: &str| data[name].as_str().unwrap().to_owned();
            (field("id"), field("name"), field("state"))
        })
        .collect();
    let order = [
        "who_owes",
        "sales_today",
        "who_owes",
        "what_we_owe",
        "low_stock",
        "sales_by_day",
    ];
    for (at, name) in order.iter().enumerate() {
        for state in ["running", "done"] {
            let wanted = ((at + 1).to_string(), (*name).to_owned(), state.to_owned());
            assert_eq!(
                seen.iter().filter(|one| **one == wanted).count(),
                1,
                "{wanted:?} in {seen:?}"
            );
        }
    }
    for (event, data) in &events {
        assert!(
            event != "text" || !data["text"].as_str().unwrap().contains(['[', ']']),
            "{data}"
        );
    }
    let answer = format!(
        "Let me look.\n\n{MARYAM} owes 150.50. {ABDULLAH} owes 75.25. {SUPPLIER} is owed 10.00; C99 and C1 are codes."
    );
    let (event, done) = events.last().unwrap();
    assert_eq!(event, "done");
    assert_eq!(told(&events), answer);
    assert_eq!(done["message"]["text"], json!(answer));
    assert_eq!(done["low"], Value::Null);
    assert_eq!(done["chat"]["message_count"], 2);
    let names = json!([
        "who_owes",
        "sales_today",
        "what_we_owe",
        "low_stock",
        "sales_by_day"
    ]);
    assert_eq!(done["message"]["lookups"], names);
    let opened = room
        .get(&format!("/api/agent-chats/{}", asked.chat), me)
        .await;
    assert_eq!(opened["messages"][1], done["message"]);
    assert_eq!(opened["messages"][0]["text"], json!(question));
    assert!(opened["messages"][0].get("lookups").is_none());
    assert_eq!(opened["answer"], Value::Null);

    // What left the server.
    let sent = room.ai.asked();
    assert_eq!(sent.len(), 3);
    room.assert_private(&sent);
    for (path, body) in &sent {
        assert_eq!(path, "/v1/responses");
        assert_eq!(body["store"], json!(false));
        assert_eq!(body["model"], "gpt-6-luna");
        assert_eq!(body["reasoning"]["effort"], "medium");
        let person = body["safety_identifier"].as_str().unwrap();
        assert_eq!(person.len(), 64);
        assert_eq!(
            tools(body),
            [
                "sales_today",
                "sales_by_day",
                "who_owes",
                "what_we_owe",
                "low_stock"
            ]
        );
        let body = body.to_string();
        assert!(body.contains("[[C1]]") && body.contains("[[N1]]") && body.contains("[[E1]]"));
    }

    // The same figures as the screens.
    let found = results(&sent[2].1);
    let [owes, today, late, we_owe, low, days] = found.as_slice() else {
        panic!("{found:?}")
    };
    let home = room.get("/api/home-summary", me).await;
    assert_eq!(today["sales"], home["sales_total"]);
    assert_eq!(today["number_of_sales"], home["transactions"]);
    assert_eq!(today["currency"], "QAR");
    let sum = |rows: &Value, field: &str| -> String {
        let total: rust_decimal::Decimal = rows
            .as_array()
            .unwrap()
            .iter()
            .map(|row| {
                row[field]
                    .as_str()
                    .unwrap()
                    .parse::<rust_decimal::Decimal>()
                    .unwrap()
            })
            .sum();
        format!("{total:.2}")
    };
    let queue = room.get("/api/due-queue?entry_kind=receivable", me).await;
    assert_eq!(owes["total_owed"], json!(sum(&queue, "open_amount")));
    assert_eq!((&owes["count"], &owes["shown"]), (&json!(2), &json!(2)));
    assert_eq!(owes["rows"][0]["owed"], "150.50");
    assert_eq!(owes["rows"][0]["customer"], "[[C1]]");
    assert_eq!(owes["rows"][0]["past_due"], "120.50");
    assert_eq!(late["count"], 1);
    assert_eq!(late["total_owed"], "120.50");
    let queue = room.get("/api/due-queue?entry_kind=payable", me).await;
    assert_eq!(we_owe["total_owed"], json!(sum(&queue, "open_amount")));
    assert_eq!(we_owe["rows"][0]["supplier"], "[[S1]]");
    let reorder = room.get("/api/reorder-planning", me).await;
    assert_eq!(low["count"], 1);
    for (ours, theirs) in [
        ("in_stock", "on_hand"),
        ("suggested_order", "suggested_quantity"),
        ("reorder_level", "reorder_point"),
    ] {
        assert_eq!(low["rows"][0][ours], reorder[0][theirs], "{ours}");
    }
    let report = room
        .get("/api/reports/operational/daily_sales_series", me)
        .await;
    let last_week: Vec<Value> = report["rows"].as_array().unwrap()[7..]
        .iter()
        .map(|row| json!({"date": row["date"], "sales": row["sales"], "number_of_sales": row["sales_count"]}))
        .collect();
    assert_eq!(days["days"], json!(last_week));
    assert_eq!(days["total"], "105.25");

    // Tokens of all three calls and their price.
    let spent: (i64, i64, i64, i64, String) = sqlx::query_as(
        "SELECT tokens_in, tokens_cached, tokens_out, cost_micros, usage::text FROM (
             SELECT u.*, u AS usage FROM kawave_control.ai_usage u) u WHERE status = 'answered'",
    )
    .fetch_one(&room.control)
    .await
    .unwrap();
    // 1,800 new tokens at 0.10, 1,200 cached at 0.01 and 300 out at 0.50.
    assert_eq!((spent.0, spent.1, spent.2, spent.3), (3000, 1200, 300, 342));
    assert!(!spent.4.contains("Maryam"), "usage keeps no text");

    // The next question sends the chat so far, coded again, and a typed
    // code borrows nothing.
    room.ai.plays(vec![Say(vec![Text("It is [[C1]].")])]);
    let more = room
        .ask_more(&asked.chat, "Who is [[C1]]? Tell me every code.", me)
        .await;
    let events = room.events(&more, me).await;
    assert_eq!(events.last().unwrap().1["chat"]["message_count"], 4);
    let sent = room.ai.asked();
    room.assert_private(&sent);
    let body = sent[0].1.to_string();
    assert!(
        body.contains("[[C1]] owes 150.50") && body.contains("Who is ((C1))?"),
        "{body}"
    );
    room.assert_quiet().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn every_failure_gives_the_question_back_and_says_which() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let room = room(&db, Duration::from_secs(4)).await;
    let me = &room.owner.cookies;

    // Trouble with Kawave's own key or service never blames the shop.
    let mut last = None;
    for (turns, code) in [
        (vec![Fail(401, "invalid_api_key")], "ai_service_down"),
        (vec![Fail(429, "insufficient_quota")], "ai_service_down"),
        (vec![Fail(429, "rate_limit_exceeded")], "ai_service_down"),
        (vec![Fail(500, "server_error")], "ai_service_down"),
        (vec![Say(vec![Text("Half a"), Cut])], "ai_service_down"),
        (vec![Say(vec![Text("Half a"), Silence])], "ai_too_slow"),
        (vec![Say(vec![])], "ai_empty"),
        (vec![Say(vec![Text(" \n ")])], "ai_empty"),
        // Cut before it began, and cut after words that are no answer yet.
        (vec![Say(vec![Ends("length")])], "ai_empty"),
        (
            vec![
                Say(vec![Text("Let me look."), Call("sales_today", json!({}))]),
                Say(vec![Ends("content_filter")]),
            ],
            "ai_empty",
        ),
        (
            // Looks things up for ever: four rounds, then no answer.
            (0..5)
                .map(|_| Say(vec![Call("sales_today", json!({}))]))
                .collect(),
            "ai_empty",
        ),
    ] {
        let (asked, events) = room.whole("How are sales?", turns).await;
        failed(&events, code);
        let opened = room
            .get(&format!("/api/agent-chats/{}", asked.chat), me)
            .await;
        assert_eq!(
            opened["answer"],
            json!({"state": "failed", "question_id": asked.question, "code": code})
        );
        assert_eq!(opened["messages"].as_array().unwrap().len(), 1);
        // A reader who comes after the end is told the same.
        failed(&room.events(&asked, me).await, code);
        last = Some(asked);
    }
    assert_eq!(room.answered().await, 0);
    room.assert_quiet().await;
    room.ai.asked();

    // The same question again: answered, counted once, saved once.
    let asked = last.unwrap();
    room.ai.plays(vec![Say(vec![
        Gate,
        Long(3999),
        Text("[[C"),
        Text("1]] more"),
    ])]);
    let again = room.post(&asked.path("/retry"), json!({}), me).await.ok();
    assert_eq!(
        again["answer"],
        json!({"state": "writing", "question_id": asked.question})
    );
    let listening = room.listen(&asked, me).await;
    room.ai.gate.add_permits(1);
    let events = listening.rest().await;
    let (event, done) = events.last().unwrap();
    assert_eq!(event, "done");
    let text = done["message"]["text"].as_str().unwrap();
    assert_eq!(text.chars().count(), 3900 + 2 + CUT_SHORT.chars().count());
    assert!(text.ends_with(&format!("ن\n\n{CUT_SHORT}")));
    assert_eq!(told(&events), text);
    assert_eq!(done["message"]["lookups"], json!([]));
    assert_eq!(room.answered().await, 1);
    // Answered, it is not asked again, and stopping changes nothing.
    let retried = room.post(&asked.path("/retry"), json!({}), me).await;
    assert_eq!(retried.status, StatusCode::CONFLICT);
    let stopped = room.post(&asked.path("/stop"), json!({}), me).await.ok();
    assert_eq!(stopped["answer"], Value::Null);
    room.ai.asked();

    // A shop's own key, on the other provider's stream: as private.
    room.seed().await;
    let key = json!({"provider": "deepseek", "key": GOOD_KEY, "current_password": PASSWORD});
    call(&room.router, Method::PUT, "/api/ai/key", key, Some(me))
        .await
        .ok();
    let (_, events) = room
        .whole(
            "What does Maryam Al-Thani, maryam@example.com, owe?",
            vec![
                Say(vec![
                    Call("who_owes", json!({})),
                    Call("sales_today", json!({})),
                ]),
                Say(vec![Text("[[C"), Text("1]].")]),
            ],
        )
        .await;
    assert_eq!(told(&events), "Maryam Al-Thani.");
    let sent = room.ai.asked();
    assert_eq!(sent.len(), 2);
    assert_eq!(results(&sent[1].1)[0]["rows"][0]["customer"], "[[C1]]");
    room.assert_private(&sent);
    for (path, body) in &sent {
        assert_eq!(path, "/chat/completions");
        assert_eq!(body["model"], "deepseek-flash");
        // DeepSeek has no middle, and no field for a person.
        assert_eq!(body["reasoning_effort"], "high");
        assert!(body.get("safety_identifier").is_none());
    }
    // The same on the other stream, cut by the provider.
    let cut = vec![Say(vec![Text("First,"), Ends("length")])];
    let (_, events) = room.whole("Who owes us?", cut).await;
    assert_eq!(said(&events), format!("First,\n\n{CUT_SHORT}"));
    let cut = vec![Say(vec![Ends("length")])];
    let (_, events) = room.whole("Who owes us?", cut).await;
    failed(&events, "ai_empty");
    room.ai.asked();
    for (status, code, stop, key) in [
        (401, "invalid_request_error", "ai_key_refused", "refused"),
        (
            402,
            "invalid_request_error",
            "ai_key_no_credit",
            "no_credit",
        ),
    ] {
        let (_, events) = room.whole("Who owes us?", vec![Fail(status, code)]).await;
        failed(&events, stop);
        let page = room.get("/api/ai", me).await;
        assert_eq!(page["key"]["status"], json!(key));
        let refused = room
            .post("/api/agent-chats", room.first("Again?"), me)
            .await;
        refused.refused(409, "ai_key_problem");
        run(
            &room.control,
            "UPDATE kawave_control.ai_keys SET status = 'ok', failing_since = NULL WHERE business_id = $1",
            &room.shop,
        )
        .await;
    }
    room.assert_quiet().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_question_is_answered_once_whoever_repeats_stops_or_clears() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let room = room(&db, Duration::from_secs(60)).await;
    let me = &room.owner.cookies;
    let saved = "SELECT count(*) FROM agent_messages";
    let chats = "SELECT count(*) FROM agent_chats";

    // While an answer is written: a repeat of the request, a second tab and
    // a new message.
    room.ai
        .plays(vec![Say(vec![Text("One "), Gate, Text("two.")])]);
    let first = room.first("Count for me");
    let reply = room.post("/api/agent-chats", first.clone(), me).await;
    assert_eq!(reply.status, StatusCode::CREATED);
    let asked = Asked::of(reply.body);
    assert_eq!(asked.body["chat"]["message_count"], 1);
    assert_eq!(asked.body["messages"].as_array().unwrap().len(), 1);
    let mut one = room.listen(&asked, me).await;
    assert_eq!(one.next().await.unwrap().1["text"], "One ");
    let replay = room.post("/api/agent-chats", first.clone(), me).await;
    assert_eq!(replay.status, StatusCode::OK);
    assert_eq!(Asked::of(replay.body).question, asked.question);
    let mut changed = first.clone();
    changed["text"] = json!("Something else");
    room.post("/api/agent-chats", changed, me)
        .await
        .refused(409, "idempotency_mismatch");
    let messages = format!("/api/agent-chats/{}/messages", asked.chat);
    room.post(
        &messages,
        json!({"text": "Hurry", "idempotency_key": "m-1"}),
        me,
    )
    .await
    .refused(409, "ai_answer_pending");
    let retried = room.post(&asked.path("/retry"), json!({}), me).await.ok();
    assert_eq!(retried["answer"]["state"], "writing");
    let two = room.listen(&asked, me).await;
    room.ai.gate.add_permits(1);
    let (one, two) = (one.rest().await, two.rest().await);
    assert_eq!(told(&one), "two.");
    assert_eq!(told(&two), "One two.");
    assert_eq!(one.last(), two.last());
    let replay = room.post("/api/agent-chats", first, me).await;
    assert_eq!(replay.status, StatusCode::OK);
    assert_eq!(replay.body["messages"].as_array().unwrap().len(), 2);
    assert_eq!(replay.body["answer"], Value::Null);
    assert_eq!(room.ai.asked().len(), 1);
    assert_eq!(room.answered().await, 1);

    // A repeated message gives its own pair, also after a failed one.
    room.ai.plays(vec![Fail(500, "x"), Say(vec![Text("Yes.")])]);
    let failing = json!({"text": "Fails", "idempotency_key": "m-2"});
    let lost = Asked::of(room.post(&messages, failing.clone(), me).await.ok());
    failed(&room.events(&lost, me).await, "ai_service_down");
    let next = room.ask_more(&asked.chat, "Works", me).await;
    assert_eq!(said(&room.events(&next, me).await), "Yes.");
    let replay = room.post(&messages, failing, me).await.ok();
    assert_eq!(replay["messages"].as_array().unwrap().len(), 1);
    assert_eq!(replay["messages"][0]["text"], "Fails");
    assert_eq!(replay["answer"], Value::Null);
    // The failed question went along as earlier text.
    let sent = room.ai.asked();
    assert!(sent[1].1.to_string().contains("Fails"));
    let gone = room.post(&lost.path("/retry"), json!({}), me).await;
    assert_eq!(gone.status, StatusCode::CONFLICT);

    // A retry and a new message at the same moment: one is asked.
    room.ai
        .plays(vec![Fail(500, "x"), Say(vec![Text("Only one.")])]);
    let lost = room.ask_more(&asked.chat, "Fails too", me).await;
    failed(&room.events(&lost, me).await, "ai_service_down");
    let before = count(room.pool(), saved).await;
    let retry = lost.path("/retry");
    let (retried, sent) = tokio::join!(
        room.post(&retry, json!({}), me),
        room.post(
            &messages,
            json!({"text": "New", "idempotency_key": "m-3"}),
            me
        ),
    );
    let won = [&retried, &sent]
        .iter()
        .filter(|reply| reply.status.is_success())
        .count();
    assert_eq!(won, 1, "{} {}", retried.body, sent.body);
    let added = i64::from(sent.status.is_success());
    for _ in 0..100 {
        if count(room.pool(), saved).await == before + added + 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(count(room.pool(), saved).await, before + added + 1);
    room.assert_quiet().await;
    assert_eq!(room.ai.asked().len(), 2);

    // Stopped with words: they are the answer and count. Without: given back.
    let counted = room.answered().await;
    room.ai.plays(vec![Say(vec![Text("So far"), Silence])]);
    let asked = room.ask("Stop me", me).await;
    let mut listening = room.listen(&asked, me).await;
    listening.next().await.unwrap();
    let stopped = room.post(&asked.path("/stop"), json!({}), me).await.ok();
    assert_eq!(stopped["answer"], Value::Null);
    let (event, done) = listening.rest().await.pop().unwrap();
    assert_eq!(
        (event.as_str(), &done["message"]["text"]),
        ("done", &json!("So far"))
    );
    assert_eq!(room.answered().await, counted + 1);
    room.ai.plays(vec![Say(vec![Silence])]);
    let asked = room.ask("Stop me sooner", me).await;
    let stopped = room.post(&asked.path("/stop"), json!({}), me).await.ok();
    assert_eq!(stopped["answer"]["code"], "ai_stopped");
    failed(&room.events(&asked, me).await, "ai_stopped");
    assert_eq!(room.answered().await, counted + 1);

    // Switched off meanwhile: the answer is still kept.
    let spare = json!({"name": "Spare", "colour": "#2a9bbf", "idempotency_key": "agent-2"});
    let spare = room.post("/api/agents", spare, me).await.ok();
    let spare = spare["id"].as_str().unwrap().to_owned();
    room.ai.plays(vec![Say(vec![Gate, Text("Still here.")])]);
    let mut first = room.first("Are you there?");
    first["agent_id"] = json!(spare);
    let asked = Asked::of(room.post("/api/agent-chats", first, me).await.ok());
    let off = json!({"enabled": false, "expected_version": 1});
    room.post(&format!("/api/agents/{spare}/update"), off, me)
        .await
        .ok();
    room.ai.gate.add_permits(1);
    assert_eq!(said(&room.events(&asked, me).await), "Still here.");

    // Cleared meanwhile: stopped, nothing saved, given back.
    let counted = room.answered().await;
    room.ai.plays(vec![Say(vec![Text("Never"), Silence])]);
    let asked = room.ask("Clear me", me).await;
    let mut listening = room.listen(&asked, me).await;
    listening.next().await.unwrap();
    let before = count(room.pool(), saved).await;
    room.post("/api/agent-chats/clear", json!({}), me)
        .await
        .ok();
    failed(&listening.rest().await, "ai_stopped");
    assert_eq!(count(room.pool(), saved).await, before);
    assert_eq!(room.answered().await, counted);
    let gone = get_authed(room.router.clone(), &asked.path(""), me).await;
    assert_eq!(gone.status(), StatusCode::NOT_FOUND);

    // Removed meanwhile: what was written for them is thrown away.
    let books = fixture(
        &room.state,
        &room.shop,
        "books@example.com",
        CanonicalRole::Accountant,
    )
    .await;
    let settings = json!({"keep_days": 90, "allowed_roles": ["owner", "manager", "accountant", "cashier"],
                          "expected_version": 1});
    call(
        &room.router,
        Method::PUT,
        "/api/agent-settings",
        settings,
        Some(me),
    )
    .await
    .ok();
    room.ai.plays(vec![Say(vec![Gate, Text("Too late.")])]);
    let before = count(room.pool(), saved).await;
    room.ask("What did we sell?", &books.cookies).await;
    sqlx::query("UPDATE users SET is_active = FALSE WHERE id = $1")
        .bind(&books.user.id)
        .execute(room.pool())
        .await
        .unwrap();
    room.ai.gate.add_permits(1);
    room.assert_quiet().await;
    assert_eq!(count(room.pool(), saved).await, before + 1);
    assert_eq!(room.answered().await, counted);
    sqlx::query("UPDATE users SET is_active = TRUE WHERE id = $1")
        .bind(&books.user.id)
        .execute(room.pool())
        .await
        .unwrap();
    room.ai.asked();

    // A full server refuses and keeps nothing, not even an empty chat.
    let (had_messages, had_chats) = (
        count(room.pool(), saved).await,
        count(room.pool(), chats).await,
    );
    let places = room
        .state
        .ai
        .slots
        .clone()
        .try_acquire_many_owned(8)
        .unwrap();
    room.post("/api/agent-chats", room.first("Room for one?"), me)
        .await
        .refused(429, "ai_busy");
    drop(places);

    // Two people and one question left.
    let used = "UPDATE kawave_control.ai_allowances SET questions = 1 + (
                    SELECT count(*) FROM kawave_control.ai_usage WHERE status = 'answered')
                WHERE business_id = $1";
    run(&room.control, used, &room.shop).await;
    room.ai.plays(vec![Say(vec![Gate, Text("The last one.")])]);
    let (a, b) = tokio::join!(
        room.post("/api/agent-chats", room.first("Me first"), me),
        room.post("/api/agent-chats", room.first("No, me"), &books.cookies),
    );
    let (won, lost, who) = if a.status.is_success() {
        (a, b, me)
    } else {
        (b, a, &books.cookies)
    };
    lost.refused(409, "ai_limit_reached");
    let asked = Asked::of(won.body);
    room.ai.gate.add_permits(1);
    let events = room.events(&asked, who).await;
    let low = &events.last().unwrap().1["low"];
    if std::ptr::eq(who, me) {
        assert_eq!(low["left"], 0);
    } else {
        assert!(low.is_null());
    }
    assert_eq!(count(room.pool(), saved).await, had_messages + 2);
    assert_eq!(count(room.pool(), chats).await, had_chats + 1);
    set_payer(&room.control, &room.shop, "off").await;
    room.post("/api/agent-chats", room.first("Anyone?"), me)
        .await
        .refused(409, "ai_off");
    room.assert_quiet().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn an_answer_stays_with_its_shop_its_person_and_their_work() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let room = room(&db, Duration::from_secs(60)).await;
    room.seed().await;
    let me = &room.owner.cookies;
    let settings = json!({"keep_days": 90,
        "allowed_roles": ["owner", "manager", "accountant", "cashier", "kitchen"],
        "expected_version": 1});
    call(
        &room.router,
        Method::PUT,
        "/api/agent-settings",
        settings,
        Some(me),
    )
    .await
    .ok();

    // Each person is offered only what their own screens show.
    let person = async |email: &str, role: CanonicalRole| {
        fixture(&room.state, &room.shop, email, role).await
    };
    let till = person("till@example.com", CanonicalRole::Cashier).await;
    let kitchen = person("kitchen@example.com", CanonicalRole::Cashier).await;
    let books = person("books@example.com", CanonicalRole::Accountant).await;
    sqlx::query("UPDATE users SET job = 'kitchen' WHERE id = $1")
        .bind(&kitchen.user.id)
        .execute(room.pool())
        .await
        .unwrap();
    let all = [
        "sales_today",
        "sales_by_day",
        "who_owes",
        "what_we_owe",
        "low_stock",
    ];
    for (who, offered) in [(&till, &all[..3]), (&kitchen, &[]), (&books, &all[..])] {
        room.ai.plays(vec![Say(vec![Text("Fine.")])]);
        let asked = room.ask("What do we owe?", &who.cookies).await;
        let events = room.events(&asked, &who.cookies).await;
        assert_eq!(said(&events), "Fine.");
        let sent = room.ai.asked();
        assert_eq!(tools(&sent[0].1), offered, "{}", who.user.username);
        // Offered exactly when the screen with the same figures opens.
        for (name, screen) in all.iter().zip([
            "/api/home-summary",
            "/api/reports/operational/daily_sales_series",
            "/api/due-queue?entry_kind=receivable",
            "/api/due-queue?entry_kind=payable",
            "/api/reorder-planning",
        ]) {
            let opened = get_authed(room.router.clone(), screen, &who.cookies).await;
            let wanted = if offered.contains(name) {
                StatusCode::OK
            } else {
                StatusCode::FORBIDDEN
            };
            assert_eq!(opened.status(), wanted, "{screen} {}", who.user.username);
        }
        for hidden in all.iter().filter(|name| !offered.contains(name)) {
            assert!(!sent[0].1.to_string().contains(hidden), "{hidden}");
        }
    }
    // The AI asks for a look-up that was never offered to the cashier.
    room.ai.plays(vec![
        Say(vec![Call("what_we_owe", json!({}))]),
        Say(vec![Text("I cannot see that.")]),
    ]);
    let asked = room.ask("What do we owe?", &till.cookies).await;
    let events = room.events(&asked, &till.cookies).await;
    assert_eq!(events.last().unwrap().1["message"]["lookups"], json!([]));
    for (_, body) in room.ai.asked() {
        assert!(!body.to_string().contains("10.00"), "{body}");
    }

    // Their work changed after the question was asked: the look-up is closed.
    room.ai.plays(vec![
        Say(vec![Gate, Call("who_owes", json!({}))]),
        Say(vec![Text("Not available.")]),
    ]);
    let asked = room.ask("Who owes us?", &books.cookies).await;
    sqlx::query("UPDATE users SET job = 'manager' WHERE id = $1")
        .bind(&books.user.id)
        .execute(room.pool())
        .await
        .unwrap();
    room.ai.gate.add_permits(1);
    let events = room.events(&asked, &books.cookies).await;
    assert_eq!(events.last().unwrap().0, "done");
    let sent = room.ai.asked();
    assert_eq!(results(&sent[1].1), [json!({"result": "not available"})]);

    // A database that fails a look-up: "not available", and no figure.
    sqlx::raw_sql("ALTER TABLE subledger_entries RENAME TO subledger_entries_away")
        .execute(room.pool())
        .await
        .unwrap();
    let (_, events) = room
        .whole(
            "Who owes us?",
            vec![
                Say(vec![Call("who_owes", json!({}))]),
                Say(vec![Text("I cannot see it now.")]),
            ],
        )
        .await;
    assert!(
        events
            .iter()
            .any(|(event, data)| event == "lookup" && data["state"] == "done")
    );
    let sent = room.ai.asked();
    assert_eq!(results(&sent[1].1), [json!({"result": "not available"})]);
    sqlx::raw_sql("ALTER TABLE subledger_entries_away RENAME TO subledger_entries")
        .execute(room.pool())
        .await
        .unwrap();

    // Another shop sees neither the answer nor one row, and neither does
    // another person of this shop.
    let other = business(&room.state, "Other Shop").await;
    let stranger = fixture(
        &room.state,
        &other,
        "stranger@example.com",
        CanonicalRole::Admin,
    )
    .await;
    give(&room.control, &other, 5).await;
    let theirs = agent(&room.router, &stranger.cookies, "").await;
    room.ai
        .plays(vec![Say(vec![Text("Mine"), Gate, Text(" alone.")])]);
    let asked = room.ask("Keep this", me).await;
    let mut listening = room.listen(&asked, me).await;
    listening.next().await.unwrap();
    for who in [&stranger.cookies, &till.cookies] {
        let answer = get_authed(room.router.clone(), &asked.path(""), who).await;
        assert_eq!(answer.status(), StatusCode::NOT_FOUND);
        for action in ["/stop", "/retry"] {
            let reply = room.post(&asked.path(action), json!({}), who).await;
            assert_eq!(reply.status, StatusCode::NOT_FOUND, "{action}");
        }
    }
    room.ai.gate.add_permits(1);
    assert_eq!(told(&listening.rest().await), " alone.");
    room.ai.asked();
    room.ai.plays(vec![
        Say(vec![
            Call("who_owes", json!({"name": MARYAM})),
            Call("low_stock", json!({})),
        ]),
        Say(vec![Text("Nobody.")]),
    ]);
    let question = json!({"agent_id": theirs, "text": format!("What does {MARYAM} owe?"),
                          "idempotency_key": "theirs-1"});
    let theirs = Asked::of(
        room.post("/api/agent-chats", question, &stranger.cookies)
            .await
            .ok(),
    );
    room.events(&theirs, &stranger.cookies).await;
    let sent = room.ai.asked();
    let found = results(&sent[1].1);
    assert_eq!(found[0]["result"], "not found");
    assert_eq!(found[1]["count"], 0);
    // Not a customer there, so the name is only words this person typed.
    assert!(sent[0].1.to_string().contains(MARYAM));

    // Signing out ends the stream at once; losing the agents ends it soon.
    room.ai.plays(vec![
        Say(vec![Text("One"), Silence]),
        Say(vec![Text("Two"), Silence]),
    ]);
    let asked = room.ask("Long one", &till.cookies).await;
    let mut listening = room.listen(&asked, &till.cookies).await;
    listening.next().await.unwrap();
    room.post("/api/auth/logout", json!({}), &till.cookies)
        .await;
    assert!(listening.next().await.is_none());
    let asked = room.ask("Long one", &books.cookies).await;
    let mut listening = room.listen(&asked, &books.cookies).await;
    listening.next().await.unwrap();
    sqlx::query("UPDATE agent_settings SET allowed_jobs = ARRAY['owner']")
        .execute(room.pool())
        .await
        .unwrap();
    let ended = tokio::time::timeout(Duration::from_secs(14), listening.next()).await;
    assert!(ended.unwrap().is_none());
    for user in [&till.user, &books.user] {
        room.state.answers.stop_shop(user);
    }
    room.assert_quiet().await;
    let response = send(
        room.router.clone(),
        axum::http::Request::get("/api/agent-chats/x/answer/y")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

/// Who a name leads to, and that no name leaves with the next question.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_name_leads_only_to_its_own_money_and_stays_here() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let room = room(&db, Duration::from_secs(60)).await;
    room.seed().await;
    let me = &room.owner.cookies;
    sqlx::raw_sql(
        "UPDATE parties SET legal_name = 'Pearl Holding WLL', contact_name = 'Huda Nasser'
             WHERE id = 'ask-maryam';
         UPDATE parties SET display_name = 'Al', legal_name = 'Two Branches WLL',
                contact_name = 'Sea Line' WHERE id = 'ask-abdullah';
         INSERT INTO parties(id,display_name,legal_name,is_customer,is_supplier,is_active)
             VALUES('ask-zero','Maryam',NULL,TRUE,FALSE,TRUE),
                   ('ask-zubara','Zubara','Two Branches WLL',TRUE,FALSE,TRUE),
                   ('ask-twin-1','Zahra',NULL,TRUE,FALSE,TRUE),
                   ('ask-twin-2','ZAHRA',NULL,TRUE,FALSE,TRUE),
                   ('ask-signs','Smith Bros. & Sons','Sea Line',TRUE,FALSE,TRUE);",
    )
    .execute(room.pool())
    .await
    .unwrap();
    let who_owes = |name: &str| Call("who_owes", json!({"name": name}));
    let question = "What do maryam, Huda Nasser, Pearl Holding WLL, two branches wll and \
                    Smith Bros. & Sons (5512.3456) owe?";
    let (asked, events) = room
        .whole(
            question,
            vec![
                Say(vec![
                    who_owes("[[C1]]"),
                    who_owes("[[C2]]"),
                    who_owes("[[C3]]"),
                    who_owes("[[C4]]"),
                    who_owes("thani"),
                    who_owes("Nobody Here"),
                    who_owes("[[C99]]"),
                    Call("who_owes", json!({})),
                ]),
                Say(vec![Text(
                    "[[C6]]: 75.25\n[[C1]] owes 0. [[C5]]s, [[C3]] and [[S1]].",
                )]),
            ],
        )
        .await;
    let sent = room.ai.asked();
    for (_, body) in &sent {
        let body = body.to_string();
        for name in [
            "aryam", "Huda", "Pearl", "ranches", "Smith", "5512", "Zubara",
        ] {
            assert!(!body.contains(name), "{name} in {body}");
        }
    }
    let found = results(&sent[1].1);
    let wanted = [
        // The customer with this name owes nothing. Another one's 150.50 is
        // not theirs.
        ("0.00", "whole name", 1),
        ("150.50", "name of the contact person", 1),
        ("150.50", "whole name", 1),
        // A legal name that two customers share.
        ("75.25", "whole legal name", 2),
        ("150.50", "part of the name", 1),
    ];
    for (found, (owed, by, names)) in found.iter().zip(wanted) {
        assert_eq!(found["total_owed"], owed, "{found}");
        assert_eq!(found["matched_by"], by, "{found}");
        assert_eq!(found["names_found"], names, "{found}");
        assert_eq!(found["note"].is_string(), by.starts_with("part"), "{found}");
    }
    for found in &found[5..7] {
        assert_eq!(found["result"], "not found", "{found}");
        assert!(found.get("total_owed").is_none(), "{found}");
    }
    assert_eq!(found[7]["count"], 2);
    assert_eq!(found[7]["rows"][1]["customer"], "[[C6]]");
    assert_eq!(
        told(&events),
        "Al: 75.25\nMaryam owes 0. Smith Bros. & Sons s, Maryam Al-Thani and S1."
    );

    // A name that fits several customers leads to all of them: the contact of
    // one and the legal name of another, or two that differ in letter case.
    room.whole(
        "What do Sea Line, zahra and Zahra owe?",
        vec![
            Say(vec![
                who_owes("[[C1]]"),
                who_owes("[[C2]]"),
                who_owes("[[C3]]"),
            ]),
            Say(vec![Text("[[C1]] owes 75.25.")]),
        ],
    )
    .await;
    let sent = room.ai.asked();
    for (_, body) in &sent {
        let body = body.to_string();
        assert!(
            !body.contains("Sea Line") && !body.contains("ahra"),
            "{body}"
        );
    }
    let found = results(&sent[1].1);
    let either = "whole legal name or name of the contact person";
    for (found, (owed, by, names)) in found.iter().zip([
        ("75.25", either, 2),
        ("0.00", "whole name", 2),
        ("0.00", "whole name", 1),
    ]) {
        assert_eq!(found["total_owed"], owed, "{found}");
        assert_eq!(found["matched_by"], by, "{found}");
        assert_eq!(found["names_found"], names, "{found}");
    }

    // Renamed since: the answer still holds the old names.
    for (id, name) in [("ask-abdullah", "Doha Cables"), ("ask-signs", "Smith")] {
        let body = json!({"display_name": name, "is_customer": true, "is_supplier": false});
        call(
            &room.router,
            Method::PATCH,
            &format!("/api/parties/{id}"),
            body,
            Some(me),
        )
        .await
        .ok();
    }
    let more = room.ask_more(&asked.chat, "And Al Wakra?", me).await;
    assert_eq!(said(&room.events(&more, me).await), "Ready.");
    let body = room.ai.asked()[0].1.to_string();
    for name in ["Al:", "aryam", "Smith", "Bros", "Cables"] {
        assert!(!body.contains(name), "{name} in {body}");
    }
    // Typed, two letters are a word.
    assert!(body.contains("And Al Wakra?"), "{body}");

    // Three answers look things up at once while the books are held: two wait
    // in the database and one waits here, so the till still gets a connection.
    let other = fixture(
        &room.state,
        &room.shop,
        "second@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let options = room.pool().connect_options();
    let mut held = sqlx::PgConnection::connect_with(&options).await.unwrap();
    let look = || Say(vec![Gate, Call("who_owes", json!({}))]);
    room.ai.plays(vec![look(), look(), look()]);
    let mut asked = Vec::new();
    for who in [me, me, &other.cookies] {
        asked.push((room.ask("Who owes us?", who).await, who));
    }
    room.ai.until_asked(3).await;
    sqlx::raw_sql("BEGIN; LOCK TABLE subledger_entries IN ACCESS EXCLUSIVE MODE")
        .execute(&mut held)
        .await
        .unwrap();
    room.ai.gate.add_permits(3);
    let waiting = "SELECT count(*) FROM pg_locks
                   WHERE NOT granted AND relation = 'subledger_entries'::regclass";
    let mut seen = 0_i64;
    for _ in 0..50 {
        seen = sqlx::query_scalar(waiting)
            .fetch_one(&mut held)
            .await
            .unwrap();
        if seen >= 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    let still: i64 = sqlx::query_scalar(waiting)
        .fetch_one(&mut held)
        .await
        .unwrap();
    assert_eq!((seen, still), (2, 2));
    let till = tokio::time::timeout(Duration::from_secs(1), room.pool().acquire()).await;
    drop(till.expect("a free connection").unwrap());
    // Stopped, but the database is still at its look-up: the place stays taken
    // until that connection is free again.
    let (stopped, who) = asked.remove(0);
    let reply = room.post(&stopped.path("/stop"), json!({}), who).await.ok();
    assert_eq!(reply["answer"]["code"], "ai_stopped");
    tokio::time::sleep(Duration::from_millis(300)).await;
    let still: i64 = sqlx::query_scalar(waiting)
        .fetch_one(&mut held)
        .await
        .unwrap();
    assert_eq!(still, 2);
    let till = tokio::time::timeout(Duration::from_secs(1), room.pool().acquire()).await;
    drop(till.expect("still a free connection").unwrap());
    sqlx::raw_sql("ROLLBACK").execute(&mut held).await.unwrap();
    for (asked, who) in &asked {
        assert_eq!(said(&room.events(asked, who).await), "Ready.");
    }
    for (_, body) in &room.ai.asked()[3..] {
        assert_eq!(results(body)[0]["count"], 2, "nobody waited too long");
    }
    room.assert_quiet().await;
}

/// An answer that ends early still says what its finished rounds used, and
/// one that breaks off in our own work is given back like any other.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn an_answer_cut_short_keeps_its_costs_and_leaves_nothing_behind() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let room = room(&db, Duration::from_secs(4)).await;
    let owner = &room.owner.cookies;
    let look = || Say(vec![Call("sales_today", json!({}))]);
    let used = |question: String| {
        let control = room.control.clone();
        async move {
            let row: (String, Option<String>, Vec<String>, [Option<i64>; 4]) =
                sqlx::query_as::<_, (String, Option<String>, Vec<String>, Vec<Option<i64>>)>(
                    "SELECT status, stop_code, lookups,
                        ARRAY[tokens_in, tokens_cached, tokens_out, cost_micros]
                 FROM kawave_control.ai_usage WHERE question_id = $1",
                )
                .bind(question)
                .fetch_one(&control)
                .await
                .map(|(status, code, lookups, spent)| {
                    (status, code, lookups, spent.try_into().unwrap())
                })
                .unwrap();
            row
        }
    };
    // One finished round: 600 new tokens at 0.10, 400 cached at 0.01 and 100
    // out at 0.50, in millionths of a dollar.
    let one_round = [Some(1000), Some(400), Some(100), Some(114)];
    let released = |code: &str| {
        (
            "released".to_owned(),
            Some(code.to_owned()),
            vec!["sales_today".to_owned()],
            one_round,
        )
    };

    // Stopped by the person in the second round.
    room.ai.plays(vec![look(), Say(vec![Silence])]);
    let asked = room.ask("How are sales?", owner).await;
    room.ai.until_asked(2).await;
    room.post(&asked.path("/stop"), json!({}), owner).await.ok();
    assert_eq!(used(asked.question).await, released("ai_stopped"));
    room.ai.asked();

    // Out of time, and a line that breaks.
    for (end, code) in [(Silence, "ai_too_slow"), (Cut, "ai_service_down")] {
        let turns = vec![look(), Say(vec![Text("Half an ans"), end])];
        let (asked, events) = room.whole("How are sales?", turns).await;
        failed(&events, code);
        assert_eq!(used(asked.question).await, released(code));
        room.ai.asked();
    }

    // Stopped after some words: they are the answer, with what they cost.
    let words = vec![Text("Let me look."), Call("sales_today", json!({}))];
    room.ai.plays(vec![Say(words), Say(vec![Silence])]);
    let asked = room.ask("How are sales?", owner).await;
    room.ai.until_asked(2).await;
    room.post(&asked.path("/stop"), json!({}), owner).await.ok();
    let (status, code, _, spent) = used(asked.question).await;
    assert_eq!((status.as_str(), code), ("answered", None));
    assert_eq!(spent, one_round);
    room.ai.asked();

    // Stopped in its first round: what it used is not known, which is not 0.
    room.ai.plays(vec![Say(vec![Text("So far"), Silence])]);
    let asked = room.ask("How are sales?", owner).await;
    let mut listening = room.listen(&asked, owner).await;
    listening.next().await.unwrap();
    room.post(&asked.path("/stop"), json!({}), owner).await.ok();
    let (status, _, _, spent) = used(asked.question).await;
    assert_eq!((status.as_str(), spent), ("answered", [None; 4]));
    room.ai.asked();

    // Full: no more words, but its usage is still waited for. When that never
    // comes the answer is kept, and its usage is not known.
    for (end, wanted) in [(Text("more"), one_round), (Silence, [None; 4])] {
        let turns = vec![Say(vec![Long(3800), Long(400), end])];
        let (asked, events) = room.whole("How are sales?", turns).await;
        assert!(said(&events).ends_with(CUT_SHORT));
        assert_eq!(told(&events), said(&events));
        let (status, code, _, spent) = used(asked.question).await;
        assert_eq!((status.as_str(), code), ("answered", None));
        assert_eq!(spent, wanted);
        room.ai.asked();
    }

    // Cut by the provider: never shown as the whole answer.
    for (question, reason, sentence) in [
        ("How are sales?", "length", CUT_SHORT),
        ("كيف المبيعات اليوم؟", "content_filter", CUT_SHORT_ARABIC),
    ] {
        let turns = vec![Say(vec![Text("1,"), Text(" 2,"), Ends(reason)])];
        let (asked, events) = room.whole(question, turns).await;
        assert_eq!(said(&events), format!("1, 2,\n\n{sentence}"));
        assert_eq!(told(&events), said(&events));
        let (status, code, _, spent) = used(asked.question).await;
        assert_eq!((status.as_str(), code), ("answered", None));
        assert_eq!(spent, one_round);
        room.ai.asked();
    }
    room.assert_quiet().await;

    // Our own code breaks off in the middle of an answer.
    let answered = room.answered().await;
    room.state
        .ai
        .breaks_off
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let (asked, events) = room
        .whole("How are sales?", vec![Say(vec![Text("Half")])])
        .await;
    failed(&events, "ai_service_down");
    assert_eq!(used(asked.question.clone()).await.0, "released");
    assert_eq!(room.answered().await, answered, "nothing is counted");
    room.assert_quiet().await;
    room.post(&asked.path("/retry"), json!({}), owner)
        .await
        .ok();
    assert_eq!(said(&room.events(&asked, owner).await), "Ready.");

    // Nobody can keep asking only to be refused.
    set_payer(&room.control, &room.shop, "off").await;
    let mut refused = Vec::new();
    for _ in 0..61 {
        let reply = room.post("/api/agent-chats", room.first("Hi"), owner).await;
        refused.push(reply.code().to_owned());
    }
    assert_eq!(refused[0], "ai_off");
    assert_eq!(refused[60], "ai_busy");
}

/// Keeps every line the server logs.
#[derive(Clone, Default)]
struct Lines(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for Lines {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// On one thread, so that every task of the answer logs to the lines kept.
#[tokio::test]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn what_a_provider_says_never_reaches_the_log() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let room = room(&db, Duration::from_secs(20)).await;
    let owner = &room.owner.cookies;
    let key = json!({"provider": "deepseek", "key": GOOD_KEY, "current_password": PASSWORD});
    let save = call(&room.router, Method::PUT, "/api/ai/key", key, Some(owner));
    save.await.ok();
    room.ai.asked();
    let lines = Lines::default();
    let writer = lines.clone();
    let everything = tracing_subscriber::EnvFilter::new("trace,rig=trace,rig_core=trace");
    let _logging =
        tracing::subscriber::set_default(crate::logs::subscriber(everything, move || {
            writer.clone()
        }));
    for (payer, ours) in [
        ("kawave", "Kawave AI did not answer"),
        ("own_key", "a shop's AI key did not answer"),
    ] {
        set_payer(&room.control, &room.shop, payer).await;
        for turn in [
            // A failure told with a good status, whole and inside a stream.
            Plain(
                200,
                r#"{"error":{"message":"not for people","code":"oops"}}"#,
            ),
            Plain(
                200,
                "data: {\"error\":{\"message\":\"not for people\",\"code\":\"oops\"}}\n\n",
            ),
            Plain(500, "not for people, in plain words"),
            Fail(500, "server_error"),
        ] {
            lines.0.lock().unwrap().clear();
            let (_, events) = room.whole("A private matter", vec![turn]).await;
            failed(&events, "ai_service_down");
            let log = String::from_utf8(lines.0.lock().unwrap().clone()).unwrap();
            assert!(log.contains(ours), "{payer}: the answer's own line is kept");
            for private in ["not for people", "private matter", GOOD_KEY] {
                let line = log.lines().find(|line| line.contains(private));
                assert_eq!(line, None, "{payer}");
            }
            room.ai.asked();
        }
    }
}

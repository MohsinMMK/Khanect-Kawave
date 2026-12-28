//! Agents, chats, job permission defaults and notification choices
//! (migration 0137).
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send, wait_until_ready,
};

const OWNER_PASSWORD: &str = "correct-horse-battery";
const STAFF_PASSWORD: &str = "staff-pass-1234";
/// The reply every message got before agents were connected.
const OLD_REPLY: &str = "The Shop helper isn't connected yet. Your message is saved.";

async fn login(router: axum::Router, username: &str, password: &str) -> SessionCookies {
    let response = send(
        router,
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": username, "password": password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

async fn call(
    router: &axum::Router,
    method: Method,
    path: &str,
    body: Value,
    cookies: &SessionCookies,
) -> (StatusCode, Value) {
    let response = send(
        router.clone(),
        json_request(method, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn read(router: &axum::Router, path: &str, cookies: &SessionCookies) -> (StatusCode, Value) {
    let response = get_authed(router.clone(), path, cookies).await;
    let status = response.status();
    (status, json_body(response).await)
}

/// Owner plus one person per name, each with the given role and job.
async fn shop(
    router: &axum::Router,
    pool: &sqlx::PgPool,
    people: &[(&str, &str, &str)],
) -> (SessionCookies, Vec<SessionCookies>) {
    bootstrap_owner(pool, "agent_owner", OWNER_PASSWORD)
        .await
        .unwrap();
    let owner = login(router.clone(), "agent_owner", OWNER_PASSWORD).await;
    let mut sessions = Vec::new();
    for (name, role, job) in people {
        let (status, body) = call(
            router,
            Method::POST,
            "/api/users",
            json!({"username": name, "password": STAFF_PASSWORD, "role": role}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        sqlx::query("UPDATE users SET job = $2 WHERE username = $1")
            .bind(name)
            .bind(job)
            .execute(pool)
            .await
            .unwrap();
        sessions.push(login(router.clone(), name, STAFF_PASSWORD).await);
    }
    (owner, sessions)
}

/// A chat from before agents were connected: each message with its reply.
async fn old_chat(pool: &sqlx::PgPool, username: &str, agent_id: &str, asked: &[&str]) -> String {
    let id = uuid::Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO agent_chats (id, agent_id, user_id, title, message_count)
         SELECT $1, $2, id, $3, $4 FROM users WHERE username = $5",
    )
    .bind(&id)
    .bind(agent_id)
    .bind(asked[0])
    .bind(i32::try_from(asked.len() * 2).unwrap())
    .bind(username)
    .execute(pool)
    .await
    .unwrap();
    let said = asked
        .iter()
        .flat_map(|text| [("user", *text), ("assistant", OLD_REPLY)]);
    for (sequence, (role, text)) in (1..).zip(said) {
        sqlx::query(
            "INSERT INTO agent_messages (id, chat_id, sequence, role, text)
             VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(&id)
        .bind(sequence)
        .bind(role)
        .bind(text)
        .execute(pool)
        .await
        .unwrap();
    }
    id
}

fn capabilities(me: &Value) -> Vec<String> {
    me["capabilities"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn agents_are_shaped_by_their_manager_and_chats_stay_with_their_person() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, people) = shop(
        &router,
        &pool,
        &[
            ("agent_manager", "accountant", "manager"),
            ("agent_books", "accountant", "accountant"),
            ("agent_till", "cashier", "cashier"),
        ],
    )
    .await;
    let (manager, books, till) = (&people[0], &people[1], &people[2]);

    // Nobody has agents yet; the default settings let the owner and the
    // manager chat, and only the owner manage.
    let (status, empty) = read(&router, "/api/agents", &owner).await;
    assert_eq!(status, StatusCode::OK, "{empty}");
    assert_eq!(empty["agents"], json!([]));
    assert_eq!(
        empty["settings"],
        json!({"keep_days": 90, "allowed_roles": ["owner", "manager"], "version": 1})
    );
    assert_eq!(empty["can_manage"], json!(true));
    let (_, seen) = read(&router, "/api/agents", manager).await;
    assert_eq!(seen["can_manage"], json!(false));
    assert_eq!(
        read(&router, "/api/agents", books).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        read(&router, "/api/agents", till).await.0,
        StatusCode::FORBIDDEN
    );
    let me = read(&router, "/api/auth/me", manager).await.1;
    assert!(!capabilities(&me).contains(&"agents_manage".to_owned()));

    // Create: the first agent is the default; a retry replays.
    let shop_helper = json!({
        "name": "Shop helper", "job": "Answers shop questions", "colour": "#5E6AD2",
        "model": "balanced", "tone": "friendly", "can_read": ["money", "sales", "stock"],
        "always_know": "We close Fridays 11:30-13:30.", "idempotency_key": "agent-1"
    });
    let (status, helper) = call(
        &router,
        Method::POST,
        "/api/agents",
        shop_helper.clone(),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{helper}");
    assert_eq!(helper["is_default"], json!(true));
    assert_eq!(helper["colour"], json!("#5e6ad2"));
    assert_eq!(helper["can_read"], json!(["sales", "stock", "money"]));
    let (status, replay) = call(&router, Method::POST, "/api/agents", shop_helper, &owner).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(replay["id"], helper["id"]);
    assert_eq!(
        call(
            &router,
            Method::POST,
            "/api/agents",
            json!({"name": "Shop helper", "colour": "#2a9bbf", "idempotency_key": "agent-2"}),
            &owner
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    let (status, stock) = call(
        &router,
        Method::POST,
        "/api/agents",
        json!({"name": "Stock helper", "colour": "#2a9bbf", "model": "fast",
               "can_read": ["stock", "purchases"], "idempotency_key": "agent-3"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{stock}");
    assert_eq!(stock["is_default"], json!(false));
    assert_eq!(
        call(
            &router,
            Method::POST,
            "/api/agents",
            json!({"name": "Nope", "colour": "#2a9bbf", "idempotency_key": "agent-4"}),
            manager
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    let helper_id = helper["id"].as_str().unwrap().to_owned();
    let stock_id = stock["id"].as_str().unwrap().to_owned();

    // Setup (instructions, what it always knows) is for managers of agents.
    let (_, managed) = read(&router, "/api/agents", &owner).await;
    assert_eq!(
        managed["agents"][0]["always_know"],
        json!("We close Fridays 11:30-13:30.")
    );
    assert!(managed["agents"][0].get("instructions").is_some());
    let (_, chatting) = read(&router, "/api/agents", manager).await;
    assert!(!chatting["agents"].as_array().unwrap().is_empty());
    for agent in chatting["agents"].as_array().unwrap() {
        assert!(agent.get("instructions").is_none(), "{agent}");
        assert!(agent.get("always_know").is_none(), "{agent}");
        assert!(agent.get("name").is_some());
    }

    // The default stays on; a stale version is a conflict; a change works.
    let (status, _) = call(
        &router,
        Method::POST,
        &format!("/api/agents/{helper_id}/update"),
        json!({"enabled": false, "expected_version": 1}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, switched) = call(
        &router,
        Method::POST,
        &format!("/api/agents/{stock_id}/update"),
        json!({"enabled": false, "tone": "short", "expected_version": 1}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{switched}");
    assert_eq!(
        (switched["enabled"].clone(), switched["version"].clone()),
        (json!(false), json!(2))
    );
    let (status, body) = call(
        &router,
        Method::POST,
        &format!("/api/agents/{stock_id}/update"),
        json!({"tone": "formal", "expected_version": 1}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["details"]["current_version"], json!(2));
    // A switched-off agent leaves the chatters' list.
    let (_, listed) = read(&router, "/api/agents", manager).await;
    assert_eq!(listed["agents"].as_array().unwrap().len(), 1);
    let (_, listed) = read(&router, "/api/agents", &owner).await;
    assert_eq!(listed["agents"].as_array().unwrap().len(), 2);

    // AI is off: a question is refused and nothing of it is kept. Old chats
    // with the old reply stay readable (answers: live_tests_ai_answers.rs).
    let start = |agent: &str, text: &str, key: &str| json!({"agent_id": agent, "text": text, "idempotency_key": key});
    let (status, refused) = call(
        &router,
        Method::POST,
        "/api/agent-chats",
        start(&helper_id, "Who owes us money?", "chat-1"),
        manager,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");
    assert_eq!(refused["error"]["code"], json!("ai_off"));
    assert_eq!(refused["error"]["details"], json!({"owner": false}));
    let (_, none) = read(&router, "/api/agent-chats", manager).await;
    assert_eq!(none["chats"], json!([]));
    let chat_id = old_chat(
        &pool,
        "agent_manager",
        &helper_id,
        &["Who owes us money past the due date?", "And the oldest?"],
    )
    .await;
    let messages_path = format!("/api/agent-chats/{chat_id}/messages");
    let (status, refused) = call(
        &router,
        Method::POST,
        &messages_path,
        json!({"text": "And now?", "idempotency_key": "msg-1"}),
        manager,
    )
    .await;
    assert_eq!(
        (status, &refused["error"]["code"]),
        (StatusCode::CONFLICT, &json!("ai_off"))
    );
    let (status, _) = call(
        &router,
        Method::POST,
        &messages_path,
        json!({"text": "And now?"}),
        manager,
    )
    .await;
    assert!(status.is_client_error(), "a request key is needed");
    // A switched-off agent takes no new chat.
    assert_eq!(
        call(
            &router,
            Method::POST,
            "/api/agent-chats",
            start(&stock_id, "Hello", "chat-2"),
            manager
        )
        .await
        .1["error"]["message"],
        json!("This agent is switched off.")
    );
    // Someone else's chat is not found; a person who may not chat is refused.
    assert_eq!(
        read(&router, &format!("/api/agent-chats/{chat_id}"), &owner)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        read(&router, "/api/agent-chats", till).await.0,
        StatusCode::FORBIDDEN
    );
    let (_, opened) = read(&router, &format!("/api/agent-chats/{chat_id}"), manager).await;
    assert_eq!(opened["messages"].as_array().unwrap().len(), 4);
    assert_eq!(opened["messages"][1]["text"], json!(OLD_REPLY));
    assert_eq!(
        (&opened["answer"], &opened["low"]),
        (&Value::Null, &Value::Null)
    );
    let (_, fav) = call(
        &router,
        Method::POST,
        &format!("/api/agent-chats/{chat_id}/favourite"),
        json!({"favourite": true}),
        manager,
    )
    .await;
    assert_eq!(fav["favourite"], json!(true));
    // No toggle: an empty body is refused and a retry lands the same way.
    let (status, _) = call(
        &router,
        Method::POST,
        &format!("/api/agent-chats/{chat_id}/favourite"),
        json!({}),
        manager,
    )
    .await;
    assert!(status.is_client_error(), "{status}");
    let (_, again) = call(
        &router,
        Method::POST,
        &format!("/api/agent-chats/{chat_id}/favourite"),
        json!({"favourite": true}),
        manager,
    )
    .await;
    assert_eq!(again["favourite"], json!(true));
    for text in ["Stock count", "What sold today"] {
        old_chat(&pool, "agent_manager", &helper_id, &[text]).await;
    }
    let (_, found) = read(&router, "/api/agent-chats?q=oldest", manager).await;
    assert_eq!(found["chats"].as_array().unwrap().len(), 1);
    let (_, all) = read(
        &router,
        &format!("/api/agent-chats?agent={helper_id}"),
        manager,
    )
    .await;
    assert_eq!(all["chats"].as_array().unwrap().len(), 3);
    assert_eq!(all["chats"][0]["title"], json!("What sold today"));
    assert!(all["next_cursor"].is_null());

    // Settings: the till may chat once its job is allowed; the owner stays.
    let (status, settings) = call(
        &router,
        Method::PUT,
        "/api/agent-settings",
        json!({"keep_days": 30, "allowed_roles": ["cashier", "manager"], "expected_version": 1}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{settings}");
    assert_eq!(
        settings["allowed_roles"],
        json!(["owner", "manager", "cashier"])
    );
    assert_eq!(
        read(&router, "/api/agent-chats", till).await.0,
        StatusCode::OK
    );
    assert_eq!(
        call(
            &router,
            Method::PUT,
            "/api/agent-settings",
            json!({"keep_days": 7, "allowed_roles": [], "expected_version": 2}),
            &owner
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );

    // Retention: a chat older than keep_days is cleared, never deleted.
    sqlx::query(
        "UPDATE agent_chats SET last_message_at = now() - interval '31 days' WHERE id = $1",
    )
    .bind(&chat_id)
    .execute(&pool)
    .await
    .unwrap();
    let (_, kept) = read(&router, "/api/agent-chats", manager).await;
    assert_eq!(kept["chats"].as_array().unwrap().len(), 2);
    assert_eq!(
        read(&router, &format!("/api/agent-chats/{chat_id}"), manager)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    let stored: i64 = sqlx::query_scalar("SELECT count(*) FROM agent_messages WHERE chat_id = $1")
        .bind(&chat_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stored, 4);
    assert!(
        sqlx::query("DELETE FROM agent_messages")
            .execute(&pool)
            .await
            .is_err()
    );

    // Clear removes every saved chat for everyone.
    assert_eq!(
        call(
            &router,
            Method::POST,
            "/api/agent-chats/clear",
            json!({}),
            manager
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    // A body that cannot be read clears nothing.
    let (parts, _) = json_request(
        Method::POST,
        "/api/agent-chats/clear",
        json!({}),
        Some(&owner),
        true,
    )
    .into_parts();
    let garbled = send(
        router.clone(),
        axum::http::Request::from_parts(parts, axum::body::Body::from("{not json")),
    )
    .await;
    assert_eq!(garbled.status(), StatusCode::BAD_REQUEST);
    let (status, cleared) = call(
        &router,
        Method::POST,
        "/api/agent-chats/clear",
        json!({}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(cleared, json!({"cleared": 2}));
    assert_eq!(
        read(&router, "/api/agent-chats", manager).await.1["chats"],
        json!([])
    );

    // A full chat takes no more; one with room for a question and its answer
    // goes on (here to the refusal that AI is off).
    let words: Vec<String> = (1..=105).map(|n| format!("Long talk {n}")).collect();
    let words: Vec<&str> = words.iter().map(String::as_str).collect();
    for (pairs, code) in [(99, "ai_off"), (100, "chat_full"), (105, "chat_full")] {
        let long = old_chat(&pool, "agent_manager", &helper_id, &words[..pairs]).await;
        let (status, refused) = call(
            &router,
            Method::POST,
            &format!("/api/agent-chats/{long}/messages"),
            json!({"text": "And now?", "idempotency_key": format!("long-{pairs}")}),
            manager,
        )
        .await;
        assert_eq!(
            (status, &refused["error"]["code"]),
            (StatusCode::CONFLICT, &json!(code))
        );
        // It is read whole, or its newest messages when it is older than the limit.
        let (_, opened) = read(&router, &format!("/api/agent-chats/{long}"), manager).await;
        let shown = opened["messages"].as_array().unwrap();
        assert_eq!(shown.len(), (pairs * 2).min(200));
        assert_eq!(
            shown[shown.len() - 2]["text"],
            json!(format!("Long talk {pairs}"))
        );
    }

    // Searches are counted per person; the plain list is not a search.
    let mut answers = Vec::new();
    while answers.last() != Some(&StatusCode::TOO_MANY_REQUESTS) && answers.len() < 200 {
        answers.push(read(&router, "/api/agent-chats?q=oldest", manager).await.0);
    }
    assert_eq!(answers.pop(), Some(StatusCode::TOO_MANY_REQUESTS));
    assert!(answers.iter().all(|status| *status == StatusCode::OK));
    for (path, who) in [
        ("/api/agent-chats?q=%20", manager),
        ("/api/agent-chats?q=oldest", &owner),
    ] {
        assert_eq!(read(&router, path, who).await.0, StatusCode::OK);
    }

    // Archive and restore through the trash; the default needs a successor.
    assert_eq!(
        call(
            &router,
            Method::POST,
            &format!("/api/agents/{helper_id}/archive"),
            json!({"expected_version": 1}),
            &owner
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    let (status, archived) = call(
        &router,
        Method::POST,
        &format!("/api/agents/{stock_id}/archive"),
        json!({"expected_version": 2}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{archived}");
    let (_, trash) = read(&router, "/api/trash", &owner).await;
    assert_eq!(trash["items"][0]["kind"], json!("agent"));
    assert_eq!(trash["items"][0]["name"], json!("Stock helper"));
    let (status, restored) = call(
        &router,
        Method::POST,
        &format!("/api/agents/{stock_id}/restore"),
        json!({"expected_version": 3}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    assert!(restored["archived_at"].is_null());

    // The owner hands agents to the manager.
    let (_, users) = read(&router, "/api/users", &owner).await;
    let manager_row = users
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["username"] == json!("agent_manager"))
        .unwrap()
        .clone();
    let (status, body) = call(
        &router,
        Method::PUT,
        &format!("/api/business/staff/{}/permissions", manager_row["id"].as_str().unwrap()),
        json!({"overrides": {"agents_manage": true}, "expected_permissions_version": manager_row["permissions_version"], "current_password": OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (_, seen) = read(&router, "/api/agents", manager).await;
    assert_eq!(seen["can_manage"], json!(true));
    let (status, _) = call(
        &router,
        Method::POST,
        &format!("/api/agents/{stock_id}/update"),
        json!({"is_default": true, "enabled": true, "expected_version": 4}),
        manager,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, listed) = read(&router, "/api/agents", manager).await;
    let defaults: Vec<&Value> = listed["agents"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|agent| agent["is_default"] == json!(true))
        .collect();
    assert_eq!(defaults.len(), 1);
    assert_eq!(defaults[0]["id"], json!(stock_id));
    // A cashier can never be given agents.
    let (_, users) = read(&router, "/api/users", &owner).await;
    let till_row = users
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["username"] == json!("agent_till"))
        .unwrap()
        .clone();
    let (status, _) = call(
        &router,
        Method::PUT,
        &format!("/api/business/staff/{}/permissions", till_row["id"].as_str().unwrap()),
        json!({"overrides": {"agents_manage": true}, "expected_permissions_version": till_row["permissions_version"], "current_password": OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn job_defaults_apply_where_a_person_has_no_adjustment_of_their_own() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, people) = shop(
        &router,
        &pool,
        &[
            ("till_one", "cashier", "cashier"),
            ("till_two", "cashier", "cashier"),
            ("books_one", "accountant", "accountant"),
        ],
    )
    .await;
    let (one, two, books) = (&people[0], &people[1], &people[2]);

    let (status, start) = read(&router, "/api/business/job-permissions", &owner).await;
    assert_eq!(status, StatusCode::OK, "{start}");
    assert_eq!(start["version"], json!(1));
    let cashier = start["jobs"]
        .as_array()
        .unwrap()
        .iter()
        .find(|job| job["job"] == json!("cashier"))
        .unwrap();
    assert_eq!(
        cashier,
        &json!({"job": "cashier", "label": "Cashier", "base_role": "cashier", "member_count": 2, "custom": false})
    );
    // Price changes and earlier dates are per-person only: not in the matrix.
    assert!(start["grants"]["cashier"].get("price_override").is_none());
    assert!(
        !start["capabilities"]
            .as_array()
            .unwrap()
            .contains(&json!("backdate"))
    );
    assert_eq!(start["grants"]["cashier"]["party_write"], json!(true));
    assert_eq!(start["grants"]["manager"]["agents_manage"], json!(false));
    assert_eq!(
        read(&router, "/api/business/job-permissions", books)
            .await
            .0,
        StatusCode::FORBIDDEN
    );

    // Till two keeps its own "yes" for customer changes.
    let (_, users) = read(&router, "/api/users", &owner).await;
    let two_row = users
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["username"] == json!("till_two"))
        .unwrap()
        .clone();
    let (status, _) = call(
        &router,
        Method::PUT,
        &format!("/api/business/staff/{}/permissions", two_row["id"].as_str().unwrap()),
        json!({"overrides": {"party_write": false}, "expected_permissions_version": two_row["permissions_version"], "current_password": OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    sqlx::query(
        "UPDATE staff_permission_overrides SET allowed = TRUE WHERE permission = 'party_write'",
    )
    .execute(&pool)
    .await
    .unwrap();

    // A job default never grants price changes or earlier dates.
    let (status, refused) = call(
        &router,
        Method::PUT,
        "/api/business/job-permissions",
        json!({"grants": {"cashier": {"price_override": true}}, "expected_version": 1, "current_password": OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    assert_eq!(
        refused["error"]["details"]["fields"]["cashier.price_override"],
        json!("per_person_only"),
        "{refused}"
    );

    // A job default changes everyone in the job, so changing or resetting
    // it needs the owner's password, like a change for one person.
    for body in [
        json!({"grants": {"cashier": {"party_write": false}}, "expected_version": 1}),
        json!({"grants": {"cashier": {"party_write": false}}, "expected_version": 1, "current_password": ""}),
        json!({"grants": {"cashier": {"party_write": false}}, "expected_version": 1, "current_password": "not the owner password"}),
    ] {
        let reset =
            json!({"expected_version": 1, "current_password": body.get("current_password")});
        let reset = if body.get("current_password").is_none() {
            json!({"expected_version": 1})
        } else {
            reset
        };
        assert_eq!(
            call(
                &router,
                Method::PUT,
                "/api/business/job-permissions",
                body,
                &owner
            )
            .await
            .0,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            call(
                &router,
                Method::POST,
                "/api/business/job-permissions/reset",
                reset,
                &owner
            )
            .await
            .0,
            StatusCode::UNAUTHORIZED
        );
    }

    // Cashiers now start without customer changes or returns.
    let (status, changed) = call(
        &router,
        Method::PUT,
        "/api/business/job-permissions",
        json!({"grants": {"cashier": {"party_write": false, "sale_return": false}}, "expected_version": 1, "current_password": OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{changed}");
    assert_eq!(changed["version"], json!(2));
    assert_eq!(changed["grants"]["cashier"]["party_write"], json!(false));
    let one_caps = capabilities(&read(&router, "/api/auth/me", one).await.1);
    assert!(!one_caps.contains(&"party_write".to_owned()));
    assert!(!one_caps.contains(&"sale_return".to_owned()));
    assert!(!one_caps.contains(&"price_override".to_owned()));
    let two_caps = capabilities(&read(&router, "/api/auth/me", two).await.1);
    assert!(two_caps.contains(&"party_write".to_owned()));
    assert!(!two_caps.contains(&"sale_return".to_owned()));
    // The team list shows the job's value as the default.
    let (_, users) = read(&router, "/api/users", &owner).await;
    let one_row = users
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["username"] == json!("till_one"))
        .unwrap()
        .clone();
    let price = one_row["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|view| view["key"] == json!("party_write"))
        .unwrap()
        .clone();
    assert_eq!(
        (price["allowed"].clone(), price["default"].clone()),
        (json!(false), json!(false))
    );

    // Refused: what a cashier can never have, an unknown job, a stale version.
    let (status, refused) = call(
        &router,
        Method::PUT,
        "/api/business/job-permissions",
        json!({"grants": {"cashier": {"catalog_write": true}}, "expected_version": 2, "current_password": OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    assert_eq!(
        call(
            &router,
            Method::PUT,
            "/api/business/job-permissions",
            json!({"grants": {"chef": {}}, "expected_version": 2, "current_password": OWNER_PASSWORD}),
            &owner
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        call(
            &router,
            Method::PUT,
            "/api/business/job-permissions",
            json!({"grants": {"waiter": {"sale_return": true}}, "expected_version": 1, "current_password": OWNER_PASSWORD}),
            &owner
        )
        .await
        .0,
        StatusCode::CONFLICT
    );

    // Reset goes back to the built-in defaults.
    let (status, reset) = call(
        &router,
        Method::POST,
        "/api/business/job-permissions/reset",
        json!({"expected_version": 2, "current_password": OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{reset}");
    assert_eq!(reset["version"], json!(3));
    let one_caps = capabilities(&read(&router, "/api/auth/me", one).await.1);
    assert!(one_caps.contains(&"party_write".to_owned()));
    assert!(one_caps.contains(&"sale_return".to_owned()));
    let actions: Vec<String> = sqlx::query_scalar(
        "SELECT action FROM audit_events WHERE action LIKE 'job_permissions.%' ORDER BY occurred_at",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        actions,
        vec!["job_permissions.update", "job_permissions.reset"]
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn notification_choices_keep_the_existing_email_switches_in_step() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, _) = shop(&router, &pool, &[]).await;

    let (status, start) = read(&router, "/api/notification-preferences", &owner).await;
    assert_eq!(status, StatusCode::OK, "{start}");
    assert_eq!(start["version"], json!(1));
    assert_eq!(
        start["events"]["payment_received"],
        json!({"in_app": true, "email": true})
    );
    assert_eq!(
        start["events"]["online_order"],
        json!({"in_app": true, "email": false})
    );
    assert_eq!(
        start["daily_summary"],
        json!({"enabled": false, "time": "08:00"})
    );

    let (status, saved) = call(
        &router,
        Method::PUT,
        "/api/notification-preferences",
        json!({
            "events": {"payment_received": {"in_app": true, "email": false},
                       "item_low": {"in_app": false, "email": true}},
            "weekly_summary": true,
            "quiet_hours": {"enabled": true, "from": "21:30", "to": "06:00"},
            "expected_version": 1
        }),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["version"], json!(2));
    assert_eq!(
        saved["events"]["item_low"],
        json!({"in_app": false, "email": true})
    );
    // The old page reads the same switch.
    let (_, old) = read(&router, "/api/account/notifications", &owner).await;
    assert_eq!(old["payment_received"], json!(false));
    assert_eq!(old["weekly_summary"], json!(true));
    // And writing there moves the grid on.
    let (status, _) = call(
        &router,
        Method::PUT,
        "/api/account/notifications",
        json!({"payment_received": true, "invoice_overdue": false, "quote_decided": true, "weekly_summary": true}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, now) = read(&router, "/api/notification-preferences", &owner).await;
    assert_eq!(now["version"], json!(3));
    assert_eq!(now["events"]["invoice_overdue"]["email"], json!(false));
    assert_eq!(
        now["events"]["item_low"],
        json!({"in_app": false, "email": true})
    );
    assert_eq!(now["quiet_hours"]["from"], json!("21:30"));

    // A preset sets every event; stale versions and bad times are refused.
    assert_eq!(
        call(
            &router,
            Method::PUT,
            "/api/notification-preferences",
            json!({"preset_email": "none", "expected_version": 2}),
            &owner
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    let (_, none) = call(
        &router,
        Method::PUT,
        "/api/notification-preferences",
        json!({"preset_email": "none", "expected_version": 3}),
        &owner,
    )
    .await;
    assert!(
        none["events"]
            .as_object()
            .unwrap()
            .values()
            .all(|channels| channels["email"] == json!(false))
    );
    let (_, old) = read(&router, "/api/account/notifications", &owner).await;
    assert_eq!(old["quote_decided"], json!(false));
    assert_eq!(
        call(
            &router,
            Method::PUT,
            "/api/notification-preferences",
            json!({"daily_summary": {"enabled": true, "time": "25:00"}, "expected_version": 4}),
            &owner
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
}

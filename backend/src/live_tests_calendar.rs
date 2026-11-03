//! Shop calendar on owned disposable databases only. Never execute these
//! against a developer or production database.
use std::collections::BTreeSet;

use axum::http::{Method, StatusCode};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::domain::calendar::{AppDateAccess, MAX_EVENTS, StaffNames, calendar_range};
use crate::live_tests_staff_permissions::managed_member;
use crate::tenancy::CanonicalRole;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, fixture_transaction, get_authed,
    json_body, json_request, send,
};
use crate::{AppState, bootstrap_owner};

const PASSWORD: &str = "correct-horse-battery";

async fn call(
    router: &axum::Router,
    path: &str,
    body: Value,
    cookies: &SessionCookies,
) -> (StatusCode, Value) {
    let response = send(
        router.clone(),
        json_request(Method::POST, path, body, Some(cookies), true),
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

async fn login(router: &axum::Router, username: &str) -> SessionCookies {
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": username, "password": PASSWORD}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK, "login {username}");
    cookies_from(&response)
}

struct Staff {
    owner: SessionCookies,
    accountant: SessionCookies,
    cashier: SessionCookies,
    accountant_id: String,
}

async fn staff(router: &axum::Router, pool: &PgPool) -> Staff {
    bootstrap_owner(pool, "owner", PASSWORD)
        .await
        .expect("bootstrap owner");
    let owner = login(router, "owner").await;
    for (username, role) in [("acct", "accountant"), ("till", "cashier")] {
        let (status, body) = call(
            router,
            "/api/users",
            json!({"username": username, "password": PASSWORD, "role": role}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let accountant_id = sqlx::query_scalar("SELECT id FROM users WHERE username = 'acct'")
        .fetch_one(pool)
        .await
        .unwrap();
    Staff {
        accountant: login(router, "acct").await,
        cashier: login(router, "till").await,
        owner,
        accountant_id,
    }
}

fn timed(id: &str, key: &str, title: &str, start: &str, end: &str) -> Value {
    json!({"id": id, "idempotency_key": key, "title": title, "all_day": false,
        "start": start, "end": end})
}

fn all_day(id: &str, key: &str, start: &str, end: &str) -> Value {
    json!({"id": id, "idempotency_key": key, "title": "All day", "all_day": true,
        "start": start, "end": end})
}

fn ids(list: &Value) -> BTreeSet<String> {
    list.as_array()
        .unwrap()
        .iter()
        .map(|item| item["id"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn live_tests_calendar_event_lifecycle() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    let people = staff(&router, &pool).await;

    // Create: trimmed, normalized, every key present.
    let mut body = timed(
        "ev-lifecycle-1",
        "key-1",
        "  Stock count  ",
        "2026-11-10T09:00+03:00",
        "2026-11-10T10:00:00+03:00",
    );
    body["color"] = json!("emerald");
    body["description"] = json!("   ");
    body["exdates"] = json!([]);
    body["reminders"] = json!([{"minutesBefore": 15}, {"minutes_before": -5, "method": "email"}]);
    body["attendees"] = json!([{"email": " guest@example.com "}]);
    body["resource_user_id"] = json!(people.accountant_id);
    body["time_zone"] = json!("Asia/Qatar");
    let (status, created) = call(
        &router,
        "/api/calendar/events",
        body.clone(),
        &people.cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["title"], "Stock count");
    assert_eq!(created["start"], "2026-11-10T09:00+03:00");
    assert_eq!(created["end"], "2026-11-10T10:00:00+03:00");
    assert_eq!(created["version"], 1);
    assert_eq!(created["created_by_name"], "till");
    assert_eq!(created["updated_by_name"], "till");
    assert_eq!(created["description"], Value::Null);
    assert_eq!(created["exdates"], Value::Null);
    assert_eq!(created["rrule"], Value::Null);
    assert_eq!(created["busy"], Value::Null);
    assert_eq!(
        created["reminders"],
        json!([{"minutes_before": 15, "method": null}, {"minutes_before": -5, "method": "email"}])
    );
    assert_eq!(
        created["attendees"],
        json!([{"email": "guest@example.com", "name": null, "status": null, "optional": null}])
    );
    assert_eq!(created["resource_user_id"], json!(people.accountant_id));
    for key in [
        "location",
        "meeting_url",
        "calendar_id",
        "recurrence_id",
        "organizer",
        "created_at",
        "updated_at",
        "created_by_user_id",
    ] {
        assert!(created.get(key).is_some(), "{key} present");
    }

    // Replay, mismatch, id reuse.
    let (status, replay) = call(
        &router,
        "/api/calendar/events",
        body.clone(),
        &people.cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(replay["created_at"], created["created_at"]);
    let mut changed = body.clone();
    changed["title"] = json!("Other");
    let (status, error) = call(&router, "/api/calendar/events", changed, &people.cashier).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "idempotency_mismatch");
    let mut reused = body.clone();
    reused["idempotency_key"] = json!("key-2");
    let (status, error) = call(&router, "/api/calendar/events", reused, &people.owner).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "conflict");

    // Validation.
    let good = timed(
        "ev-valid-01",
        "key-v",
        "Valid",
        "2026-11-10T09:00:00Z",
        "2026-11-10T10:00:00Z",
    );
    let mut cases: Vec<(&str, Value)> = Vec::new();
    let mut case = good.clone();
    case["id"] = json!("bad id");
    cases.push(("bad id", case));
    let mut case = good.clone();
    case["title"] = json!("   ");
    cases.push(("empty title", case));
    let mut case = good.clone();
    case["end"] = json!("2026-11-10T08:00:00Z");
    cases.push(("end before start", case));
    cases.push((
        "all-day end not after start",
        all_day("ev-valid-01", "key-v", "2026-11-10", "2026-11-10"),
    ));
    let mut case = good.clone();
    case["color"] = json!("orange");
    cases.push(("bad colour", case));
    let mut case = good.clone();
    case["reminders"] = json!(vec![json!({"minutes_before": 5}); 11]);
    cases.push(("11 reminders", case));
    let mut case = good.clone();
    case["attendees"] = json!(vec![json!({"email": "a@example.com"}); 51]);
    cases.push(("51 attendees", case));
    let mut case = good.clone();
    case["exdates"] = json!(vec![json!("2026-11-10"); 501]);
    cases.push(("501 exdates", case));
    let mut case = good.clone();
    case["time_zone"] = json!("Mars/Olympus");
    cases.push(("unknown zone", case));
    let mut case = good.clone();
    case["resource_user_id"] = json!("no-such-user");
    cases.push(("unknown lane person", case));
    let mut case = good.clone();
    case["surprise"] = json!(true);
    cases.push(("unknown field", case));
    let mut case = good.clone();
    case.as_object_mut().unwrap().remove("idempotency_key");
    cases.push(("missing key", case));
    let mut case = good.clone();
    case["expected_version"] = json!(1);
    cases.push(("version on create", case));
    for (name, case) in cases {
        let (status, error) = call(&router, "/api/calendar/events", case, &people.owner).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{name}: {error}");
        assert_eq!(error["error"]["code"], "validation_failed", "{name}");
    }
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM calendar_events WHERE id = 'ev-valid-01')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(!exists);

    // Any staff member edits any event; all-day dates resolve in the shop zone.
    let mut update = all_day("ev-lifecycle-1", "unused", "2026-11-11", "2026-11-12");
    update.as_object_mut().unwrap().remove("idempotency_key");
    update["expected_version"] = json!(1);
    update["title"] = json!("Stock count moved");
    let (status, updated) = call(
        &router,
        "/api/calendar/events/ev-lifecycle-1/update",
        update.clone(),
        &people.owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(updated["version"], 2);
    assert_eq!(updated["all_day"], true);
    assert_eq!(updated["start"], "2026-11-11");
    assert_eq!(updated["created_by_name"], "till");
    assert_eq!(updated["updated_by_name"], "owner");
    assert_eq!(
        updated["reminders"],
        Value::Null,
        "update replaces every field"
    );
    let resolved: bool = sqlx::query_scalar(
        "SELECT range_start = ('2026-11-11'::timestamp AT TIME ZONE business_time_zone())
            AND range_end = ('2026-11-12'::timestamp AT TIME ZONE business_time_zone())
         FROM calendar_events WHERE id = 'ev-lifecycle-1'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(resolved);
    let (status, error) = call(
        &router,
        "/api/calendar/events/ev-lifecycle-1/update",
        update.clone(),
        &people.accountant,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "version_conflict");
    assert_eq!(error["error"]["details"]["current_version"], 2);
    let mut mismatched = update.clone();
    mismatched["id"] = json!("ev-other-0001");
    mismatched["expected_version"] = json!(2);
    let (status, _) = call(
        &router,
        "/api/calendar/events/ev-lifecycle-1/update",
        mismatched,
        &people.accountant,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let mut unknown = update.clone();
    unknown.as_object_mut().unwrap().remove("id");
    let (status, _) = call(
        &router,
        "/api/calendar/events/ev-unknown-01/update",
        unknown,
        &people.accountant,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Remove: others' events are refused for non-owners; stale versions conflict.
    let (status, error) = call(
        &router,
        "/api/calendar/events/ev-lifecycle-1/remove",
        json!({"expected_version": 2}),
        &people.accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{error}");
    let (status, error) = call(
        &router,
        "/api/calendar/events/ev-lifecycle-1/remove",
        json!({"expected_version": 1}),
        &people.cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "version_conflict");
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/calendar/events/ev-lifecycle-1/remove",
            json!({"expected_version": 2}),
            Some(&people.cashier),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::NO_CONTENT);

    // Removed events are hidden, frozen and not replayed.
    let mut stale = update.clone();
    stale["expected_version"] = json!(2);
    for (path, body) in [
        ("/api/calendar/events/ev-lifecycle-1/update", stale),
        (
            "/api/calendar/events/ev-lifecycle-1/remove",
            json!({"expected_version": 2}),
        ),
    ] {
        let (status, _) = call(&router, path, body, &people.owner).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{path}");
    }
    let (status, _) = call(
        &router,
        "/api/calendar/events",
        body.clone(),
        &people.cashier,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, range) = read(
        &router,
        "/api/calendar?from=2026-11-01&to=2026-12-01",
        &people.owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(!ids(&range["events"]).contains("ev-lifecycle-1"));

    // The owner removes anyone's event.
    let (status, other) = call(
        &router,
        "/api/calendar/events",
        timed(
            "ev-lifecycle-2",
            "key-acct",
            "Bank visit",
            "2026-11-12T09:00:00Z",
            "2026-11-12T09:30:00Z",
        ),
        &people.accountant,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{other}");
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/calendar/events/ev-lifecycle-2/remove",
            json!({"expected_version": 1}),
            Some(&people.owner),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::NO_CONTENT);

    // The database refuses deletes, changes to removed rows and identity edits.
    let (status, live) = call(
        &router,
        "/api/calendar/events",
        timed(
            "ev-lifecycle-3",
            "key-3",
            "Delivery",
            "2026-11-13T09:00:00Z",
            "2026-11-13T09:30:00Z",
        ),
        &people.owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{live}");
    for statement in [
        "UPDATE calendar_events SET title = 'Changed' WHERE id = 'ev-lifecycle-1'",
        "DELETE FROM calendar_events WHERE id = 'ev-lifecycle-3'",
        "TRUNCATE calendar_events",
        "UPDATE calendar_events SET created_by_user_id = (SELECT id FROM users WHERE username = 'acct') WHERE id = 'ev-lifecycle-3'",
        "UPDATE calendar_events SET idempotency_key = 'other' WHERE id = 'ev-lifecycle-3'",
    ] {
        assert!(
            sqlx::query(statement).execute(&pool).await.is_err(),
            "{statement}"
        );
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM calendar_events")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 3);

    // Audit rows carry a safe summary only.
    let audits: Vec<(String, Value)> = sqlx::query_as(
        "SELECT action, payload FROM audit_events
         WHERE entity_type = 'calendar_event' AND entity_id = 'ev-lifecycle-1'
         ORDER BY occurred_at, id",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    let actions: Vec<&str> = audits.iter().map(|(action, _)| action.as_str()).collect();
    assert_eq!(
        actions,
        [
            "calendar_event.create",
            "calendar_event.update",
            "calendar_event.remove"
        ]
    );
    for (_, payload) in &audits {
        let text = payload.to_string();
        assert!(!text.contains("Stock count") && !text.contains("guest@example.com"));
    }

    // Two people racing for one new id: one event, one plain conflict.
    let (first, second) = tokio::join!(
        call(
            &router,
            "/api/calendar/events",
            timed(
                "ev-race-0001",
                "key-race-acct",
                "Race",
                "2026-11-14T09:00:00Z",
                "2026-11-14T09:30:00Z",
            ),
            &people.accountant,
        ),
        call(
            &router,
            "/api/calendar/events",
            timed(
                "ev-race-0001",
                "key-race-till",
                "Race",
                "2026-11-14T09:00:00Z",
                "2026-11-14T09:30:00Z",
            ),
            &people.cashier,
        ),
    );
    let mut statuses = [first.0, second.0];
    statuses.sort();
    assert_eq!(
        statuses,
        [StatusCode::CREATED, StatusCode::CONFLICT],
        "{first:?} {second:?}"
    );
    let loser = if first.0 == StatusCode::CONFLICT {
        &first.1
    } else {
        &second.1
    };
    assert_eq!(loser["error"]["code"], "conflict");
    let creates: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events
         WHERE entity_type = 'calendar_event' AND entity_id = 'ev-race-0001'
           AND action = 'calendar_event.create'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(creates, 1);
}

async fn seed_app_dates(pool: &PgPool) {
    let owner: String = sqlx::query_scalar("SELECT id FROM users WHERE username = 'owner'")
        .fetch_one(pool)
        .await
        .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status)
            VALUES('cal-period','Calendar','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES
            ('cal-customer','Calendar Customer',TRUE,FALSE,TRUE),
            ('cal-supplier','Calendar Supplier',FALSE,TRUE,TRUE),
            ('cal-gone','Gone Customer',TRUE,FALSE,FALSE);
         INSERT INTO products (id, name, brand) VALUES
            ('cal-phone','Phone','Acme'), ('cal-milk','Milk','Dairy');
         INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default, required_identifier_kind)
            VALUES ('cal-phone-v','cal-phone','CAL-PHONE','Phone 128 GB','serialized','new','imei');
         INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default)
            VALUES ('cal-milk-v','cal-milk','CAL-MILK','Milk','quantity','new');",
    )
    .execute(pool)
    .await
    .expect("seed parties and catalog");

    let mut fixture = fixture_transaction(pool).await;
    for (id, doc_type, party) in [
        ("cal-sale", "sale", "cal-customer"),
        ("cal-paid", "sale", "cal-customer"),
        ("cal-bill", "supplier_purchase", "cal-supplier"),
    ] {
        sqlx::query(
            "INSERT INTO documents (
                id,doc_type,status,doc_number,period_id,party_id,posted_at,posted_by_user_id,created_by_user_id
             ) VALUES ($1,$2,'posted',upper($1),'cal-period',$3,now(),$4,$4)",
        )
        .bind(id)
        .bind(doc_type)
        .bind(party)
        .bind(&owner)
        .execute(&mut *fixture)
        .await
        .expect("insert document");
    }
    for (id, party, kind, document, open, due) in [
        (
            "cal-se-1",
            "cal-customer",
            "receivable",
            "cal-sale",
            50,
            "2026-12-10",
        ),
        (
            "cal-se-2",
            "cal-customer",
            "receivable",
            "cal-paid",
            0,
            "2026-12-11",
        ),
        (
            "cal-se-3",
            "cal-supplier",
            "payable",
            "cal-bill",
            30,
            "2026-12-12",
        ),
    ] {
        sqlx::query(
            "INSERT INTO subledger_entries(
                id,party_id,entry_kind,document_id,amount,open_amount,
                payment_terms_days_snapshot,due_on,payment_terms_snapshot_source
             ) VALUES($1,$2,$3,$4,50,$5,30,$6::date,'captured_at_posting')",
        )
        .bind(id)
        .bind(party)
        .bind(kind)
        .bind(document)
        .bind(open)
        .bind(due)
        .execute(&mut *fixture)
        .await
        .expect("insert subledger entry");
    }
    sqlx::query(
        "INSERT INTO inventory_lots(id,variant_id,supplier_id,supplier_lot_code,expiry_date,created_by_user_id)
         VALUES ('cal-lot','cal-milk-v','cal-supplier','B-77','2026-12-22',$1),
                ('cal-lot-empty','cal-milk-v','cal-supplier','B-78','2026-12-23',$1)",
    )
    .bind(&owner)
    .execute(&mut *fixture)
    .await
    .expect("insert lots");
    for (id, lot, quantity) in [
        ("cal-lot-in", "cal-lot", 5),
        ("cal-empty-in", "cal-lot-empty", 2),
        ("cal-empty-out", "cal-lot-empty", -2),
    ] {
        sqlx::query(
            "INSERT INTO inventory_lot_events(id,variant_id,location_id,lot_id,quantity,event_kind,created_by_user_id)
             SELECT $1,'cal-milk-v',id,$2,$3,'fixture_history',$4 FROM inventory_locations ORDER BY id LIMIT 1",
        )
        .bind(id)
        .bind(lot)
        .bind(quantity)
        .bind(&owner)
        .execute(&mut *fixture)
        .await
        .expect("insert lot event");
    }
    fixture.commit().await.unwrap();

    sqlx::raw_sql(
        "INSERT INTO sales_work_items (id, work_number, kind, status, party_id, created_by_user_id, idempotency_key, payload_hash)
            VALUES ('cal-quote','QT-90','quotation','issued','cal-customer',(SELECT id FROM users WHERE username='owner'),'cal-quote','h'),
                   ('cal-quote-declined','QT-91','quotation','issued','cal-customer',(SELECT id FROM users WHERE username='owner'),'cal-quote-2','h');
         INSERT INTO quote_revisions (id, work_item_id, business_id, revision_number, issued_work_version,
                snapshot_hash, public_snapshot, state, expires_at, issued_by_user_id, issued_at)
            VALUES ('cal-rev','cal-quote','legacy-public',1,1,repeat('a',64),'{}','pending',
                    '2026-12-15T10:00:00Z',(SELECT id FROM users WHERE username='owner'),'2026-11-01T00:00:00Z'),
                   ('cal-rev-2','cal-quote-declined','legacy-public',1,1,repeat('b',64),'{}','declined',
                    '2026-12-16T10:00:00Z',(SELECT id FROM users WHERE username='owner'),'2026-11-01T00:00:00Z');
         UPDATE sales_work_items SET quote_revision_id = 'cal-rev' WHERE id = 'cal-quote';
         UPDATE sales_work_items SET quote_revision_id = 'cal-rev-2' WHERE id = 'cal-quote-declined';
         INSERT INTO party_notes (id, party_id, body, follow_up_on, created_by_user_id) VALUES
            ('cal-note','cal-customer','  Call about the deposit
second line','2026-12-05',(SELECT id FROM users WHERE username='owner')),
            ('cal-note-gone','cal-gone','Inactive party','2026-12-06',(SELECT id FROM users WHERE username='owner'));
         INSERT INTO devices (id, variant_id, condition_at_acquisition, status)
            VALUES ('cal-device','cal-phone-v','new','sold');
         INSERT INTO device_identifiers (id, device_id, identifier_type, value, manufacturer_scope) VALUES
            ('cal-serial','cal-device','serial','SN-1','Acme'),
            ('cal-imei','cal-device','imei','356000000000001',NULL);
         INSERT INTO device_warranties (id, device_id, sale_document_id, starts_on, ends_on, coverage_text, status) VALUES
            ('cal-warranty','cal-device','cal-sale','2025-12-20','2026-12-20','One year','active'),
            ('cal-warranty-void','cal-device','cal-sale','2025-12-21','2026-12-21','Voided','voided');",
    )
    .execute(pool)
    .await
    .expect("seed quotes, notes and warranties");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn live_tests_calendar_range_people_and_app_dates() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    let people = staff(&router, &pool).await;

    // Range rules.
    for path in [
        "/api/calendar",
        "/api/calendar?from=2026-12-01",
        "/api/calendar?from=2026-12-01&to=2026-12-01",
        "/api/calendar?from=2026-12-02&to=2026-12-01",
        "/api/calendar?from=2026-01-01&to=2027-02-06",
        "/api/calendar?from=2026-12&to=2027-01-01",
    ] {
        let (status, error) = read(&router, path, &people.cashier).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{path}");
        assert_eq!(error["error"]["code"], "validation_failed", "{path}");
    }

    let mut recurring = timed(
        "ev-weekly-01",
        "k-weekly",
        "Weekly stock check",
        "2026-01-05T09:00:00+03:00",
        "2026-01-05T10:00:00+03:00",
    );
    recurring["rrule"] = json!("FREQ=WEEKLY;BYDAY=MO");
    recurring["exdates"] = json!(["2026-12-07T09:00:00+03:00"]);
    let mut later_recurring = timed(
        "ev-weekly-02",
        "k-weekly-2",
        "Starts later",
        "2027-01-04T09:00:00+03:00",
        "2027-01-04T10:00:00+03:00",
    );
    later_recurring["rrule"] = json!("FREQ=WEEKLY");
    let mut detached = timed(
        "ev-weekly-01-x",
        "k-detached",
        "Moved stock check",
        "2026-12-15T11:00:00+03:00",
        "2026-12-15T12:00:00+03:00",
    );
    detached["recurrence_id"] = json!("2026-12-14T09:00:00+03:00");
    for body in [
        timed(
            "ev-inside-01",
            "k-inside",
            "Inside",
            "2026-12-03T09:00:00+03:00",
            "2026-12-03T10:00:00+03:00",
        ),
        // Ends at shop midnight on 1 Dec: outside a range starting 1 Dec.
        timed(
            "ev-before-01",
            "k-before",
            "Before",
            "2026-11-30T22:00:00+03:00",
            "2026-12-01T00:00:00+03:00",
        ),
        // Crosses into the range from before.
        timed(
            "ev-cross-01",
            "k-cross",
            "Overnight",
            "2026-11-30T22:00:00+03:00",
            "2026-12-01T02:00:00+03:00",
        ),
        all_day("ev-allday-01", "k-allday", "2026-12-24", "2026-12-26"),
        // All-day ending (exclusive) on 1 Dec: outside.
        all_day("ev-allday-02", "k-allday-2", "2026-11-30", "2026-12-01"),
        // Starts on the exclusive range end: outside.
        all_day("ev-allday-03", "k-allday-3", "2027-01-01", "2027-01-02"),
        recurring,
        later_recurring,
        detached,
    ] {
        let (status, created) =
            call(&router, "/api/calendar/events", body, &people.accountant).await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
    }

    seed_app_dates(&pool).await;

    let expected_events: BTreeSet<String> = [
        "ev-inside-01",
        "ev-cross-01",
        "ev-allday-01",
        "ev-weekly-01",
        "ev-weekly-01-x",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    let all_kinds: Vec<(&str, &str)> = vec![
        ("2026-12-05", "follow_up:cal-note"),
        ("2026-12-10", "invoice_due:cal-sale"),
        ("2026-12-12", "bill_due:cal-bill"),
        ("2026-12-15", "quote_expiry:cal-quote"),
        ("2026-12-20", "warranty_end:cal-warranty"),
        ("2026-12-22", "lot_expiry:cal-lot"),
    ];
    let path = "/api/calendar?from=2026-12-01&to=2027-01-01";
    for (cookies, hidden) in [
        (&people.owner, vec![]),
        (&people.accountant, vec![]),
        (
            &people.cashier,
            vec!["bill_due:cal-bill", "lot_expiry:cal-lot"],
        ),
    ] {
        let (status, range) = read(&router, path, cookies).await;
        assert_eq!(status, StatusCode::OK, "{range}");
        assert_eq!(ids(&range["events"]), expected_events);
        assert_eq!(range["dates_truncated"], false);
        assert_eq!(range["events_truncated"], false);
        let names: Vec<&str> = range["people"]
            .as_array()
            .unwrap()
            .iter()
            .map(|person| person["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, ["acct", "owner", "till"]);
        let dates: Vec<(String, String)> = range["dates"]
            .as_array()
            .unwrap()
            .iter()
            .map(|date| {
                (
                    date["date"].as_str().unwrap().to_string(),
                    date["id"].as_str().unwrap().to_string(),
                )
            })
            .collect();
        let expected: Vec<(String, String)> = all_kinds
            .iter()
            .filter(|(_, id)| !hidden.contains(id))
            .map(|(date, id)| (date.to_string(), id.to_string()))
            .collect();
        assert_eq!(dates, expected);
    }

    // Shapes of each kind, as the owner sees them.
    let (_, range) = read(&router, path, &people.owner).await;
    let by_id = |id: &str| -> Value {
        range["dates"]
            .as_array()
            .unwrap()
            .iter()
            .find(|date| date["id"] == id)
            .cloned()
            .unwrap()
    };
    assert_eq!(
        by_id("follow_up:cal-note"),
        json!({"kind": "follow_up", "date": "2026-12-05", "id": "follow_up:cal-note",
            "label": "Call about the deposit", "party_name": "Calendar Customer",
            "target": {"type": "party", "id": "cal-customer"}})
    );
    assert_eq!(
        by_id("invoice_due:cal-sale"),
        json!({"kind": "invoice_due", "date": "2026-12-10", "id": "invoice_due:cal-sale",
            "label": "CAL-SALE", "party_name": "Calendar Customer",
            "target": {"type": "document", "id": "cal-sale"}})
    );
    assert_eq!(by_id("bill_due:cal-bill")["target"]["type"], "document");
    assert_eq!(
        by_id("bill_due:cal-bill")["party_name"],
        "Calendar Supplier"
    );
    assert_eq!(
        by_id("quote_expiry:cal-quote"),
        json!({"kind": "quote_expiry", "date": "2026-12-15", "id": "quote_expiry:cal-quote",
            "label": "QT-90", "party_name": "Calendar Customer",
            "target": {"type": "quote", "id": "cal-quote"}})
    );
    assert_eq!(
        by_id("warranty_end:cal-warranty"),
        json!({"kind": "warranty_end", "date": "2026-12-20", "id": "warranty_end:cal-warranty",
            "label": "Phone Phone 128 GB · 356000000000001", "party_name": "Calendar Customer",
            "target": {"type": "warranty", "id": "cal-warranty"}})
    );
    assert_eq!(
        by_id("lot_expiry:cal-lot"),
        json!({"kind": "lot_expiry", "date": "2026-12-22", "id": "lot_expiry:cal-lot",
            "label": "Milk · B-77", "party_name": "Calendar Supplier",
            "target": {"type": "lot", "id": "cal-lot"}})
    );

    // Without the sales-document read capability there are no quote dates.
    let restricted = calendar_range(
        &pool,
        StaffNames::Legacy,
        "2026-12-01",
        "2027-01-01",
        AppDateAccess::for_staff(true, false),
    )
    .await
    .expect("restricted range");
    let kinds: BTreeSet<&str> = restricted.dates.iter().map(|date| date.kind).collect();
    assert_eq!(
        kinds,
        BTreeSet::from(["follow_up", "invoice_due", "warranty_end"])
    );

    // Inactive staff leave the lanes.
    sqlx::query("UPDATE users SET is_active = FALSE WHERE username = 'till'")
        .execute(&pool)
        .await
        .unwrap();
    let (_, range) = read(&router, path, &people.owner).await;
    let names: Vec<&str> = range["people"]
        .as_array()
        .unwrap()
        .iter()
        .map(|person| person["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["acct", "owner"]);
}

async fn stored_until(pool: &PgPool, id: &str) -> Option<DateTime<Utc>> {
    sqlx::query_scalar("SELECT recurrence_until FROM calendar_events WHERE id = $1")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

fn instant(value: &str) -> Option<DateTime<Utc>> {
    Some(value.parse().unwrap())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn live_tests_calendar_recurring_series_end() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    let people = staff(&router, &pool).await;

    let series = |id: &str, rule: &str| {
        let mut body = timed(
            id,
            &format!("k-{id}"),
            "Series",
            "2026-11-02T09:00+03:00",
            "2026-11-02T10:00+03:00",
        );
        body["rrule"] = json!(rule);
        body
    };
    for body in [
        series("ev-until-01", "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261130"),
        series("ev-count-01", "FREQ=DAILY;COUNT=5"),
        series("ev-open-01", "FREQ=MONTHLY;BYMONTHDAY=2"),
        series(
            "ev-setpos-01",
            "FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1;COUNT=3",
        ),
    ] {
        let (status, created) = call(&router, "/api/calendar/events", body, &people.owner).await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
    }

    // A date-only UNTIL runs to the end of that day; then the event's length
    // and two days of zone slack.
    assert_eq!(
        stored_until(&pool, "ev-until-01").await,
        instant("2026-12-03T01:00:00Z")
    );
    // COUNT=5 daily: one day per occurrence plus one, then length and slack.
    assert_eq!(
        stored_until(&pool, "ev-count-01").await,
        instant("2026-11-10T07:00:00Z")
    );
    assert_eq!(stored_until(&pool, "ev-open-01").await, None);
    assert_eq!(
        stored_until(&pool, "ev-setpos-01").await,
        None,
        "BYSETPOS is not bounded"
    );

    let range_ids = |path: &'static str| {
        let router = router.clone();
        let cookies = &people.cashier;
        async move {
            let (status, range) = read(&router, path, cookies).await;
            assert_eq!(status, StatusCode::OK, "{range}");
            assert_eq!(range["events_truncated"], false, "{path}");
            ids(&range["events"])
        }
    };
    let all: BTreeSet<String> = ["ev-until-01", "ev-count-01", "ev-open-01", "ev-setpos-01"]
        .into_iter()
        .map(String::from)
        .collect();
    assert_eq!(
        range_ids("/api/calendar?from=2026-11-01&to=2026-12-01").await,
        all
    );
    // Ended series are not sent for a later range; open ones still are.
    let later: BTreeSet<String> = ["ev-open-01", "ev-setpos-01"]
        .into_iter()
        .map(String::from)
        .collect();
    assert_eq!(
        range_ids("/api/calendar?from=2027-01-01&to=2027-02-01").await,
        later
    );
    assert_eq!(
        range_ids("/api/calendar?from=2030-01-01&to=2030-02-01").await,
        later
    );

    // An update that ends the series refreshes the bound.
    let mut update = series("ev-open-01", "FREQ=MONTHLY;BYMONTHDAY=2;COUNT=3");
    update.as_object_mut().unwrap().remove("idempotency_key");
    update["expected_version"] = json!(1);
    let (status, updated) = call(
        &router,
        "/api/calendar/events/ev-open-01/update",
        update,
        &people.accountant,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    // Four months of 31 days from 2 Nov 06:00Z, then length and slack.
    assert_eq!(
        stored_until(&pool, "ev-open-01").await,
        instant("2027-03-08T07:00:00Z")
    );
    let only_setpos: BTreeSet<String> = BTreeSet::from(["ev-setpos-01".to_string()]);
    assert_eq!(
        range_ids("/api/calendar?from=2030-01-01&to=2030-02-01").await,
        only_setpos
    );
    // Clearing the rule clears the bound.
    let mut single = series("ev-count-01", "FREQ=DAILY");
    single.as_object_mut().unwrap().remove("idempotency_key");
    single.as_object_mut().unwrap().remove("rrule");
    single["expected_version"] = json!(1);
    let (status, updated) = call(
        &router,
        "/api/calendar/events/ev-count-01/update",
        single,
        &people.accountant,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(stored_until(&pool, "ev-count-01").await, None);

    // More than the cap: the earliest events by start, marked truncated.
    sqlx::query(
        "INSERT INTO calendar_events (
            id, title, all_day, start_value, end_value, range_start, range_end,
            created_by_user_id, updated_by_user_id
         )
         SELECT 'ev-bulk-' || lpad(n::text, 5, '0'), 'Bulk', FALSE,
                '2031-03-10T06:00:00Z', '2031-03-10T07:00:00Z',
                '2031-03-10T06:00:00Z', '2031-03-10T07:00:00Z', u.id, u.id
         FROM generate_series(1, $1) AS n, (SELECT id FROM users WHERE username = 'owner') AS u",
    )
    .bind(i32::try_from(MAX_EVENTS).unwrap() + 1)
    .execute(&pool)
    .await
    .unwrap();
    let (status, range) = read(
        &router,
        "/api/calendar?from=2031-03-01&to=2031-04-01",
        &people.owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(range["events_truncated"], true);
    let events = range["events"].as_array().unwrap();
    assert_eq!(events.len(), MAX_EVENTS);
    // The open series starts first, so it is kept.
    assert_eq!(events[0]["id"], "ev-setpos-01");
    assert_eq!(events[1]["created_by_name"], "owner");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn live_tests_calendar_managed_names() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let business = uuid::Uuid::new_v4().to_string();
    let control = crate::db::require_pool(&state.control).unwrap().clone();
    {
        let base = state.database_url.as_deref().unwrap().parse().unwrap();
        crate::tenancy::provision_business_with_id(
            &control,
            &base,
            &business,
            "Calendar shop",
            &state.tenants,
        )
        .await
        .unwrap();
    }
    let admin = managed_member(&state, &business, "admin@example.com", CanonicalRole::Admin).await;
    let accountant = managed_member(
        &state,
        &business,
        "books@example.com",
        CanonicalRole::Accountant,
    )
    .await;
    let cashier = managed_member(
        &state,
        &business,
        "till@example.com",
        CanonicalRole::Cashier,
    )
    .await;
    // A display name wins; a blank one falls back to the sign-in email.
    for (identity, name) in [(&admin.id, "Aisha Admin"), (&accountant.id, "   ")] {
        sqlx::query(
            "UPDATE kawave_control.identities SET display_name = $2 WHERE identity_id = $1",
        )
        .bind(identity)
        .bind(name)
        .execute(&control)
        .await
        .unwrap();
    }
    let router = crate::app(state.clone());

    let (status, created) = call(
        &router,
        "/api/calendar/events",
        timed(
            "ev-managed-01",
            "k-managed",
            "Stock count",
            "2026-11-10T09:00:00+03:00",
            "2026-11-10T10:00:00+03:00",
        ),
        &cashier.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["created_by_name"], "till@example.com");
    let mut update = timed(
        "ev-managed-01",
        "unused",
        "Stock count moved",
        "2026-11-10T11:00:00+03:00",
        "2026-11-10T12:00:00+03:00",
    );
    update.as_object_mut().unwrap().remove("idempotency_key");
    update["expected_version"] = json!(1);
    let (status, updated) = call(
        &router,
        "/api/calendar/events/ev-managed-01/update",
        update,
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(updated["created_by_name"], "till@example.com");
    assert_eq!(updated["updated_by_name"], "Aisha Admin");

    let path = "/api/calendar?from=2026-11-01&to=2026-12-01";
    let (status, range) = read(&router, path, &accountant.cookies).await;
    assert_eq!(status, StatusCode::OK, "{range}");
    let names = |range: &Value| -> Vec<String> {
        range["people"]
            .as_array()
            .unwrap()
            .iter()
            .map(|person| person["name"].as_str().unwrap().to_string())
            .collect()
    };
    assert_eq!(
        names(&range),
        ["Aisha Admin", "books@example.com", "till@example.com"]
    );
    for name in names(&range) {
        assert!(!name.starts_with("managed-"), "{name}");
    }
    let events = range["events"].as_array().unwrap();
    assert_eq!(events.len(), 1);
    for event in events {
        for key in ["created_by_name", "updated_by_name"] {
            let name = event[key].as_str().unwrap();
            assert!(
                !name.is_empty() && !name.starts_with("managed-"),
                "{key}: {name}"
            );
        }
    }
    assert_eq!(events[0]["updated_by_name"], "Aisha Admin");

    // A suspended member leaves the lanes but keeps their name on events.
    sqlx::query(
        "UPDATE kawave_control.memberships SET status = 'suspended'
         WHERE business_id = $1 AND identity_id = $2",
    )
    .bind(&business)
    .bind(&cashier.id)
    .execute(&control)
    .await
    .unwrap();
    let (status, range) = read(&router, path, &admin.cookies).await;
    assert_eq!(status, StatusCode::OK, "{range}");
    assert_eq!(names(&range), ["Aisha Admin", "books@example.com"]);
    assert_eq!(range["events"][0]["created_by_name"], "till@example.com");

    // Lanes take active members only.
    let mut assigned = timed(
        "ev-managed-02",
        "k-managed-02",
        "Books review",
        "2026-11-11T09:00:00+03:00",
        "2026-11-11T10:00:00+03:00",
    );
    assigned["resource_user_id"] = json!(accountant.id);
    let (status, created) = call(&router, "/api/calendar/events", assigned, &admin.cookies).await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["resource_user_id"], json!(accountant.id));
    let mut suspended = timed(
        "ev-managed-03",
        "k-managed-03",
        "Till check",
        "2026-11-11T11:00:00+03:00",
        "2026-11-11T12:00:00+03:00",
    );
    suspended["resource_user_id"] = json!(cashier.id);
    let (status, error) = call(&router, "/api/calendar/events", suspended, &admin.cookies).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
}

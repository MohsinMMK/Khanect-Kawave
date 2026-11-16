//! Shop calendar on owned disposable databases only. Never execute these
//! against a developer or production database.
use std::collections::BTreeSet;

use axum::http::{Method, StatusCode};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Transaction};

use crate::domain::calendar::{AppDateAccess, MAX_EVENTS, StaffNames, calendar_range};
use crate::domain::transaction_date::{DateInput, admit};
use crate::live_tests_staff_permissions::managed_member;
use crate::tenancy::CanonicalRole;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, fixture_transaction, get_authed,
    json_body, json_request, pin_business_clock_near_noon, send,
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

// ---------------------------------------------------------------------------
// Shop activity (read-only feed of what happened)
// ---------------------------------------------------------------------------

const ACTIVITY_ENTRY_KEYS: [&str; 10] = [
    "actor_name",
    "at",
    "backdated",
    "date",
    "id",
    "kind",
    "label",
    "location_name",
    "party_name",
    "target",
];

async fn shop_today(pool: &PgPool) -> NaiveDate {
    sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn owner_id(pool: &PgPool) -> String {
    sqlx::query_scalar("SELECT id FROM users WHERE username = 'owner'")
        .fetch_one(pool)
        .await
        .unwrap()
}

/// A transaction that has admitted the shop day `days_ago` days back (today
/// for 0), as a real posting would. Older days must be posted first.
async fn dated_transaction(
    pool: &PgPool,
    owner: &str,
    today: NaiveDate,
    days_ago: i64,
) -> Transaction<'static, Postgres> {
    let mut tx = pool.begin().await.unwrap();
    let input = if days_ago == 0 {
        DateInput::default()
    } else {
        DateInput {
            transaction_date: Some(today - Duration::days(days_ago)),
            backdate_reason: Some("Fixture history".into()),
        }
    };
    admit(&mut tx, owner, &input, true)
        .await
        .expect("admit fixture date");
    tx
}

async fn insert_document(
    tx: &mut Transaction<'static, Postgres>,
    (id, doc_type, number): (&str, &str, &str),
    party: Option<&str>,
    origin: Option<&str>,
    owner: &str,
) {
    sqlx::query(
        "INSERT INTO documents (
            id, doc_type, status, doc_number, period_id, party_id, originating_document_id,
            memo, posted_at, posted_by_user_id, created_by_user_id
         ) VALUES ($1,$2,'posted',$3,'act-period',$4,$5,'SECRET-MEMO',clock_timestamp(),$6,$6)",
    )
    .bind(id)
    .bind(doc_type)
    .bind(number)
    .bind(party)
    .bind(origin)
    .bind(owner)
    .execute(&mut **tx)
    .await
    .unwrap_or_else(|error| panic!("insert document {id}: {error}"));
}

async fn activity_day_page(
    router: &axum::Router,
    cookies: &SessionCookies,
    query: &str,
) -> (StatusCode, Value) {
    read(
        router,
        &format!("/api/calendar/activity/day?{query}"),
        cookies,
    )
    .await
}

/// Every entry of a day (optionally one kind), following the cursor.
async fn activity_entries(
    router: &axum::Router,
    cookies: &SessionCookies,
    date: NaiveDate,
    kind: Option<&str>,
) -> Vec<Value> {
    let mut entries = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let mut query = format!("date={date}");
        if let Some(kind) = kind {
            query.push_str(&format!("&kind={kind}"));
        }
        if let Some(cursor) = &cursor {
            query.push_str(&format!("&cursor={cursor}"));
        }
        let (status, page) = activity_day_page(router, cookies, &query).await;
        assert_eq!(status, StatusCode::OK, "{page}");
        let page_entries = page["entries"].as_array().unwrap();
        assert!(page_entries.len() <= 100, "a page holds at most 100");
        entries.extend(page_entries.iter().cloned());
        match page["next_cursor"].as_str() {
            Some(next) => {
                assert_eq!(page_entries.len(), 100, "only a full page has a next one");
                cursor = Some(next.to_owned());
            }
            None => return entries,
        }
    }
}

async fn activity_counts(
    router: &axum::Router,
    cookies: &SessionCookies,
    from: NaiveDate,
    to: NaiveDate,
) -> Vec<(String, String, i64)> {
    let (status, body) = read(
        router,
        &format!("/api/calendar/activity?from={from}&to={to}"),
        cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body.as_object().unwrap().len(), 1, "{body}");
    body["days"]
        .as_array()
        .unwrap()
        .iter()
        .map(|day| {
            assert_eq!(day.as_object().unwrap().len(), 3, "{day}");
            (
                day["date"].as_str().unwrap().to_owned(),
                day["kind"].as_str().unwrap().to_owned(),
                day["count"].as_i64().unwrap(),
            )
        })
        .collect()
}

/// Counts and lists must agree for every day and kind the counts mention,
/// and the lists must hold nothing the counts left out.
async fn assert_counts_match_lists(
    router: &axum::Router,
    cookies: &SessionCookies,
    from: NaiveDate,
    to: NaiveDate,
) -> Vec<(String, String, i64)> {
    let counts = activity_counts(router, cookies, from, to).await;
    let mut sorted = counts.clone();
    sorted.sort();
    assert_eq!(counts, sorted, "days are ordered by date then kind");
    let mut day = from;
    while day < to {
        let date = day.to_string();
        let mut expected: Vec<(String, i64)> = counts
            .iter()
            .filter(|(counted, _, _)| *counted == date)
            .map(|(_, kind, count)| (kind.clone(), *count))
            .collect();
        let entries = activity_entries(router, cookies, day, None).await;
        assert_eq!(
            entries.len() as i64,
            expected.iter().map(|(_, count)| count).sum::<i64>(),
            "{date}: list size equals the counted total"
        );
        let mut listed: Vec<(String, i64)> = Vec::new();
        for entry in &entries {
            assert_eq!(entry["date"], json!(date), "{entry}");
            let kind = entry["kind"].as_str().unwrap().to_owned();
            match listed.iter_mut().find(|(seen, _)| *seen == kind) {
                Some((_, count)) => *count += 1,
                None => listed.push((kind, 1)),
            }
        }
        listed.sort();
        expected.sort();
        assert_eq!(listed, expected, "{date}");
        for (kind, count) in &expected {
            let of_kind = activity_entries(router, cookies, day, Some(kind)).await;
            assert_eq!(of_kind.len() as i64, *count, "{date} {kind}");
        }
        day += Duration::days(1);
    }
    counts
}

fn kinds_on(entries: &[Value]) -> BTreeSet<String> {
    entries
        .iter()
        .map(|entry| entry["kind"].as_str().unwrap().to_owned())
        .collect()
}

fn entry<'a>(entries: &'a [Value], id: &str) -> &'a Value {
    entries
        .iter()
        .find(|entry| entry["id"] == json!(id))
        .unwrap_or_else(|| panic!("{id} is not listed: {entries:?}"))
}

fn assert_exact_keys(entries: &[Value]) {
    for entry in entries {
        let keys: Vec<&str> = entry
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(keys, ACTIVITY_ENTRY_KEYS, "{entry}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn live_tests_calendar_activity_documents_access_dates_and_privacy() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    pin_business_clock_near_noon(&pool).await;
    let people = staff(&router, &pool).await;
    let owner = owner_id(&pool).await;
    let today = shop_today(&pool).await;

    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status)
            VALUES('act-period','Activity','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,notes) VALUES
            ('act-customer','Act Customer',TRUE,FALSE,'SECRET-NOTE'),
            ('act-supplier','Act Supplier',FALSE,TRUE,'SECRET-NOTE');
         INSERT INTO inventory_locations(id,code,name) VALUES
            ('act-loc-a','ACT-A','Act Shelf A'),('act-loc-b','ACT-B','Act Shelf B');
         INSERT INTO products(id,name,brand) VALUES ('act-milk','Act Milk','Dairy');
         INSERT INTO variants(id,product_id,sku,name,tracking_mode,condition_default)
            VALUES ('act-milk-v','act-milk','ACT-MILK','Act Milk','quantity','new');",
    )
    .execute(&pool)
    .await
    .expect("seed");

    // Three days ago, then today: back-dated postings come first.
    let mut old = dated_transaction(&pool, &owner, today, 3).await;
    insert_document(
        &mut old,
        ("act-sale-old", "sale", "SI-OLD"),
        Some("act-customer"),
        None,
        &owner,
    )
    .await;
    old.commit().await.unwrap();

    let mut now = dated_transaction(&pool, &owner, today, 0).await;
    for (id, doc_type, number, party, origin) in [
        ("act-sale", "sale", "SI-1", Some("act-customer"), None),
        (
            "act-sale-cancel",
            "sale",
            "SI-CANCEL",
            Some("act-customer"),
            None,
        ),
        (
            "act-rev",
            "reversal",
            "RV-1",
            Some("act-customer"),
            Some("act-sale-cancel"),
        ),
        (
            "act-bill",
            "supplier_purchase",
            "PO-1",
            Some("act-supplier"),
            None,
        ),
        (
            "act-bill-cancel",
            "supplier_purchase",
            "PO-CANCEL",
            Some("act-supplier"),
            None,
        ),
        (
            "act-rev-bill",
            "reversal",
            "RV-2",
            Some("act-supplier"),
            Some("act-bill-cancel"),
        ),
        (
            "act-bill-split",
            "supplier_purchase",
            "PO-SPLIT",
            Some("act-supplier"),
            None,
        ),
        ("act-wc", "warranty_claim", "WC-1", None, None),
        ("act-journal", "accountant_journal", "AJ-1", None, None),
    ] {
        insert_document(&mut now, (id, doc_type, number), party, origin, &owner).await;
    }
    // A draft is never activity.
    sqlx::query(
        "INSERT INTO documents (id, doc_type, status, doc_number, party_id)
         VALUES ('act-draft','sale','draft','SI-DRAFT','act-customer')",
    )
    .execute(&mut *now)
    .await
    .unwrap();
    // Stock at one place shows that place; stock at two shows none.
    for (id, document, location) in [
        ("act-ev-1", "act-bill", "act-loc-a"),
        ("act-ev-2", "act-bill-split", "act-loc-a"),
        ("act-ev-3", "act-bill-split", "act-loc-b"),
    ] {
        sqlx::query(
            "INSERT INTO stock_cost_events (
                id, occurred_at, variant_id, quantity, unit_cost, value_amount, event_kind,
                document_id, location_id, location_provenance, created_by_user_id
             ) VALUES ($1, clock_timestamp(), 'act-milk-v', 1, 5, 5, 'receipt', $2, $3,
                       'captured_current_shop', $4)",
        )
        .bind(id)
        .bind(document)
        .bind(location)
        .bind(&owner)
        .execute(&mut *now)
        .await
        .unwrap_or_else(|error| panic!("insert stock event {id}: {error}"));
    }
    now.commit().await.unwrap();

    let from = today - Duration::days(5);
    let to = today + Duration::days(2);
    let old_day = today - Duration::days(3);

    // Owner: everything, counts equal lists.
    let owner_counts = assert_counts_match_lists(&router, &people.owner, from, to).await;
    let on = |date: NaiveDate, kind: &str| {
        owner_counts
            .iter()
            .find(|(counted, counted_kind, _)| *counted == date.to_string() && counted_kind == kind)
            .map(|(_, _, count)| *count)
    };
    assert_eq!(on(old_day, "sale"), Some(1), "{owner_counts:?}");
    // A cancelled sale or purchase counts nowhere; only its cancellation shows.
    assert_eq!(on(today, "sale"), Some(1));
    assert_eq!(on(today, "supplier_purchase"), Some(2));
    assert_eq!(on(today, "reversal"), Some(2));
    assert_eq!(on(today, "warranty_claim"), Some(1));
    assert_eq!(on(today, "accountant_journal"), Some(1));
    assert_eq!(on(today, "customer_added"), Some(1));
    assert_eq!(on(today, "supplier_added"), Some(1));
    // The drafted sale and the empty days count nothing.
    assert_eq!(on(today - Duration::days(1), "sale"), None);

    let owner_today = activity_entries(&router, &people.owner, today, None).await;
    assert_exact_keys(&owner_today);
    // Newest first.
    let times: Vec<DateTime<Utc>> = owner_today
        .iter()
        .map(|entry| entry["at"].as_str().unwrap().parse().unwrap())
        .collect();
    assert!(times.windows(2).all(|pair| pair[0] >= pair[1]), "{times:?}");
    assert!(
        !owner_today
            .iter()
            .any(|entry| entry["id"].as_str().unwrap().contains("act-draft"))
    );

    // A document: number, customer, who, where, link.
    let sale = entry(&owner_today, "sale:act-sale");
    assert_eq!(sale["label"], "SI-1");
    assert_eq!(sale["party_name"], "Act Customer");
    assert_eq!(sale["actor_name"], "owner");
    assert_eq!(sale["backdated"], false);
    assert_eq!(sale["location_name"], Value::Null);
    assert_eq!(
        sale["target"],
        json!({"type": "document", "id": "act-sale"})
    );
    let at: DateTime<Utc> = sale["at"].as_str().unwrap().parse().unwrap();
    assert!((Utc::now() - at).num_minutes() < 5);
    // Location only when one place holds the document's stock.
    assert_eq!(
        entry(&owner_today, "supplier_purchase:act-bill")["location_name"],
        "Act Shelf A"
    );
    assert_eq!(
        entry(&owner_today, "supplier_purchase:act-bill-split")["location_name"],
        Value::Null
    );
    // A cancelled document leaves its own kind; its cancellation opens it.
    assert!(
        owner_today
            .iter()
            .all(|entry| entry["id"] != json!("sale:act-sale-cancel")
                && entry["id"] != json!("supplier_purchase:act-bill-cancel")),
        "{owner_today:?}"
    );
    // No claim row: nothing to open.
    assert_eq!(
        entry(&owner_today, "warranty_claim:act-wc")["target"],
        Value::Null
    );

    // A cancellation names and opens the original, not the reversal document.
    let reversal = entry(&owner_today, "reversal:act-rev");
    assert_eq!(reversal["label"], "SI-CANCEL");
    assert_eq!(reversal["party_name"], "Act Customer");
    assert_eq!(
        reversal["target"],
        json!({"type": "document", "id": "act-sale-cancel"})
    );

    // A back-dated sale sits on its own date and says so.
    let owner_old = activity_entries(&router, &people.owner, old_day, None).await;
    let old_sale = entry(&owner_old, "sale:act-sale-old");
    assert_eq!(old_sale["backdated"], true);
    assert_eq!(old_sale["date"], json!(old_day.to_string()));
    assert_ne!(
        old_sale["at"].as_str().unwrap().get(..10),
        Some(old_day.to_string().as_str()),
        "recorded later than its date"
    );
    assert!(
        owner_old
            .iter()
            .all(|entry| entry["id"] != json!("sale:act-sale")),
        "today's sale is not on that day"
    );

    // Accountant reads what the owner reads of the books.
    let accountant_counts = assert_counts_match_lists(&router, &people.accountant, from, to).await;
    assert_eq!(accountant_counts, owner_counts);

    // Cashier: sales yes, purchases and books no.
    let cashier_counts = assert_counts_match_lists(&router, &people.cashier, from, to).await;
    let cashier_kinds: BTreeSet<&str> = cashier_counts
        .iter()
        .map(|(_, kind, _)| kind.as_str())
        .collect();
    assert_eq!(
        cashier_kinds,
        BTreeSet::from([
            "customer_added",
            "product_added",
            "reversal",
            "sale",
            "warranty_claim"
        ])
    );
    let cashier_today = activity_entries(&router, &people.cashier, today, None).await;
    assert_exact_keys(&cashier_today);
    let ids: BTreeSet<&str> = cashier_today
        .iter()
        .map(|entry| entry["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        ids,
        BTreeSet::from([
            "sale:act-sale",
            "reversal:act-rev",
            "warranty_claim:act-wc",
            "customer_added:act-customer",
            "product_added:act-milk",
        ])
    );
    // The cancelled sale links to the sale; a cancelled purchase is hidden.
    let cancelled = entry(&cashier_today, "reversal:act-rev");
    assert_eq!(
        cancelled["target"],
        json!({"type": "document", "id": "act-sale-cancel"})
    );
    assert_eq!(cancelled["label"], "SI-CANCEL");
    for kind in ["supplier_purchase", "reversal"] {
        let hidden = activity_entries(&router, &people.cashier, today, Some(kind)).await;
        assert!(
            hidden
                .iter()
                .all(|entry| entry["id"] != json!("reversal:act-rev-bill")
                    && entry["kind"] != json!("supplier_purchase")),
            "{kind}: {hidden:?}"
        );
    }
    let (status, page) = activity_day_page(
        &router,
        &people.cashier,
        &format!("date={today}&kind=supplier_purchase"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(page, json!({"entries": [], "next_cursor": null}));
    let (status, page) = activity_day_page(
        &router,
        &people.owner,
        &format!("date={today}&kind=not_a_kind"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(page, json!({"entries": [], "next_cursor": null}));

    // Nothing private reaches any response.
    for cookies in [&people.owner, &people.accountant, &people.cashier] {
        let (_, counts) = read(
            &router,
            &format!("/api/calendar/activity?from={from}&to={to}"),
            cookies,
        )
        .await;
        let mut text = counts.to_string();
        for date in [old_day, today] {
            let (_, page) = activity_day_page(&router, cookies, &format!("date={date}")).await;
            text.push_str(&page.to_string());
        }
        for secret in ["SECRET", "payload", "memo", "amount", "cost", "note"] {
            assert!(
                !text.contains(secret),
                "{secret} reached a response: {text}"
            );
        }
    }

    // Bad input is a validation error in the calendar's style.
    for query in [
        "",
        "date=",
        "date=2026-13-01",
        "date=2026-11",
        "date=tomorrow",
        "date=1969-12-31",
        &format!("date={today}&cursor=nonsense"),
        &format!("date={today}&cursor=99999999999999999~sale:x"),
        &format!("date={today}&cursor=1793000000000000~unknown:x"),
        &format!("date={today}&cursor=1793000000000000~sale"),
        &format!("date={today}&cursor="),
    ] {
        let (status, error) = activity_day_page(&router, &people.owner, query).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{query}: {error}");
        assert_eq!(error["error"]["code"], "validation_failed", "{query}");
    }
    for path in [
        "/api/calendar/activity",
        "/api/calendar/activity?from=2026-12-01",
        "/api/calendar/activity?from=2026-12-02&to=2026-12-01",
        "/api/calendar/activity?from=2026-01-01&to=2027-02-06",
    ] {
        let (status, error) = read(&router, path, &people.cashier).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{path}");
        assert_eq!(error["error"]["code"], "validation_failed", "{path}");
    }

    // The date predicate lets the planner use the effective-date index. With
    // a year of dated documents (rolled back afterwards) a week is a small
    // slice, so the planner has a reason to prefer it over the type index.
    for kind in ["sale", "supplier_purchase"] {
        let mut tx = pool.begin().await.unwrap();
        sqlx::raw_sql("SET LOCAL session_replication_role = replica")
            .execute(&mut *tx)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO documents (id, doc_type, status, doc_number, period_id, posted_at,
                    transaction_date, transaction_sequence, posted_by_user_id)
             SELECT 'bulk-' || g, $1, 'posted', 'BULK-' || g, 'act-period',
                    now() - ((g % 400) || ' days')::interval,
                    ($2::date - (g % 400)::int), 1000 + g, $3
             FROM generate_series(1, 20000) g",
        )
        .bind(kind)
        .bind(today)
        .bind(&owner)
        .execute(&mut *tx)
        .await
        .unwrap();
        sqlx::raw_sql("ANALYZE documents")
            .execute(&mut *tx)
            .await
            .unwrap();
        let sql = format!(
            "EXPLAIN {}",
            crate::domain::calendar_activity::source_query_for_test(kind)
        );
        let plan: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
            .bind(today - Duration::days(3))
            .bind(today + Duration::days(4))
            .fetch_all(&mut *tx)
            .await
            .unwrap();
        tx.rollback().await.unwrap();
        assert!(
            plan.iter()
                .any(|line| line.contains("documents_effective_date_idx")),
            "{kind} does not use documents_effective_date_idx:\n{}",
            plan.join("\n")
        );
    }

    // New records and audit steps read their own indexes (rolled back as above).
    for (kind, index) in [
        ("customer_added", "parties_created_at_idx"),
        ("product_added", "products_created_at_idx"),
        ("service_added", "services_created_at_idx"),
        ("period_closed", "audit_events_calendar_activity_idx"),
        ("transfer_received", "audit_events_calendar_activity_idx"),
    ] {
        let mut tx = pool.begin().await.unwrap();
        sqlx::raw_sql(
            "SET LOCAL session_replication_role = replica;
             INSERT INTO parties (id, display_name, is_customer, created_at)
             SELECT 'bulk-' || g, 'Bulk', TRUE, now() - ((g % 400) || ' days')::interval
             FROM generate_series(1, 20000) g;
             INSERT INTO products (id, name, created_at)
             SELECT 'bulk-' || g, 'Bulk', now() - ((g % 400) || ' days')::interval
             FROM generate_series(1, 20000) g;
             INSERT INTO services (id, name, created_at)
             SELECT 'bulk-' || g, 'Bulk', now() - ((g % 400) || ' days')::interval
             FROM generate_series(1, 20000) g;
             INSERT INTO audit_events (id, occurred_at, action, entity_type, entity_id)
             SELECT 'bulk-' || g, now() - ((g % 400) || ' days')::interval,
                    CASE g % 40 WHEN 0 THEN 'period.close'
                                WHEN 1 THEN 'inventory_transfer.receive'
                                ELSE 'document.post' END,
                    CASE g % 40 WHEN 0 THEN 'accounting_period'
                                WHEN 1 THEN 'inventory_transfer'
                                ELSE 'document' END,
                    'bulk-' || g
             FROM generate_series(1, 40000) g;
             ANALYZE parties, products, services, audit_events;",
        )
        .execute(&mut *tx)
        .await
        .unwrap();
        let sql = format!(
            "EXPLAIN {}",
            crate::domain::calendar_activity::source_query_for_test(kind)
        );
        let plan: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
            .bind(today - Duration::days(3))
            .bind(today + Duration::days(4))
            .fetch_all(&mut *tx)
            .await
            .unwrap();
        tx.rollback().await.unwrap();
        assert!(
            plan.iter().any(|line| line.contains(index)),
            "{kind} does not use {index}:\n{}",
            plan.join("\n")
        );
    }

    // The partial index holds exactly the actions the sources read.
    let definition: String = sqlx::query_scalar(
        "SELECT indexdef FROM pg_indexes WHERE indexname = 'audit_events_calendar_activity_idx'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let indexed: BTreeSet<String> = definition
        .split('\'')
        .skip(1)
        .step_by(2)
        .map(str::to_owned)
        .collect();
    assert_eq!(
        indexed,
        crate::domain::calendar_activity::audit_actions_for_test(),
        "the index follows the sources"
    );

    // Every document type the schema allows is a source.
    let constraint: String = sqlx::query_scalar(
        "SELECT pg_get_constraintdef(oid) FROM pg_constraint
         WHERE conname = 'documents_doc_type_check'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let in_schema: BTreeSet<String> = constraint
        .split('\'')
        .skip(1)
        .step_by(2)
        .map(str::to_owned)
        .collect();
    let mut known: BTreeSet<String> = crate::domain::calendar_activity::DOCUMENT_TYPES
        .iter()
        .map(|kind| (*kind).to_owned())
        .collect();
    known.insert("reversal".to_owned());
    assert_eq!(in_schema, known, "the sources follow the documents table");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn live_tests_calendar_activity_paging_neither_repeats_nor_skips() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    pin_business_clock_near_noon(&pool).await;
    let people = staff(&router, &pool).await;
    let owner = owner_id(&pool).await;
    let today = shop_today(&pool).await;

    // 230 customers and 20 suppliers recorded in the same instant: every page
    // boundary falls among equal times, so the id has to break the tie.
    sqlx::query(
        "INSERT INTO parties(id, display_name, is_customer, is_supplier, created_by_user_id, created_at)
         SELECT 'pg-' || lpad(g::text, 3, '0'), 'Party ' || g, g <= 230, g > 230, $1,
                date_trunc('second', now())
         FROM generate_series(1, 250) g",
    )
    .bind(&owner)
    .execute(&pool)
    .await
    .unwrap();

    for (cookies, expected) in [(&people.owner, 250usize), (&people.cashier, 230)] {
        let (status, first) = activity_day_page(&router, cookies, &format!("date={today}")).await;
        assert_eq!(status, StatusCode::OK, "{first}");
        assert_eq!(first["entries"].as_array().unwrap().len(), 100);
        let cursor = first["next_cursor"].as_str().unwrap().to_owned();

        // Something newer arriving between pages changes neither page.
        sqlx::query(
            "INSERT INTO parties(id, display_name, is_customer, created_by_user_id, created_at)
             VALUES ('pg-late-' || md5(random()::text), 'Late', TRUE, $1, now() + interval '1 hour')",
        )
        .bind(&owner)
        .execute(&pool)
        .await
        .unwrap();

        let mut entries: Vec<Value> = first["entries"].as_array().unwrap().clone();
        let mut next = Some(cursor);
        let mut sizes = vec![100];
        while let Some(cursor) = next.take() {
            let (status, page) =
                activity_day_page(&router, cookies, &format!("date={today}&cursor={cursor}")).await;
            assert_eq!(status, StatusCode::OK, "{page}");
            sizes.push(page["entries"].as_array().unwrap().len());
            entries.extend(page["entries"].as_array().unwrap().iter().cloned());
            next = page["next_cursor"].as_str().map(str::to_owned);
        }
        let late = entries
            .iter()
            .filter(|entry| entry["id"].as_str().unwrap().contains("pg-late-"))
            .count();
        // The late party was recorded in the future of the first page's
        // reading, so it sits above the cursor and is not on a later page.
        assert_eq!(late, 0);
        let mut ids: Vec<&str> = entries
            .iter()
            .map(|entry| entry["id"].as_str().unwrap())
            .collect();
        let total = ids.len();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), total, "no repeats");
        assert_eq!(entries.len(), expected, "no skips");
        assert_eq!(
            sizes,
            if expected == 250 {
                vec![100, 100, 50]
            } else {
                vec![100, 100, 30]
            }
        );
        // Ordered newest first, ties by id descending.
        let keys: Vec<(String, String)> = entries
            .iter()
            .map(|entry| {
                (
                    entry["at"].as_str().unwrap().to_owned(),
                    entry["id"].as_str().unwrap().to_owned(),
                )
            })
            .collect();
        assert!(keys.windows(2).all(|pair| pair[0] >= pair[1]), "ordered");
        // Remove the late rows so the next viewer starts from the same set.
        sqlx::query("DELETE FROM parties WHERE id LIKE 'pg-late-%'")
            .execute(&pool)
            .await
            .unwrap();
    }

    // One kind pages the same way.
    let customers = activity_entries(&router, &people.owner, today, Some("customer_added")).await;
    assert_eq!(customers.len(), 230);
    let expected: BTreeSet<String> = (1..=230)
        .map(|number| format!("customer_added:pg-{number:03}"))
        .collect();
    let listed: BTreeSet<String> = customers
        .iter()
        .map(|entry| entry["id"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(listed, expected);

    // Counts agree with the lists.
    let counts =
        assert_counts_match_lists(&router, &people.owner, today, today + Duration::days(1)).await;
    assert_eq!(
        counts,
        vec![
            (today.to_string(), "customer_added".to_owned(), 230),
            (today.to_string(), "supplier_added".to_owned(), 20),
        ]
    );
}

async fn patch(
    router: &axum::Router,
    path: &str,
    body: Value,
    cookies: &SessionCookies,
) -> (StatusCode, Value) {
    let response = send(
        router.clone(),
        json_request(Method::PATCH, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn live_tests_calendar_activity_records_catalog_edits_and_targets() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    pin_business_clock_near_noon(&pool).await;
    let people = staff(&router, &pool).await;
    let owner = owner_id(&pool).await;
    let today = shop_today(&pool).await;

    // Catalog through the real routes: creation is the record itself, each
    // edit adds one audit row with an empty payload.
    let (status, product) = call(
        &router,
        "/api/products",
        json!({"name": "Act Phone", "brand": "Acme"}),
        &people.owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{product}");
    let product_id = product["id"].as_str().unwrap().to_owned();
    let (status, variant) = call(
        &router,
        &format!("/api/products/{product_id}/variants"),
        json!({"sku": "ACT-PHONE-128", "name": "128GB", "tracking_mode": "quantity",
               "condition_default": "new"}),
        &people.owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{variant}");
    let variant_id = variant["id"].as_str().unwrap().to_owned();
    let (status, service) = call(
        &router,
        "/api/services",
        json!({"name": "Act Fitting"}),
        &people.owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{service}");
    let service_id = service["id"].as_str().unwrap().to_owned();
    let before_edits: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events
         WHERE action IN ('product.update','variant.update','service.update')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(before_edits, 0, "creating records adds no edit rows");
    for (path, body) in [
        (
            format!("/api/products/{product_id}"),
            json!({"name": "Act Phone Pro"}),
        ),
        (
            format!("/api/variants/{variant_id}"),
            json!({"name": "256GB"}),
        ),
        (
            format!("/api/services/{service_id}"),
            json!({"name": "Act Fitting Plus"}),
        ),
    ] {
        let (status, denied) = patch(&router, &path, body.clone(), &people.cashier).await;
        assert_eq!(
            status,
            StatusCode::FORBIDDEN,
            "a cashier cannot edit: {denied}"
        );
        let (status, saved) = patch(&router, &path, body, &people.owner).await;
        assert_eq!(status, StatusCode::OK, "{path}: {saved}");
    }
    let rows: Vec<(String, String, String, Value)> = sqlx::query_as(
        "SELECT action, entity_type, entity_id, payload FROM audit_events
         WHERE action IN ('product.update','variant.update','service.update') ORDER BY action",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        rows,
        vec![
            (
                "product.update".into(),
                "product".into(),
                product_id.clone(),
                json!({})
            ),
            (
                "service.update".into(),
                "service".into(),
                service_id.clone(),
                json!({})
            ),
            (
                "variant.update".into(),
                "variant".into(),
                variant_id.clone(),
                json!({})
            ),
        ]
    );
    // A rejected edit leaves no row behind.
    let (status, _) = patch(
        &router,
        &format!("/api/products/{product_id}"),
        json!({"name": ""}),
        &people.owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let after_rejected: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_events WHERE action = 'product.update'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(after_rejected, 1);

    // Everything else is seeded the way the app records it.
    sqlx::query(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status)
         VALUES('act-period','Activity','1900-01-01','2200-12-31','open')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::raw_sql(
        "INSERT INTO parties(id,display_name,is_customer,is_supplier) VALUES
            ('act-customer','Act Customer',TRUE,FALSE),('act-supplier','Act Supplier',FALSE,TRUE);
         INSERT INTO inventory_locations(id,code,name) VALUES
            ('act-loc-a','ACT-A','Act Shelf A'),('act-loc-b','ACT-B','Act Shelf B');
         INSERT INTO products(id,name,brand) VALUES ('act-phone2','Act Handset','Acme');
         INSERT INTO variants(id,product_id,sku,name,tracking_mode,condition_default,required_identifier_kind)
            VALUES ('act-handset-v','act-phone2','ACT-HANDSET','64GB','serialized','new','imei');
         INSERT INTO devices(id,variant_id,condition_at_acquisition,status,location_id,location_provenance)
            VALUES ('act-dev','act-handset-v','new','available','act-loc-a','captured_current_shop');
         INSERT INTO device_identifiers(id,device_id,identifier_type,value,manufacturer_scope)
            VALUES ('act-imei','act-dev','imei','356000000000009',NULL);
         INSERT INTO device_warranties(id,device_id,status) VALUES ('act-warranty','act-dev','active');",
    )
    .execute(&pool)
    .await
    .expect("seed parties, places and devices");
    sqlx::query(
        "INSERT INTO documents(id,doc_type,status,doc_number,posted_at,posted_by_user_id,created_by_user_id)
         VALUES ('act-wc2','warranty_claim','posted','WC-2',clock_timestamp(),$1,$1)",
    )
    .bind(&owner)
    .execute(&pool)
    .await
    .expect("warranty claim document");
    sqlx::raw_sql(
        "INSERT INTO warranty_claims(id,warranty_id,document_id,status,notes,created_by_user_id)
            VALUES ('act-claim','act-warranty','act-wc2','closed','SECRET-NOTE',(SELECT id FROM users WHERE username='owner'));
         INSERT INTO warranty_claim_events(id,claim_id,from_status,to_status,notes_snapshot,actor_user_id) VALUES
            ('act-wce-1','act-claim',NULL,'open','SECRET-NOTE',(SELECT id FROM users WHERE username='owner')),
            ('act-wce-2','act-claim','open','closed','SECRET-NOTE',(SELECT id FROM users WHERE username='owner')),
            ('act-wce-3','act-claim','closed','closed','SECRET-NOTE',(SELECT id FROM users WHERE username='owner'));
         INSERT INTO device_identifier_corrections(id,device_id,identifier_id,identifier_type,old_value,new_value,reason,actor_user_id)
            VALUES ('act-fix','act-dev','act-imei','imei','356000000000001','356000000000009','SECRET-REASON',
                    (SELECT id FROM users WHERE username='owner'));
         INSERT INTO sales_work_items (id, work_number, kind, status, party_id, created_by_user_id,
                issued_at, cancelled_at, idempotency_key, payload_hash) VALUES
            ('act-q1','QT-1','sales_order','accepted','act-customer',(SELECT id FROM users WHERE username='owner'),now(),NULL,'q1','h'),
            ('act-q2','QT-2','quotation','issued','act-customer',(SELECT id FROM users WHERE username='owner'),now(),NULL,'q2','h'),
            ('act-q3','QT-3','quotation','cancelled','act-customer',(SELECT id FROM users WHERE username='owner'),now(),now(),'q3','h'),
            ('act-q4','QT-4','quotation','cancelled','act-customer',(SELECT id FROM users WHERE username='owner'),NULL,now(),'q4','h'),
            ('act-q5','QT-5','quotation','issued','act-customer',(SELECT id FROM users WHERE username='owner'),now(),NULL,'q5','h'),
            ('act-q6','QT-6','sales_order','accepted','act-customer',(SELECT id FROM users WHERE username='owner'),now(),NULL,'q6','h'),
            ('act-q7','QT-7','sales_order','cancelled','act-customer',(SELECT id FROM users WHERE username='owner'),now(),now(),'q7','h'),
            ('act-o1','SO-1','sales_order','cancelled','act-customer',(SELECT id FROM users WHERE username='owner'),NULL,now(),'o1','h'),
            ('act-o2','SO-2','sales_order','accepted','act-customer',(SELECT id FROM users WHERE username='owner'),NULL,NULL,'o2','h');
         INSERT INTO quote_revisions (id, work_item_id, business_id, revision_number, issued_work_version,
                snapshot_hash, public_snapshot, state, expires_at, issued_by_user_id, issued_at)
            VALUES ('act-rev-1','act-q1','legacy-public',1,1,repeat('a',64),'{}','accepted',
                    now() + interval '30 days',(SELECT id FROM users WHERE username='owner'),now());
         UPDATE sales_work_items SET quote_revision_id = 'act-rev-1' WHERE id = 'act-q1';
         INSERT INTO purchase_orders(id,order_number,supplier_id,status,created_by_user_id,confirmed_by_user_id,
                idempotency_key,payload_hash,confirmed_at) VALUES
            ('act-po1','PO-100','act-supplier','confirmed',(SELECT id FROM users WHERE username='owner'),
             (SELECT id FROM users WHERE username='owner'),'po1','h',now());
         INSERT INTO purchase_orders(id,order_number,supplier_id,status,created_by_user_id,cancelled_by_user_id,
                idempotency_key,payload_hash,cancelled_at) VALUES
            ('act-po2','PO-101','act-supplier','cancelled',(SELECT id FROM users WHERE username='owner'),
             (SELECT id FROM users WHERE username='owner'),'po2','h',now());
         INSERT INTO inventory_transfers(id,source_location_id,dest_location_id,status,created_by_user_id)
            VALUES ('act-tr','act-loc-a','act-loc-b','dispatched',(SELECT id FROM users WHERE username='owner'));
         INSERT INTO stocktake_sessions(id,location_id,status,created_by_user_id,approved_by_user_id,posted_at,approval_reason)
            VALUES ('act-st','act-loc-a','draft',(SELECT id FROM users WHERE username='owner'),
                    (SELECT id FROM users WHERE username='owner'),now(),'SECRET-REASON');
         INSERT INTO cash_sessions(id,opened_by_user_id,opening_cash,status,closed_at,closed_by_user_id,notes)
            VALUES ('act-till',(SELECT id FROM users WHERE username='owner'),0,'closed',now(),
                    (SELECT id FROM users WHERE username='owner'),'SECRET-NOTE');",
    )
    .execute(&pool)
    .await
    .expect("seed records");
    // Audit rows carry a payload full of private text that must never leave.
    let audit = |id: &'static str,
                 actor: Option<&str>,
                 action: &'static str,
                 entity: &'static str,
                 entity_id: &'static str| {
        let actor = actor.map(str::to_owned);
        let pool = pool.clone();
        async move {
            sqlx::query(
                "INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,payload)
                 VALUES ($1,$2,$3,$4,$5,'{\"reason\":\"SECRET-PAYLOAD\",\"credit_limit\":\"SECRET-LIMIT\"}')",
            )
            .bind(id)
            .bind(actor)
            .bind(action)
            .bind(entity)
            .bind(entity_id)
            .execute(&pool)
            .await
            .unwrap();
        }
    };
    let me = Some(owner.as_str());
    for (id, actor, action, entity, entity_id) in [
        (
            "a-q1-issue-old",
            me,
            "sales_work.issue",
            "sales_work_item",
            "act-q1",
        ),
        (
            "a-q1-issue",
            me,
            "quote.revision.issue",
            "sales_work_item",
            "act-q1",
        ),
        (
            "a-q1-approve",
            None,
            "quote.approve",
            "sales_work_item",
            "act-q1",
        ),
        (
            "a-q2-decline",
            None,
            "quote.decline",
            "sales_work_item",
            "act-q2",
        ),
        (
            "a-q3-cancel",
            me,
            "sales_work.cancel",
            "sales_work_item",
            "act-q3",
        ),
        (
            "a-q4-cancel",
            me,
            "sales_work.cancel",
            "sales_work_item",
            "act-q4",
        ),
        (
            "a-o1-cancel",
            me,
            "sales_work.cancel",
            "sales_work_item",
            "act-o1",
        ),
        (
            "a-q5-issue",
            me,
            "sales_work.issue",
            "sales_work_item",
            "act-q5",
        ),
        (
            "a-q6-issue",
            me,
            "sales_work.issue",
            "sales_work_item",
            "act-q6",
        ),
        (
            "a-q6-accept",
            me,
            "sales_work.accept",
            "sales_work_item",
            "act-q6",
        ),
        (
            "a-q7-cancel",
            me,
            "sales_work.cancel",
            "sales_work_item",
            "act-q7",
        ),
        (
            "a-o2-accept",
            me,
            "sales_work.accept",
            "sales_work_item",
            "act-o2",
        ),
        (
            "a-tr-create",
            me,
            "inventory_transfer.create",
            "inventory_transfer",
            "act-tr",
        ),
        (
            "a-tr-dispatch",
            me,
            "inventory_transfer.dispatch",
            "inventory_transfer",
            "act-tr",
        ),
        (
            "a-tr-receive",
            me,
            "inventory_transfer.receive",
            "inventory_transfer",
            "act-tr",
        ),
        (
            "a-tr-return",
            me,
            "inventory_transfer.return",
            "inventory_transfer",
            "act-tr",
        ),
        (
            "a-tr-cancel",
            me,
            "inventory_transfer.cancel",
            "inventory_transfer",
            "act-tr",
        ),
        (
            "a-period-close",
            me,
            "period.close",
            "accounting_period",
            "act-period",
        ),
        (
            "a-period-reopen",
            me,
            "period.reopen",
            "accounting_period",
            "act-period",
        ),
        (
            "a-dev-release",
            me,
            "device.release_hold",
            "device",
            "act-dev",
        ),
        (
            "a-dev-notes",
            me,
            "device.notes_update",
            "device",
            "act-dev",
        ),
        ("a-lost", me, "product.update", "product", "no-such-product"),
    ] {
        audit(id, actor, action, entity, entity_id).await;
    }
    // An owner correction of a posted invoice: who and when, never why.
    let mut now = dated_transaction(&pool, &owner, today, 0).await;
    insert_document(
        &mut now,
        ("act-sale-c", "sale", "SI-C"),
        Some("act-customer"),
        None,
        &owner,
    )
    .await;
    now.commit().await.unwrap();
    // The real route seals a render revision first; this fixture only needs the
    // correction row, so it steps past that guard on the disposable database.
    sqlx::raw_sql(
        "ALTER TABLE document_corrections DISABLE TRIGGER document_corrections_insert_guard;
         INSERT INTO document_corrections(id,document_id,revision,corrected_by_user_id,reason,before_facts,after_facts)
            VALUES ('act-corr','act-sale-c',2,(SELECT id FROM users WHERE username='owner'),'SECRET-REASON',
                    '{\"due_on\":\"a\"}','{\"due_on\":\"b\"}');
         ALTER TABLE document_corrections ENABLE TRIGGER document_corrections_insert_guard;",
    )
    .execute(&pool)
    .await
    .expect("correction");

    let from = today - Duration::days(1);
    let to = today + Duration::days(1);
    let owner_counts = assert_counts_match_lists(&router, &people.owner, from, to).await;
    let accountant_counts = assert_counts_match_lists(&router, &people.accountant, from, to).await;
    assert_eq!(owner_counts, accountant_counts);
    let count_of = |kind: &str| {
        owner_counts
            .iter()
            .filter(|(date, counted, _)| *date == today.to_string() && counted == kind)
            .map(|(_, _, count)| *count)
            .sum::<i64>()
    };
    for (kind, expected) in [
        ("product_added", 2),
        ("product_edited", 2),
        ("service_added", 1),
        ("service_edited", 1),
        ("customer_added", 1),
        ("supplier_added", 1),
        ("quote_issued", 3),
        ("quote_approved", 2),
        ("quote_declined", 1),
        ("quote_cancelled", 1),
        ("purchase_order", 2),
        ("purchase_order_confirmed", 1),
        ("purchase_order_cancelled", 1),
        ("transfer", 1),
        ("transfer_dispatched", 1),
        ("transfer_received", 1),
        ("transfer_returned", 1),
        ("transfer_cancelled", 1),
        ("stocktake", 1),
        ("stocktake_approved", 1),
        ("till_opened", 1),
        ("till_closed", 1),
        ("period_closed", 1),
        ("period_reopened", 1),
        ("device_identifier_corrected", 1),
        ("device_hold_released", 1),
        ("warranty_claim", 1),
        ("warranty_claim_updated", 1),
        ("invoice_corrected", 1),
        ("sale", 1),
    ] {
        assert_eq!(count_of(kind), expected, "{kind}: {owner_counts:?}");
    }

    let owner_today = activity_entries(&router, &people.owner, today, None).await;
    assert_exact_keys(&owner_today);
    // An audit row for a record that is gone, a note edit and a draft quote's
    // or an order's cancellation are not activity under any kind (an entry's
    // id is `kind:source id`).
    for source_id in [
        "a-lost",
        "a-dev-notes",
        "a-q4-cancel",
        "a-o1-cancel",
        "a-q7-cancel",
    ] {
        assert!(
            owner_today.iter().all(|e| !e["id"]
                .as_str()
                .unwrap()
                .ends_with(&format!(":{source_id}"))),
            "{source_id} is not activity"
        );
    }
    let by_id = |id: &str| entry(&owner_today, id);

    // Labels, people, places and where each one opens.
    let tr = by_id("transfer:a-tr-create");
    assert_eq!(tr["label"], "Act Shelf A → Act Shelf B");
    assert_eq!(tr["location_name"], "Act Shelf A");
    assert_eq!(tr["target"], json!({"type": "transfer", "id": "act-tr"}));
    assert_eq!(
        by_id("transfer_received:a-tr-receive")["location_name"],
        "Act Shelf B"
    );
    assert_eq!(
        by_id("transfer_returned:a-tr-return")["location_name"],
        "Act Shelf A"
    );
    let st = by_id("stocktake:act-st");
    assert_eq!(st["label"], "Act Shelf A");
    assert_eq!(st["location_name"], "Act Shelf A");
    assert_eq!(st["actor_name"], "owner");
    assert_eq!(st["target"], json!({"type": "stocktake", "id": "act-st"}));
    assert_eq!(by_id("stocktake_approved:act-st")["actor_name"], "owner");
    let po = by_id("purchase_order:act-po1");
    assert_eq!(po["label"], "PO-100");
    assert_eq!(po["party_name"], "Act Supplier");
    assert_eq!(
        po["target"],
        json!({"type": "purchase_order", "id": "act-po1"})
    );
    assert_eq!(
        by_id("purchase_order_confirmed:act-po1")["actor_name"],
        "owner"
    );
    assert_eq!(
        by_id("quote_issued:a-q1-issue")["target"],
        json!({"type": "quote", "id": "act-q1"})
    );
    assert_eq!(
        by_id("quote_issued:a-q1-issue")["party_name"],
        "Act Customer"
    );
    // A quote the customer approved is a sales order on the same row now: its
    // sent and approved steps stay listed and still open the quote.
    assert_eq!(
        by_id("quote_approved:a-q1-approve")["target"],
        json!({"type": "quote", "id": "act-q1"})
    );
    assert_eq!(by_id("quote_approved:a-q6-accept")["label"], "QT-6");
    assert_eq!(by_id("quote_issued:a-q6-issue")["label"], "QT-6");
    // Confirming a draft order and cancelling the order a quote became are
    // not quote steps.
    let order_steps: Vec<&Value> = owner_today
        .iter()
        .filter(|entry| {
            let id = entry["id"].as_str().unwrap_or_default();
            id.ends_with(":a-o1-cancel")
                || id.ends_with(":a-o2-accept")
                || id.ends_with(":a-q7-cancel")
        })
        .collect();
    assert!(order_steps.is_empty(), "{order_steps:?}");
    assert!(
        owner_today
            .iter()
            .all(|e| e["id"] != json!("quote_issued:a-q1-issue-old"))
    );
    assert_eq!(by_id("quote_issued:a-q5-issue")["label"], "QT-5");
    assert_eq!(
        by_id("quote_approved:a-q1-approve")["actor_name"],
        Value::Null
    );
    assert_eq!(
        by_id("quote_declined:a-q2-decline")["actor_name"],
        Value::Null
    );
    assert_eq!(by_id("quote_cancelled:a-q3-cancel")["label"], "QT-3");
    let till = by_id("till_opened:act-till");
    assert_eq!(till["target"], Value::Null);
    assert_eq!(till["actor_name"], "owner");
    assert_eq!(by_id("till_closed:act-till")["target"], Value::Null);
    assert_eq!(by_id("period_closed:a-period-close")["label"], "Activity");
    assert_eq!(by_id("period_closed:a-period-close")["target"], Value::Null);
    let fix = by_id("device_identifier_corrected:act-fix");
    assert_eq!(fix["label"], "Act Handset 64GB");
    assert_eq!(fix["location_name"], "Act Shelf A");
    assert_eq!(fix["actor_name"], "owner");
    assert_eq!(fix["target"], json!({"type": "device", "id": "act-dev"}));
    assert_eq!(
        by_id("device_hold_released:a-dev-release")["target"]["type"],
        "device"
    );
    let claim = by_id("warranty_claim:act-wc2");
    assert_eq!(
        claim["target"],
        json!({"type": "warranty_claim", "id": "act-claim"})
    );
    assert_eq!(by_id("warranty_claim_updated:act-wce-2")["label"], "WC-2");
    assert_eq!(
        by_id("invoice_corrected:act-corr")["target"],
        json!({"type": "document", "id": "act-sale-c"})
    );
    assert_eq!(by_id("invoice_corrected:act-corr")["label"], "SI-C");
    // Catalog: who, what and where it opens.
    let edited = owner_today
        .iter()
        .filter(|e| e["kind"] == "product_edited")
        .collect::<Vec<_>>();
    assert_eq!(edited.len(), 2, "{edited:?}");
    assert!(edited.iter().any(
        |e| e["target"] == json!({"type": "product", "id": product_id})
            && e["label"] == "Act Phone Pro"
    ));
    assert!(edited.iter().any(
        |e| e["target"] == json!({"type": "product", "id": product_id})
            && e["label"] == "Act Phone Pro 256GB"
    ));
    assert!(edited.iter().all(|e| e["actor_name"] == "owner"));
    let service_edit = owner_today
        .iter()
        .find(|e| e["kind"] == "service_edited")
        .unwrap();
    assert_eq!(
        service_edit["target"],
        json!({"type": "service", "id": service_id})
    );
    assert_eq!(
        entry(&owner_today, &format!("product_added:{product_id}"))["target"],
        json!({"type": "product", "id": product_id})
    );
    assert_eq!(
        entry(&owner_today, &format!("service_added:{service_id}"))["target"],
        json!({"type": "service", "id": service_id})
    );
    assert_eq!(
        entry(&owner_today, "customer_added:act-customer")["target"],
        json!({"type": "party", "id": "act-customer"})
    );
    assert_eq!(
        entry(&owner_today, "supplier_added:act-supplier")["target"],
        json!({"type": "party", "id": "act-supplier"})
    );

    // Cashier: catalog, customers, claims and quotes; no books.
    let cashier_counts = assert_counts_match_lists(&router, &people.cashier, from, to).await;
    let cashier_today = activity_entries(&router, &people.cashier, today, None).await;
    assert_exact_keys(&cashier_today);
    assert_eq!(
        kinds_on(&cashier_today),
        BTreeSet::from(
            [
                "customer_added",
                "product_added",
                "product_edited",
                "quote_approved",
                "quote_cancelled",
                "quote_declined",
                "quote_issued",
                "sale",
                "service_added",
                "service_edited",
                "warranty_claim",
                "warranty_claim_updated",
            ]
            .map(String::from)
        ),
        "{cashier_counts:?}"
    );
    assert!(cashier_today.iter().all(|e| e["kind"] != "sale"
        || e["id"] != "sale:act-sale-c"
        || e["actor_name"] == "owner"));

    // Nothing private, however it is asked for.
    for cookies in [&people.owner, &people.accountant, &people.cashier] {
        let text = activity_entries(&router, cookies, today, None)
            .await
            .iter()
            .map(Value::to_string)
            .collect::<String>();
        for secret in ["SECRET", "credit_limit", "reason", "payload", "limit"] {
            assert!(!text.contains(secret), "{secret} reached a response");
        }
    }
}

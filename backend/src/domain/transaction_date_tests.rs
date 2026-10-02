use super::*;

fn day(date: &str) -> NaiveDate {
    NaiveDate::parse_from_str(date, "%Y-%m-%d").unwrap()
}

#[test]
fn absent_dates_preserve_existing_payload_and_hash() {
    let before =
        serde_json::json!({"period_id":"p", "memo":null, "lines":[], "idempotency_key":"old"});
    let after = dated_payload(before.clone(), &DateInput::default()).unwrap();
    assert_eq!(before, after);
    assert_eq!(
        super::super::ledger::hash_payload(&before),
        super::super::ledger::hash_payload(&after)
    );
    assert_eq!(
        serde_json::to_value(DateInput::default()).unwrap(),
        serde_json::json!({})
    );
    let input = DateInput {
        transaction_date: Some(day("2026-06-01")),
        backdate_reason: Some("fictional history".into()),
    };
    assert_ne!(
        super::super::ledger::hash_payload(&before),
        super::super::ledger::hash_payload(&dated_payload(before, &input).unwrap())
    );
}

#[test]
fn past_dates_require_role_reason_support_and_monotonicity() {
    let today = day("2026-10-02");
    let input = DateInput {
        transaction_date: Some(day("2026-06-01")),
        backdate_reason: Some("fictional history".into()),
    };
    assert!(validate_date(&input, today, None, "owner", true).is_ok());
    assert!(validate_date(&input, today, None, "accountant", true).is_ok());
    assert_eq!(
        validate_date(&input, today, None, "cashier", true)
            .unwrap_err()
            .code,
        "forbidden"
    );
    assert!(validate_date(&input, today, None, "owner", false).is_err());
    assert!(validate_date(&input, today, Some(day("2026-06-02")), "owner", true).is_err());
    assert!(validate_date(&input, today, Some(day("2026-06-01")), "owner", true).is_ok());
    assert!(
        validate_date(
            &DateInput {
                backdate_reason: None,
                ..input.clone()
            },
            today,
            None,
            "owner",
            true
        )
        .is_err()
    );
    assert!(
        validate_date(
            &DateInput {
                transaction_date: Some(day("2026-10-03")),
                ..input
            },
            today,
            None,
            "owner",
            true
        )
        .is_err()
    );
    assert_eq!(
        validate_date(&DateInput::default(), today, None, "cashier", false).unwrap(),
        today
    );
}

#[test]
fn date_inputs_reject_invalid_dates_and_authority_fields() {
    for json in [
        r#"{"transaction_date":"2026-02-29"}"#,
        r#"{"transaction_date":"2026-6-01"}"#,
        r#"{"transaction_date":null}"#,
        r#"{"backdate_reason":null}"#,
        r#"{"transaction_date":"2026-06-01T00:00:00Z"}"#,
        r#"{"recorded_at":"2026-06-01"}"#,
        r#"{"role":"owner"}"#,
    ] {
        assert!(serde_json::from_str::<DateInput>(json).is_err(), "{json}");
    }
    assert!(serde_json::from_str::<DateInput>(r#"{"transaction_date":"2024-02-29"}"#).is_ok());
}

use crate::domain::ledger::{LedgerPost, post_zero_effect_ledger_with_issue_identity};
use crate::test_support::{LIVE_DB, OwnedTestPostgres};

struct Fixture {
    pool: PgPool,
    actor: String,
    period: String,
}
impl Fixture {
    async fn new(pool: PgPool) -> Self {
        crate::bootstrap_owner(&pool, "date-owner", "disposable-only-password")
            .await
            .unwrap();
        let actor = sqlx::query_scalar("SELECT id FROM users WHERE username='date-owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let period = crate::ids::new_id();
        sqlx::query("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status,created_by_user_id) VALUES($1,'Date fixture','2020-01-01','2099-12-31','open',$2)").bind(&period).bind(&actor).execute(&pool).await.unwrap();
        Self {
            pool,
            actor,
            period,
        }
    }
    async fn shell(&self, tx: &mut Transaction<'_, Postgres>, origin: Option<String>) -> String {
        let id = crate::ids::new_id();
        post_zero_effect_ledger_with_issue_identity(
            tx,
            &self.actor,
            LedgerPost {
                document_id: id.clone(),
                doc_type: "sale",
                number_prefix: "SI",
                period_id: self.period.clone(),
                party_id: None,
                originating_document_id: origin,
                linked_document_id: None,
                offset_amount: None,
                memo: "Date fixture".into(),
                lines: vec![],
                reversal_of_journal_id: None,
                source: "sale",
            },
            None,
        )
        .await
        .unwrap();
        id
    }
    async fn watermark(&self) -> (Option<NaiveDate>, i64) {
        sqlx::query_as(
            "SELECT last_date,last_sequence FROM transaction_date_cursor WHERE singleton",
        )
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }
}
fn past(date: &str) -> DateInput {
    DateInput {
        transaction_date: Some(day(date)),
        backdate_reason: Some("Disposable fictional history".into()),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs owned disposable Docker database and coordinator slot"]
async fn foundation_guards_metadata_economic_rollback_and_actual_clocks() {
    let _guard = LIVE_DB.lock().await;
    let pg = OwnedTestPostgres::spawn();
    let f = Fixture::new(pg.migrated_pool().await).await;
    assert_eq!(f.watermark().await, (None, 0));
    sqlx::query("INSERT INTO documents(id,doc_type,status,doc_number,posted_at) VALUES('date-metadata','warranty_claim','posted','WC-date',clock_timestamp())").execute(&f.pool).await.unwrap();
    assert_eq!(f.watermark().await, (None, 0));
    let missing=sqlx::query("INSERT INTO documents(id,doc_type,status,doc_number,period_id,posted_at,posted_by_user_id) VALUES('date-bypass','sale','posted','SI-bypass',$1,clock_timestamp(),$2)")
        .bind(&f.period).bind(&f.actor).execute(&f.pool).await.unwrap_err();
    assert_eq!(
        missing.as_database_error().unwrap().code().as_deref(),
        Some("23514")
    );
    let mut metadata = f.pool.begin().await.unwrap();
    admit(&mut metadata, &f.actor, &past("2026-06-01"), true)
        .await
        .unwrap();
    metadata.commit().await.unwrap();
    assert_eq!(f.watermark().await, (None, 0));
    let mut tx = f.pool.begin().await.unwrap();
    let c = admit(&mut tx, &f.actor, &past("2026-06-01"), true)
        .await
        .unwrap();
    let first = f.shell(&mut tx, None).await;
    let child = f.shell(&mut tx, Some(first.clone())).await;
    assert_eq!(
        require(&mut tx).await.unwrap().transaction_sequence,
        c.transaction_sequence
    );
    tx.commit().await.unwrap();
    assert_eq!(f.watermark().await, (Some(day("2026-06-01")), 1));
    let facts:Vec<(NaiveDate,i64,NaiveDate)>=sqlx::query_as("SELECT d.transaction_date,d.transaction_sequence,(d.posted_at AT TIME ZONE 'Asia/Qatar')::date FROM documents d WHERE d.id=ANY($1) ORDER BY d.id")
        .bind(vec![first.clone(),child]).fetch_all(&f.pool).await.unwrap();
    assert_eq!(facts.len(), 2);
    for (date, seq, recorded) in facts {
        assert_eq!(date, day("2026-06-01"));
        assert_eq!(seq, 1);
        assert!(recorded > date);
    }
    let mut rollback = f.pool.begin().await.unwrap();
    admit(&mut rollback, &f.actor, &past("2026-07-01"), true)
        .await
        .unwrap();
    let lost = f.shell(&mut rollback, None).await;
    rollback.rollback().await.unwrap();
    assert_eq!(f.watermark().await, (Some(day("2026-06-01")), 1));
    assert!(
        !sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM documents WHERE id=$1)")
            .bind(lost)
            .fetch_one(&f.pool)
            .await
            .unwrap()
    );
    let mut old = f.pool.begin().await.unwrap();
    assert!(
        admit(&mut old, &f.actor, &past("2026-05-31"), true)
            .await
            .is_err()
    );
    old.rollback().await.unwrap();
    assert!(
        sqlx::query("UPDATE documents SET transaction_date='2026-06-02' WHERE id=$1")
            .bind(first)
            .execute(&f.pool)
            .await
            .is_err()
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs owned disposable Docker database and coordinator slot"]
async fn foundation_period_role_and_nested_context_bounds() {
    let _guard = LIVE_DB.lock().await;
    let pg = OwnedTestPostgres::spawn();
    let f = Fixture::new(pg.migrated_pool().await).await;
    sqlx::query("INSERT INTO users(id,username,password_hash,role) SELECT 'date-cashier','date-cashier',password_hash,'cashier' FROM users WHERE id=$1").bind(&f.actor).execute(&f.pool).await.unwrap();
    let mut tx = f.pool.begin().await.unwrap();
    assert_eq!(
        admit(&mut tx, "date-cashier", &past("2026-06-01"), true)
            .await
            .unwrap_err()
            .code,
        "forbidden"
    );
    tx.rollback().await.unwrap();
    let mut tx = f.pool.begin().await.unwrap();
    admit(&mut tx, &f.actor, &past("2026-06-01"), true)
        .await
        .unwrap();
    assert!(
        admit(&mut tx, &f.actor, &past("2026-06-02"), true)
            .await
            .is_err()
    );
    assert!(
        admit(&mut tx, "date-cashier", &DateInput::default(), false)
            .await
            .is_err()
    );
    let narrower = crate::ids::new_id();
    sqlx::query("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES($1,'Narrow','2026-07-01','2026-07-31','open')").bind(&narrower).execute(&mut *tx).await.unwrap();
    assert!(
        crate::domain::period::lock_open_period(&mut tx, &narrower)
            .await
            .is_err()
    );
    assert!(
        crate::domain::period::lock_open_period(&mut tx, &f.period)
            .await
            .is_ok()
    );
    tx.rollback().await.unwrap();
    assert_eq!(f.watermark().await, (None, 0));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs owned disposable Docker database and coordinator slot"]
async fn foundation_concurrent_first_posts_serialize_before_economic_reads() {
    let _guard = LIVE_DB.lock().await;
    let pg = OwnedTestPostgres::spawn();
    let f = Fixture::new(pg.migrated_pool().await).await;
    let mut first = f.pool.begin().await.unwrap();
    admit(&mut first, &f.actor, &past("2026-06-01"), true)
        .await
        .unwrap();
    f.shell(&mut first, None).await;
    let p = f.pool.clone();
    let a = f.actor.clone();
    let period = f.period.clone();
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let other = tokio::spawn(async move {
        let f = Fixture {
            pool: p,
            actor: a,
            period,
        };
        let mut tx = f.pool.begin().await.unwrap();
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        sender.send(pid).unwrap();
        let c = admit(&mut tx, &f.actor, &past("2026-07-01"), true)
            .await
            .unwrap();
        f.shell(&mut tx, None).await;
        tx.commit().await.unwrap();
        c
    });
    let pid = receiver.await.unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(3),async {
        loop {
            let waiting:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event_type='Lock')").bind(pid).fetch_one(&f.pool).await.unwrap();
            if waiting { break; } tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    }).await.expect("second first-post actually waits on chronology lock");
    assert!(!other.is_finished());
    first.commit().await.unwrap();
    let c = other.await.unwrap();
    assert_eq!(c.transaction_sequence, 2);
    assert_eq!(f.watermark().await, (Some(day("2026-07-01")), 2));
    let mut earlier = f.pool.begin().await.unwrap();
    assert!(
        admit(&mut earlier, &f.actor, &past("2026-06-02"), true)
            .await
            .is_err()
    );
    earlier.rollback().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs owned disposable Docker database and coordinator slot"]
async fn foundation_schema_local_admission_does_not_share_business_cursor() {
    let _guard = LIVE_DB.lock().await;
    let pg = OwnedTestPostgres::spawn();
    let f = Fixture::new(pg.migrated_pool().await).await;
    sqlx::raw_sql("CREATE SCHEMA date_other; CREATE TABLE date_other.users (LIKE public.users INCLUDING ALL); INSERT INTO date_other.users SELECT * FROM public.users; CREATE TABLE date_other.transaction_date_cursor (LIKE public.transaction_date_cursor INCLUDING ALL); INSERT INTO date_other.transaction_date_cursor(singleton) VALUES(TRUE);").execute(&f.pool).await.unwrap();
    let mut first = f.pool.begin().await.unwrap();
    admit(&mut first, &f.actor, &past("2026-07-01"), true)
        .await
        .unwrap();
    let mut other = f.pool.begin().await.unwrap();
    sqlx::query("SET LOCAL search_path=date_other,pg_catalog")
        .execute(&mut *other)
        .await
        .unwrap();
    let c = tokio::time::timeout(
        std::time::Duration::from_secs(1),
        admit(&mut other, &f.actor, &past("2026-06-01"), true),
    )
    .await
    .expect("other business has independent cursor")
    .unwrap();
    assert_eq!(c.transaction_date, day("2026-06-01"));
    assert_eq!(
        require(&mut first).await.unwrap().transaction_date,
        day("2026-07-01")
    );
    first.rollback().await.unwrap();
    other.rollback().await.unwrap();
    assert_eq!(f.watermark().await, (None, 0));
}

#[test]
fn backdate_reason_bound_counts_unicode_scalars_including_whitespace() {
    let mut input = past("2026-06-01");
    input.backdate_reason = Some("ع".repeat(500));
    assert!(validate_date(&input, day("2026-10-02"), None, "owner", true).is_ok());
    input.backdate_reason = Some("ع".repeat(501));
    assert_eq!(
        validate_date(&input, day("2026-10-02"), None, "owner", true)
            .unwrap_err()
            .code,
        "transaction_date_reason_invalid"
    );
    input.backdate_reason = Some(" ".repeat(500));
    assert!(validate_date(&input, day("2026-10-02"), None, "owner", true).is_err());
}

#[test]
fn unsupported_and_nested_financial_requests_do_not_ignore_dates() {
    let sale = serde_json::json!({"idempotency_key":"strict","period_id":"p","lines":[],"settlements":[],"transaction_date":"2026-06-01"});
    assert!(serde_json::from_value::<crate::domain::sale::SaleRequest>(sale.clone()).is_err());
    let trade = serde_json::json!({"idempotency_key":"strict","period_id":"p","party_id":"party","offset_amount":"1.00","sale":sale,"purchase":{"idempotency_key":"strict-purchase","period_id":"p","party_id":"party","source":"individual","settlements":[]}});
    assert!(serde_json::from_value::<crate::domain::trade_in::TradeInRequest>(trade).is_err());
    let journal = serde_json::json!({"idempotency_key":"strict","period_id":"p","lines":[],"transaction_date":"2026-06-01"});
    assert!(serde_json::from_value::<crate::domain::posting::PostJournalRequest>(journal).is_err());
}

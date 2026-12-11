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
        crate::bootstrap_owner(&pool, "date_owner", "disposable-only-password")
            .await
            .unwrap();
        let actor = sqlx::query_scalar("SELECT id FROM users WHERE username='date_owner'")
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
    let facts:Vec<(NaiveDate,i64,NaiveDate)>=sqlx::query_as("SELECT d.transaction_date,d.transaction_sequence,(d.posted_at AT TIME ZONE business_time_zone())::date FROM documents d WHERE d.id=ANY($1) ORDER BY d.id")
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
    sqlx::raw_sql("CREATE SCHEMA date_other; CREATE TABLE date_other.users (LIKE public.users INCLUDING ALL); INSERT INTO date_other.users SELECT * FROM public.users; CREATE TABLE date_other.staff_permission_overrides (LIKE public.staff_permission_overrides INCLUDING ALL); CREATE VIEW date_other.staff_permission_adjustments AS SELECT user_id, permission, allowed FROM date_other.staff_permission_overrides; CREATE TABLE date_other.transaction_date_cursor (LIKE public.transaction_date_cursor INCLUDING ALL); INSERT INTO date_other.transaction_date_cursor(singleton) VALUES(TRUE); CREATE FUNCTION date_other.business_time_zone() RETURNS TEXT LANGUAGE sql STABLE AS $$ SELECT 'Asia/Qatar'::text $$;").execute(&f.pool).await.unwrap();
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

#[test]
fn eligible_envelopes_preserve_native_hashes_and_reject_nested_dates() {
    use crate::domain::sale::SaleRequest;
    let native = serde_json::json!({"idempotency_key":"envelope", "period_id":"p",
        "lines":[],"settlements":[]});
    let envelope = DatedRequest::<SaleRequest>::from_value(native.clone()).unwrap();
    let serialized = serde_json::to_value(&envelope.command).unwrap();
    assert_eq!(
        dated_payload(serialized.clone(), &envelope.date).unwrap(),
        serialized
    );
    let mut dated = native.clone();
    dated["transaction_date"] = serde_json::json!("2026-06-01");
    dated["backdate_reason"] = serde_json::json!("  Fictional history 🧾  ");
    let envelope = DatedRequest::<SaleRequest>::from_value(dated).unwrap();
    assert_eq!(envelope.date.transaction_date, Some(day("2026-06-01")));
    assert_eq!(
        envelope.date.backdate_reason.as_deref(),
        Some("  Fictional history 🧾  ")
    );
    for value in [
        serde_json::json!({"idempotency_key":"x","period_id":"p","lines":[],"settlements":[],"transaction_date":null}),
        serde_json::json!({"idempotency_key":"x","period_id":"p","lines":[],"settlements":[{"method":"bank_transfer","amount":"1.00","transaction_date":"2026-06-01"}]}),
        serde_json::json!({"idempotency_key":"x","period_id":"p","lines":[{"kind":"service","unit_price":"1.00","backdate_reason":"nested"}],"settlements":[]}),
        serde_json::json!({"idempotency_key":"x","period_id":"p","lines":[],"settlements":[],"posted_at":"2026-06-01"}),
    ] {
        assert!(DatedRequest::<SaleRequest>::from_value(value).is_err());
    }
}

fn tender(method: &str, amount: &str) -> crate::domain::commerce::SettlementInput {
    serde_json::from_value(serde_json::json!({"method":method,"amount":amount})).unwrap()
}

#[test]
fn historical_tenders_are_bank_first_and_never_open_a_cash_session() {
    assert!(historical_tenders(&[tender("bank_transfer", "1.00")], true).is_ok());
    assert!(historical_tenders(&[tender("on_account", "1.00")], true).is_ok());
    assert!(historical_tenders(&[tender("on_account", "1.00")], false).is_err());
    for method in ["cash", "card", "customer_deposit", "supplier_advance"] {
        assert!(historical_tenders(&[tender(method, "1.00")], true).is_err());
    }
    let mut bank = tender("bank_transfer", "1.00");
    bank.cash_session_id = Some("session".into());
    assert!(historical_tenders(&[bank], true).is_err());
}

struct HistoryFixture {
    base: Fixture,
    party: String,
    service: String,
    variant: String,
}
impl HistoryFixture {
    async fn new(pool: PgPool) -> Self {
        let base = Fixture::new(pool).await;
        let party = crate::ids::new_id();
        sqlx::query("INSERT INTO parties(id,display_name,is_customer,is_supplier,customer_payment_terms_days,supplier_payment_terms_days) VALUES($1,'Fictional dual-role test',TRUE,TRUE,30,30)")
            .bind(&party).execute(&base.pool).await.unwrap();
        let service = crate::ids::new_id();
        sqlx::query(
            "INSERT INTO services(id,name,created_by_user_id) VALUES($1,'Historical service',$2)",
        )
        .bind(&service)
        .bind(&base.actor)
        .execute(&base.pool)
        .await
        .unwrap();
        let product = crate::ids::new_id();
        let variant = crate::ids::new_id();
        sqlx::query("INSERT INTO products(id,name) VALUES($1,'Historical stock')")
            .bind(&product)
            .execute(&base.pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO variants(id,product_id,sku,name,tracking_mode,condition_default) VALUES($1,$2,'HIST-1','Historical quantity','quantity','new')").bind(&variant).bind(&product).execute(&base.pool).await.unwrap();
        Self {
            base,
            party,
            service,
            variant,
        }
    }
    fn sale(
        &self,
        key: &str,
        kind: &str,
        qty: &str,
        price: &str,
        method: &str,
        amount: &str,
    ) -> crate::domain::sale::SaleRequest {
        serde_json::from_value(serde_json::json!({"idempotency_key":key,"period_id":self.base.period,"party_id":self.party,
            "lines":[{"kind":kind,"quantity":qty,"unit_price":price,
                "variant_id":if kind=="accessory"{Some(&self.variant)}else{None},
                "service_id":if kind=="service"{Some(&self.service)}else{None}}],
            "settlements":[{"method":method,"amount":amount}]})).unwrap()
    }
    async fn post_sale(
        &self,
        key: &str,
        date: &str,
        kind: &str,
        qty: &str,
        price: &str,
        method: &str,
        amount: &str,
    ) -> Result<crate::domain::ledger::DocumentView, AppError> {
        crate::domain::sale::post_sale_authorized_dated(
            &self.base.pool,
            &self.base.actor,
            true,
            true,
            self.sale(key, kind, qty, price, method, amount),
            past(date),
        )
        .await
    }
    fn money(
        &self,
        key: &str,
        amount: &str,
        target: Option<&str>,
    ) -> crate::domain::payments::MoneyRequest {
        serde_json::from_value(serde_json::json!({"idempotency_key":key,"period_id":self.base.period,"party_id":self.party,
            "settlements":[{"method":"bank_transfer","amount":amount}],
            "allocations":target.map(|id|vec![serde_json::json!({"document_id":id,"amount":amount})])})).unwrap()
    }
    async fn purchase(
        &self,
        key: &str,
        date: &str,
        qty: &str,
        cost: &str,
        method: &str,
        amount: &str,
    ) -> Result<crate::domain::ledger::DocumentView, AppError> {
        let request=serde_json::from_value(serde_json::json!({"idempotency_key":key,"period_id":self.base.period,"party_id":self.party,"source":"supplier",
            "accessories":[{"variant_id":self.variant,"quantity":qty,"unit_cost":cost}],"settlements":[{"method":method,"amount":amount}]})).unwrap();
        crate::domain::purchase::post_purchase_dated(
            &self.base.pool,
            &self.base.actor,
            request,
            past(date),
        )
        .await
    }
    async fn report(
        &self,
        kind: &str,
        from: &str,
        to: &str,
        limit: i64,
        cursor: Option<String>,
    ) -> crate::domain::operational_reports::OperationalReport {
        crate::domain::operational_reports::operational_report(
            &self.base.pool,
            kind,
            crate::domain::operational_reports::OperationalReportFilter {
                from_date: Some(day(from)),
                to_date: Some(day(to)),
                location_id: None,
                entry_kind: None,
                cursor,
                limit,
            },
            &self.base.actor,
            true,
            true,
        )
        .await
        .unwrap()
    }
}

#[tokio::test]
#[ignore = "owned disposable PostgreSQL; coordinator heavy slot"]
async fn historical_stock_rounding_month_filters_and_replay_preserve_recorded_clocks() {
    use rust_decimal::Decimal;
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let f = HistoryFixture::new(postgres.migrated_pool().await).await;
    // Three units of inventory have a rounded total of QAR10.00. The existing
    // issue engine must retain its final depletion remainder (3.33 + 6.67).
    let unit = crate::ids::new_id();
    let pack = crate::ids::new_id();
    sqlx::query("INSERT INTO catalog_base_units(id,name,symbol) VALUES($1,'History units','hist')")
        .bind(&unit)
        .execute(&f.base.pool)
        .await
        .unwrap();
    sqlx::query("UPDATE variants SET base_unit_id=$1,stock_precision_class='whole',unit_configuration_version=1 WHERE id=$2").bind(&unit).bind(&f.variant).execute(&f.base.pool).await.unwrap();
    sqlx::query("INSERT INTO catalog_pack_versions(id,pack_key,version,variant_id,name,symbol,stock_numerator,stock_denominator,created_by_user_id) VALUES($1,$1,1,$2,'Three units','3u',3,1,$3)").bind(&pack).bind(&f.variant).bind(&f.base.actor).execute(&f.base.pool).await.unwrap();
    let request=serde_json::from_value(serde_json::json!({"idempotency_key":"june-intake","period_id":f.base.period,"party_id":f.party,"source":"supplier",
        "accessories":[{"variant_id":f.variant,"quantity":"1","unit_cost":"10.00","pack_version_id":pack}],"settlements":[{"method":"bank_transfer","amount":"10.00"}]})).unwrap();
    crate::domain::purchase::post_purchase_dated(
        &f.base.pool,
        &f.base.actor,
        request,
        past("2026-06-01"),
    )
    .await
    .unwrap();
    let first = f
        .post_sale(
            "june-one",
            "2026-06-02",
            "accessory",
            "1",
            "10.00",
            "bank_transfer",
            "10.00",
        )
        .await
        .unwrap();
    let second = f
        .post_sale(
            "june-two",
            "2026-06-02",
            "accessory",
            "2",
            "10.00",
            "bank_transfer",
            "20.00",
        )
        .await
        .unwrap();
    let values:Vec<Decimal>=sqlx::query_scalar("SELECT value_amount FROM stock_cost_events WHERE document_id IN ($1,$2) AND quantity<0 ORDER BY transaction_sequence")
        .bind(&first.id).bind(&second.id).fetch_all(&f.base.pool).await.unwrap();
    assert_eq!(values, vec![Decimal::new(-333, 2), Decimal::new(-667, 2)]);
    f.purchase(
        "july-intake",
        "2026-07-01",
        "1",
        "50.00",
        "bank_transfer",
        "50.00",
    )
    .await
    .unwrap();
    assert_eq!(
        f.purchase(
            "late-june-intake",
            "2026-06-30",
            "1",
            "100.00",
            "bank_transfer",
            "100.00"
        )
        .await
        .unwrap_err()
        .code,
        "transaction_date_before_activity"
    );
    let page = f.report("sales", "2026-06-01", "2026-06-30", 1, None).await;
    assert_eq!(page.rows.len(), 1);
    assert_eq!(page.rows[0]["document_id"], second.id);
    assert_eq!(page.rows[0]["transaction_date"], "2026-06-02");
    assert_eq!(page.rows[0]["transaction_date_source"], "explicit");
    let next = f
        .report("sales", "2026-06-01", "2026-06-30", 1, page.next_cursor)
        .await;
    assert_eq!(next.rows.len(), 1);
    assert_eq!(next.rows[0]["document_id"], first.id);
    assert!(next.next_cursor.is_none());
    assert!(
        f.report("sales", "2026-07-01", "2026-07-31", 10, None)
            .await
            .rows
            .is_empty()
    );
    let costs:Decimal=sqlx::query_scalar("SELECT SUM(jl.debit_amount-jl.credit_amount) FROM journals j JOIN journal_lines jl ON jl.journal_id=j.id JOIN accounts a ON a.id=jl.account_id WHERE a.account_purpose='cogs_accessory' AND j.transaction_date BETWEEN '2026-06-01' AND '2026-06-30'").fetch_one(&f.base.pool).await.unwrap();
    assert_eq!(costs, Decimal::new(1000, 2));
    let pnl = crate::domain::reports::profit_and_loss(
        &f.base.pool,
        Some(day("2026-06-01")),
        Some(day("2026-06-30")),
    )
    .await
    .unwrap();
    assert_eq!(pnl.gross_profit, "20.00");
    assert_eq!(pnl.net_result, "20.00");

    let unbalanced:i64=sqlx::query_scalar("SELECT COUNT(*) FROM (SELECT journal_id FROM journal_lines GROUP BY journal_id HAVING SUM(debit_amount-credit_amount)<>0) q").fetch_one(&f.base.pool).await.unwrap();
    assert_eq!(unbalanced, 0);
    let actual: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT posted_at FROM documents WHERE id=$1")
            .bind(&first.id)
            .fetch_one(&f.base.pool)
            .await
            .unwrap();
    assert!(actual.date_naive() > day("2026-06-02"));
    sqlx::query("UPDATE accounting_periods SET status='closed',closed_at=now(),closed_by_user_id=$2 WHERE id=$1")
        .bind(&f.base.period)
        .bind(&f.base.actor)
        .execute(&f.base.pool)
        .await
        .unwrap();
    let replay = f
        .post_sale(
            "june-one",
            "2026-06-02",
            "accessory",
            "1",
            "10.00",
            "bank_transfer",
            "10.00",
        )
        .await
        .unwrap();
    assert_eq!(replay.id, first.id);
    let mut changed = past("2026-06-02");
    changed.backdate_reason = Some("Changed reason".into());
    let err = crate::domain::sale::post_sale_authorized_dated(
        &f.base.pool,
        &f.base.actor,
        true,
        true,
        f.sale(
            "june-one",
            "accessory",
            "1",
            "10.00",
            "bank_transfer",
            "10.00",
        ),
        changed,
    )
    .await
    .unwrap_err();
    assert_eq!(err.code, "idempotency_mismatch");
    f.base.pool.close().await;
}

#[tokio::test]
#[ignore = "owned disposable PostgreSQL; coordinator heavy slot"]
async fn historical_terms_receipts_deposit_advance_children_and_role_boundaries() {
    use crate::domain::payments::*;
    use rust_decimal::Decimal;
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let f = HistoryFixture::new(postgres.migrated_pool().await).await;
    let sale = f
        .post_sale(
            "dated-ar",
            "2026-06-01",
            "service",
            "1",
            "100.00",
            "on_account",
            "100.00",
        )
        .await
        .unwrap();
    let due: NaiveDate = sqlx::query_scalar(
        "SELECT due_on FROM subledger_entries WHERE document_id=$1 AND entry_kind='receivable'",
    )
    .bind(&sale.id)
    .fetch_one(&f.base.pool)
    .await
    .unwrap();
    assert_eq!(due, day("2026-07-01"));
    // Changing current terms does not change the original contractual due date.
    sqlx::query("UPDATE parties SET customer_payment_terms_days=5,supplier_payment_terms_days=5 WHERE id=$1")
        .bind(&f.party)
        .execute(&f.base.pool)
        .await
        .unwrap();
    post_customer_receipt_dated(
        &f.base.pool,
        &f.base.actor,
        f.money("dated-partial", "25.00", Some(&sale.id)),
        past("2026-06-02"),
    )
    .await
    .unwrap();
    let deposit = post_customer_deposit_dated(
        &f.base.pool,
        &f.base.actor,
        f.money("dated-deposit", "20.00", Some(&sale.id)),
        past("2026-06-03"),
    )
    .await
    .unwrap();
    let purchase = f
        .purchase(
            "dated-ap",
            "2026-06-04",
            "1",
            "80.00",
            "on_account",
            "80.00",
        )
        .await
        .unwrap();
    let advance = post_supplier_advance_dated(
        &f.base.pool,
        &f.base.actor,
        f.money("dated-advance", "10.00", Some(&purchase.id)),
        past("2026-06-05"),
    )
    .await
    .unwrap();
    post_supplier_payment_dated(
        &f.base.pool,
        &f.base.actor,
        f.money("dated-pay", "15.00", Some(&purchase.id)),
        past("2026-06-06"),
    )
    .await
    .unwrap();
    let balances:Vec<(String,Decimal)>=sqlx::query_as("SELECT entry_kind,SUM(open_amount) FROM subledger_entries WHERE document_id IN ($1,$2) GROUP BY entry_kind ORDER BY entry_kind").bind(&sale.id).bind(&purchase.id).fetch_all(&f.base.pool).await.unwrap();
    assert_eq!(
        balances,
        vec![
            ("payable".into(), Decimal::new(5500, 2)),
            ("receivable".into(), Decimal::new(5500, 2))
        ]
    );
    let current_due: NaiveDate = sqlx::query_scalar(
        "SELECT due_on FROM subledger_entries WHERE document_id=$1 AND entry_kind='receivable'",
    )
    .bind(&sale.id)
    .fetch_one(&f.base.pool)
    .await
    .unwrap();
    assert_eq!(current_due, due);
    for doc in [&deposit.id, &advance.id] {
        let violations:i64=sqlx::query_scalar("SELECT COUNT(*) FROM documents child JOIN documents parent ON parent.id=$1 WHERE child.originating_document_id=parent.id AND (child.transaction_date,child.transaction_sequence) IS DISTINCT FROM (parent.transaction_date,parent.transaction_sequence)").bind(doc).fetch_one(&f.base.pool).await.unwrap();
        assert_eq!(violations, 0);
    }
    let bad_allocations:i64=sqlx::query_scalar("SELECT COUNT(*) FROM allocations a JOIN documents d ON d.id=a.document_id WHERE (a.transaction_date,a.transaction_sequence) IS DISTINCT FROM (d.transaction_date,d.transaction_sequence)").fetch_one(&f.base.pool).await.unwrap();
    assert_eq!(bad_allocations, 0);
    let dues = f.report("dues", "2026-06-01", "2026-06-30", 10, None).await;
    assert_eq!(dues.rows.len(), 1);
    assert_eq!(dues.rows[0]["open_amount"], "55.00");
    assert_eq!(dues.rows[0]["transaction_date"], "2026-06-01");
    let before = f.base.watermark().await;
    assert_eq!(
        f.post_sale(
            "dated-cash-reject",
            "2026-06-06",
            "service",
            "1",
            "1.00",
            "cash",
            "1.00"
        )
        .await
        .unwrap_err()
        .code,
        "transaction_date_unsupported"
    );
    assert_eq!(f.base.watermark().await, before);
    let mut tx = f.base.pool.begin().await.unwrap();
    let ctx = admit(&mut tx, &f.base.actor, &past("2026-06-06"), true)
        .await
        .unwrap();
    assert!(ctx.is_historical);
    validate_sources(&mut tx, std::slice::from_ref(&sale.id))
        .await
        .unwrap();
    tx.rollback().await.unwrap();
    sqlx::query("UPDATE users SET role='cashier' WHERE id=$1")
        .bind(&f.base.actor)
        .execute(&f.base.pool)
        .await
        .unwrap();
    assert_eq!(
        f.post_sale(
            "dated-role-reject",
            "2026-06-06",
            "service",
            "1",
            "1.00",
            "bank_transfer",
            "1.00"
        )
        .await
        .unwrap_err()
        .code,
        "forbidden"
    );
    assert_eq!(f.base.watermark().await, before);
    f.base.pool.close().await;
}

#[tokio::test]
#[ignore = "owned disposable PostgreSQL; coordinator heavy slot"]
async fn historical_upgrade_preserves_legacy_hash_due_snapshot_and_qatar_fallback() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = PgPool::connect(&postgres.url).await.unwrap();
    // Match application startup before applying historical business migrations.
    crate::ensure_control_schema(&postgres.url).await.unwrap();
    let mut before = sqlx::migrate!("./migrations");
    before.migrations = std::borrow::Cow::Owned(
        before
            .migrations
            .iter()
            .filter(|m| m.version < 72)
            .cloned()
            .collect(),
    );
    before.run(&pool).await.unwrap();
    crate::seed::seed(&pool).await.unwrap();
    let f = HistoryFixture::new(pool).await;
    let request = f.sale(
        "legacy-native-key",
        "service",
        "1",
        "100.00",
        "on_account",
        "100.00",
    );
    let hash = crate::domain::ledger::hash_payload(&serde_json::to_value(&request).unwrap());
    let doc = crate::ids::new_id();
    let journal = crate::ids::new_id();
    let entry = crate::ids::new_id();
    let mut tx = f.base.pool.begin().await.unwrap();
    sqlx::query("INSERT INTO documents(id,doc_type,status,doc_number,period_id,party_id,posted_at,posted_by_user_id) VALUES($1,'sale','posted','SI-legacy-date',$2,$3,'2026-06-01T22:30:00Z',$4)").bind(&doc).bind(&f.base.period).bind(&f.party).bind(&f.base.actor).execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO document_lines(id,document_id,line_no,line_kind,service_id,quantity,unit_price,line_amount,identity_snapshot) VALUES($1,$2,1,'service',$3,1,100,100,'{\"service_name\":\"Legacy service\"}')").bind(crate::ids::new_id()).bind(&doc).bind(&f.service).execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO journals(id,document_id,period_id,source,posted_at,posted_by_user_id) VALUES($1,$2,$3,'sale','2026-06-01T22:30:00Z',$4)").bind(&journal).bind(&doc).bind(&f.base.period).bind(&f.base.actor).execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO journal_lines(id,journal_id,line_no,account_id,party_id,debit_amount,credit_amount) SELECT $1,$2,1,id,$3,100,0 FROM accounts WHERE account_purpose='ar'").bind(crate::ids::new_id()).bind(&journal).bind(&f.party).execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO journal_lines(id,journal_id,line_no,account_id,party_id,debit_amount,credit_amount) SELECT $1,$2,2,id,$3,0,100 FROM accounts WHERE account_purpose='revenue_service'").bind(crate::ids::new_id()).bind(&journal).bind(&f.party).execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO subledger_entries(id,party_id,entry_kind,document_id,journal_id,amount,open_amount,payment_terms_days_snapshot,due_on,payment_terms_snapshot_source) VALUES($1,$2,'receivable',$3,$4,100,100,17,'2026-06-18','captured_at_posting')").bind(&entry).bind(&f.party).bind(&doc).bind(&journal).execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO idempotency_keys(actor_user_id,request_key,payload_hash,document_id,journal_id) VALUES($1,'legacy-native-key',$2,$3,$4)").bind(&f.base.actor).bind(&hash).bind(&doc).bind(&journal).execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO document_issue_snapshots(document_id,issuer,tax_status,tax_applied) VALUES($1,'{\"name\":\"Legacy shop\",\"address\":null,\"phone\":null,\"email\":null}','non_tax_invoice',false)").bind(&doc).execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();
    let snapshot: Option<serde_json::Value> = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&doc)
    .fetch_one(&f.base.pool)
    .await
    .unwrap();
    crate::db::migrate_business(&f.base.pool).await.unwrap();
    assert_eq!(f.base.watermark().await, (Some(day("2026-06-02")), 0));
    let columns: (Option<NaiveDate>, Option<i64>) =
        sqlx::query_as("SELECT transaction_date,transaction_sequence FROM documents WHERE id=$1")
            .bind(&doc)
            .fetch_one(&f.base.pool)
            .await
            .unwrap();
    assert_eq!(columns, (None, None));
    let after: Option<serde_json::Value> = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&doc)
    .fetch_one(&f.base.pool)
    .await
    .unwrap();
    assert_eq!(snapshot, after);
    let view = crate::domain::sale::post_sale_authorized_dated(
        &f.base.pool,
        &f.base.actor,
        true,
        true,
        request,
        DateInput::default(),
    )
    .await
    .unwrap();
    assert_eq!(view.id, doc);
    assert_eq!(view.transaction_date, Some(day("2026-06-02")));
    assert_eq!(
        view.transaction_date_source.as_deref(),
        Some("legacy_recorded")
    );
    f.post_sale(
        "later-history",
        "2026-07-01",
        "service",
        "1",
        "1.00",
        "bank_transfer",
        "1.00",
    )
    .await
    .unwrap();
    sqlx::query("UPDATE accounting_periods SET status='closed',closed_at=now(),closed_by_user_id=$2 WHERE id=$1")
        .bind(&f.base.period)
        .bind(&f.base.actor)
        .execute(&f.base.pool)
        .await
        .unwrap();
    let replay = crate::domain::sale::post_sale_authorized_dated(
        &f.base.pool,
        &f.base.actor,
        true,
        true,
        f.sale(
            "legacy-native-key",
            "service",
            "1",
            "100.00",
            "on_account",
            "100.00",
        ),
        DateInput::default(),
    )
    .await
    .unwrap();
    assert_eq!(replay.id, doc);
    let preserved:(String,NaiveDate,i32)=sqlx::query_as("SELECT k.payload_hash,s.due_on,s.payment_terms_days_snapshot FROM idempotency_keys k JOIN subledger_entries s ON s.document_id=k.document_id WHERE k.request_key='legacy-native-key'").fetch_one(&f.base.pool).await.unwrap();
    assert_eq!(preserved, (hash, day("2026-06-18"), 17));
    f.base.pool.close().await;
}

#[tokio::test]
#[ignore = "owned disposable PostgreSQL; coordinator heavy slot"]
async fn historical_opening_and_unsupported_policy_roots_leave_no_partial_effects() {
    use crate::domain::opening::*;
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let f = HistoryFixture::new(postgres.migrated_pool().await).await;
    let bank: String = sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose='bank'")
        .fetch_one(&f.base.pool)
        .await
        .unwrap();
    let cash: String = sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose='cash'")
        .fetch_one(&f.base.pool)
        .await
        .unwrap();
    let capital: String =
        sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose='capital'")
            .fetch_one(&f.base.pool)
            .await
            .unwrap();
    let opening = |key: &str, account: &str| {
        serde_json::from_value::<OpeningRequest>(serde_json::json!({"idempotency_key":key,"period_id":f.base.period,"lines":[{"account_id":account,"debit":"500.00","credit":"0.00"},{"account_id":capital,"debit":"0.00","credit":"500.00"}]})).unwrap()
    };
    let view = post_opening_dated(
        &f.base.pool,
        &f.base.actor,
        opening("bank-opening", &bank),
        past("2026-06-01"),
    )
    .await
    .unwrap();
    assert_eq!(view.transaction_date, Some(day("2026-06-01")));
    let before = f.base.watermark().await;
    let cash_opening_error = post_opening_dated(
        &f.base.pool,
        &f.base.actor,
        opening("cash-opening-reject", &cash),
        past("2026-06-02"),
    )
    .await
    .unwrap_err();
    assert_eq!(cash_opening_error.code, "transaction_date_unsupported");
    assert_eq!(
        cash_opening_error.message,
        "A cash opening balance can't use an earlier date. Enter it with today's date."
    );
    sqlx::query("INSERT INTO variant_lot_settings(variant_id,lot_tracking,expiry_tracking) VALUES($1,TRUE,TRUE)").bind(&f.variant).execute(&f.base.pool).await.unwrap();
    assert_eq!(
        f.purchase(
            "lot-history-reject",
            "2026-06-02",
            "1",
            "1.00",
            "bank_transfer",
            "1.00"
        )
        .await
        .unwrap_err()
        .code,
        "transaction_date_unsupported"
    );
    sqlx::query("UPDATE variant_lot_settings SET lot_tracking=FALSE,expiry_tracking=FALSE WHERE variant_id=$1").bind(&f.variant).execute(&f.base.pool).await.unwrap();
    sqlx::query("INSERT INTO inventory_lots(id,variant_id,supplier_lot_code,created_by_user_id) VALUES($1,$2,'Retained history',$3)").bind(crate::ids::new_id()).bind(&f.variant).bind(&f.base.actor).execute(&f.base.pool).await.unwrap();
    for (index, qty) in [(0, 1), (1, -1)] {
        sqlx::query("INSERT INTO inventory_lot_events(id,variant_id,location_id,lot_id,quantity,event_kind,created_by_user_id) SELECT $1,$2,id,(SELECT id FROM inventory_lots WHERE variant_id=$2 LIMIT 1),$3,'fixture_history',$4 FROM inventory_locations LIMIT 1")
            .bind(format!("date-lot-history-{index}")).bind(&f.variant).bind(qty).bind(&f.base.actor).execute(&f.base.pool).await.unwrap();
    }
    assert_eq!(
        f.purchase(
            "disabled-lot-history-reject",
            "2026-06-02",
            "1",
            "1.00",
            "bank_transfer",
            "1.00"
        )
        .await
        .unwrap_err()
        .code,
        "transaction_date_unsupported"
    );
    let promotion = crate::ids::new_id();
    sqlx::query("INSERT INTO promotions(id,name,discount_kind,discount_value,starts_at,ends_at,is_active,created_by_user_id) VALUES($1,'Ended retained promotion','fixed_qar',1,'2025-01-01','2025-01-02',FALSE,$2)").bind(&promotion).bind(&f.base.actor).execute(&f.base.pool).await.unwrap();
    assert_eq!(
        f.post_sale(
            "ended-promotion-reject",
            "2026-06-02",
            "service",
            "1",
            "1.00",
            "bank_transfer",
            "1.00"
        )
        .await
        .unwrap_err()
        .code,
        "transaction_date_unsupported"
    );
    sqlx::query("DELETE FROM promotions WHERE id=$1")
        .bind(&promotion)
        .execute(&f.base.pool)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE shop_settings SET warranty_terms_text='Current default coverage' WHERE id=1",
    )
    .execute(&f.base.pool)
    .await
    .unwrap();
    let device = || {
        let mut device = f.sale(
            "default-warranty-reject",
            "service",
            "1",
            "1.00",
            "bank_transfer",
            "1.00",
        );
        device.lines[0].kind = "device".into();
        device.lines[0].device_id = Some("must-not-be-looked-up-before-policy-gate".into());
        device.lines[0].service_id = None;
        device
    };
    assert_eq!(
        crate::domain::sale::post_sale_authorized_dated(
            &f.base.pool,
            &f.base.actor,
            true,
            true,
            device(),
            past("2026-06-02")
        )
        .await
        .unwrap_err()
        .code,
        "transaction_date_unsupported"
    );
    // With warranties turned off there is none to date, so the sale goes on
    // to look for its device.
    sqlx::query("UPDATE shop_settings SET capability_warranties=FALSE WHERE id=1")
        .execute(&f.base.pool)
        .await
        .unwrap();
    let missing = crate::domain::sale::post_sale_authorized_dated(
        &f.base.pool,
        &f.base.actor,
        true,
        true,
        device(),
        past("2026-06-02"),
    )
    .await
    .unwrap_err();
    assert_ne!(missing.code, "transaction_date_unsupported", "{missing:?}");
    let customer=serde_json::from_value(serde_json::json!({"idempotency_key":"customer-purchase-reject","period_id":f.base.period,"party_id":f.party,"source":"individual","accessories":[],"settlements":[]})).unwrap();
    assert_eq!(
        crate::domain::purchase::post_purchase_dated(
            &f.base.pool,
            &f.base.actor,
            customer,
            past("2026-06-02")
        )
        .await
        .unwrap_err()
        .code,
        "transaction_date_unsupported"
    );
    assert_eq!(f.base.watermark().await, before);
    let facts:(i64,i64,i64)=sqlx::query_as("SELECT (SELECT COUNT(*) FROM documents WHERE doc_type<>'warranty_claim'),(SELECT COUNT(*) FROM stock_cost_events),(SELECT COUNT(*) FROM idempotency_keys)").fetch_one(&f.base.pool).await.unwrap();
    assert_eq!(facts, (1, 0, 1));
    f.base.pool.close().await;
}

#[tokio::test]
#[ignore = "owned disposable PostgreSQL; coordinator heavy slot"]
async fn historical_http_readiness_typed_errors_and_staff_redaction_keep_authority() {
    use crate::test_support::{call, cookies_from, get_authed, json_body, json_request, send};
    use axum::http::{Method, StatusCode};
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    let f = HistoryFixture::new(pool).await;
    assert_eq!(
        call(router.clone(), "/api/transaction-date").await.status(),
        StatusCode::UNAUTHORIZED
    );
    let login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"date_owner","password":"disposable-only-password"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(login.status(), StatusCode::OK);
    let cookies = cookies_from(&login);
    let readiness =
        json_body(get_authed(router.clone(), "/api/transaction-date", &cookies).await).await;
    assert_eq!(readiness["timezone"], "Asia/Qatar");
    assert_eq!(readiness["reason_max_length"], 500);
    assert_eq!(readiness["reason_length_unit"], "unicode_scalar_values");
    assert_eq!(readiness["can_post_historical"], true);
    assert!(readiness["earliest_transaction_date"].is_null());
    let body = dated_payload(
        serde_json::to_value(f.sale(
            "http-date-sale",
            "service",
            "1",
            "10.00",
            "bank_transfer",
            "10.00",
        ))
        .unwrap(),
        &past("2026-06-01"),
    )
    .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/sales",
            body.clone(),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let view = json_body(response).await;
    assert_eq!(view["transaction_date"], "2026-06-01");
    assert_ne!(view["posted_at"], "2026-06-01");
    let mut invalid = body.clone();
    invalid["idempotency_key"] = serde_json::json!("http-invalid");
    invalid["transaction_date"] = serde_json::Value::Null;
    let response = send(
        router.clone(),
        json_request(Method::POST, "/api/sales", invalid, Some(&cookies), true),
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        json_body(response).await["error"]["code"],
        "transaction_date_invalid"
    );
    let mut nested = body.clone();
    nested["idempotency_key"] = serde_json::json!("http-nested-date");
    nested["settlements"][0]["transaction_date"] = serde_json::json!("2026-06-01");
    assert_eq!(
        send(
            router.clone(),
            json_request(Method::POST, "/api/sales", nested, Some(&cookies), true)
        )
        .await
        .status(),
        StatusCode::BAD_REQUEST
    );
    // Domain revalidation must use the active persisted role, never request role.
    sqlx::query("UPDATE users SET role='cashier' WHERE id=$1")
        .bind(&f.base.actor)
        .execute(&f.base.pool)
        .await
        .unwrap();
    let readiness =
        json_body(get_authed(router.clone(), "/api/transaction-date", &cookies).await).await;
    assert_eq!(readiness["can_post_historical"], false);
    let response = get_authed(
        router.clone(),
        &format!("/api/documents/{}", view["id"].as_str().unwrap()),
        &cookies,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let staff = json_body(response).await;
    assert!(staff["journal_lines"].as_array().unwrap().is_empty());
    assert_eq!(staff["transaction_date"], "2026-06-01");
    let mut denied = body;
    denied["idempotency_key"] = serde_json::json!("http-cashier-date");
    assert_eq!(
        send(
            router.clone(),
            json_request(Method::POST, "/api/sales", denied, Some(&cookies), true)
        )
        .await
        .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(f.base.watermark().await, (Some(day("2026-06-01")), 1));
    f.base.pool.close().await;
}

#[tokio::test]
#[ignore = "owned disposable PostgreSQL; coordinator heavy slot"]
async fn historical_stock_age_pages_verified_null_inbound_and_rejects_missing_stale_anchors() {
    use crate::domain::operational_reports::{OperationalReportFilter, operational_report};
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    async fn stock_age(
        f: &HistoryFixture,
        cursor: Option<String>,
    ) -> Result<crate::domain::operational_reports::OperationalReport, AppError> {
        operational_report(
            &f.base.pool,
            "stock_age",
            OperationalReportFilter {
                from_date: None,
                to_date: None,
                location_id: None,
                entry_kind: None,
                cursor,
                limit: 1,
            },
            &f.base.actor,
            true,
            true,
        )
        .await
    }
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let f = HistoryFixture::new(postgres.migrated_pool().await).await;
    let variant = crate::ids::new_id();
    sqlx::query("INSERT INTO variants(id,product_id,sku,name,tracking_mode,condition_default,required_identifier_kind) SELECT $1,product_id,'DATE-AGE-SERIAL','Date age serialized','serialized','new','serial' FROM variants WHERE id=$2").bind(&variant).bind(&f.variant).execute(&f.base.pool).await.unwrap();
    let location: String =
        sqlx::query_scalar("SELECT current_location_id FROM shop_settings WHERE id=1")
            .fetch_one(&f.base.pool)
            .await
            .unwrap();
    for id in ["date-age-a", "date-age-b", "date-age-c"] {
        sqlx::query("INSERT INTO devices(id,variant_id,condition_at_acquisition,status,acquisition_cost,current_cost,location_id,location_provenance) VALUES($1,$2,'new','available',10,10,$3,'legacy_current_shop_backfill')")
            .bind(id).bind(&variant).bind(&location).execute(&f.base.pool).await.unwrap();
    }
    // Include one correctly dated inbound before traversing the entire null
    // bucket, so both cursor branches and their boundary are exercised.
    let capital: String =
        sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose='capital'")
            .fetch_one(&f.base.pool)
            .await
            .unwrap();
    let opening=serde_json::from_value(serde_json::json!({"idempotency_key":"age-dated-opening","period_id":f.base.period,
        "devices":[{"variant_id":variant,"condition":"new","unit_cost":"10.00","identifiers":[{"identifier_type":"serial","value":"HIST-AGE-SERIAL","manufacturer_scope":"Fictional test maker"}]}],
        "lines":[{"account_id":capital,"debit":"0.00","credit":"10.00"}]})).unwrap();
    crate::domain::opening::post_opening_dated(
        &f.base.pool,
        &f.base.actor,
        opening,
        past("2026-06-01"),
    )
    .await
    .unwrap();
    let first = stock_age(&f, None).await.unwrap();
    assert_eq!(first.rows.len(), 1);
    assert_eq!(first.rows[0]["transaction_date"], "2026-06-01");
    let dated_cursor = first.next_cursor.clone().unwrap();
    let mut cursor = first.next_cursor;
    let mut ids = Vec::new();
    let mut first_null_cursor = None;
    while let Some(next) = cursor {
        let page = stock_age(&f, Some(next)).await.unwrap();
        assert_eq!(page.rows.len(), 1);
        assert!(page.rows[0]["stocked_at"].is_null());
        assert!(page.rows[0]["transaction_date"].is_null());
        assert!(page.rows[0]["age_days"].is_null());
        ids.push(page.rows[0]["device_id"].as_str().unwrap().to_string());
        if first_null_cursor.is_none() {
            first_null_cursor = page.next_cursor.clone();
        }
        cursor = page.next_cursor;
    }
    assert_eq!(ids, vec!["date-age-a", "date-age-b", "date-age-c"]);
    let missing = URL_SAFE_NO_PAD.encode("v1\t-\tdate-age-missing\t");
    assert_eq!(
        stock_age(&f, Some(missing)).await.unwrap_err().code,
        "validation_failed"
    );
    // A null anchor must still refer to a currently reportable device.
    sqlx::query("UPDATE devices SET status='sold',location_id=NULL,location_provenance=NULL WHERE id='date-age-a'").execute(&f.base.pool).await.unwrap();
    assert_eq!(
        stock_age(&f, first_null_cursor).await.unwrap_err().code,
        "validation_failed"
    );
    // A supplied null timestamp cannot substitute for a real inbound clock.
    let dated_id = first.rows[0]["device_id"].as_str().unwrap();
    let forged_null = URL_SAFE_NO_PAD.encode(format!("v1\t-\t{dated_id}\t"));
    assert_eq!(
        stock_age(&f, Some(forged_null)).await.unwrap_err().code,
        "validation_failed"
    );
    // Replacing the latest inbound must invalidate the old actual-time anchor.
    let mut tx = f.base.pool.begin().await.unwrap();
    admit(&mut tx, &f.base.actor, &past("2026-06-02"), true)
        .await
        .unwrap();
    for (quantity, value, kind) in [
        (
            rust_decimal::Decimal::NEGATIVE_ONE,
            rust_decimal::Decimal::new(-10, 0),
            "return_out",
        ),
        (
            rust_decimal::Decimal::ONE,
            rust_decimal::Decimal::new(10, 0),
            "return_in",
        ),
    ] {
        crate::domain::stock::insert_stock_event_no_doc(
            &mut tx,
            chrono::Utc::now(),
            &variant,
            Some(dated_id),
            quantity,
            rust_decimal::Decimal::new(10, 0),
            value,
            kind,
            &f.base.actor,
            &location,
            "captured_current_shop",
        )
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();
    assert_eq!(
        stock_age(&f, Some(dated_cursor)).await.unwrap_err().code,
        "validation_failed"
    );
    f.base.pool.close().await;
}

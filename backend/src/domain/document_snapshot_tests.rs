use std::collections::HashSet;

use super::*;
use crate::domain::commerce::SettlementInput;
use crate::domain::ledger::{list_document_register_page, load_document_pool};
use crate::domain::returns::{SaleReturnRequest, SaleReturnService, post_sale_return};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::test_support::{LIVE_DB, OwnedTestPostgres};

#[test]
fn public_contract_drops_internal_fields_and_preserves_unknown_net() {
    let identity: RenderLineIdentity = serde_json::from_value(serde_json::json!({
        "recorded_at_posting":false,"brand":null,"product_name":null,
        "variant_name":null,"sku":null,"service_name":null,"base_unit_name":null,
        "base_unit_symbol":null,"pack_name":null,"pack_symbol":null,
        "transaction_quantity":null,"transaction_unit_price":null,"imeis":[],
        "serial":null,"transaction_unit_cost":"900.00","internal_notes":"private"
    }))
    .unwrap();
    let line = RenderDocumentLine {
        line_no: 1,
        line_kind: "service".into(),
        quantity: "1.0000".into(),
        unit_price: "0.01".into(),
        gross_amount: "0.01".into(),
        net_amount: None,
        identity,
        line_discount_amount: None,
        line_discount_percent: None,
        options: None,
    };
    let json = serde_json::to_value(line).unwrap();
    assert!(json["net_amount"].is_null());
    assert!(json["identity"].get("transaction_unit_cost").is_none());
    assert!(json["identity"].get("internal_notes").is_none());
    assert_eq!(
        serde_json::to_value(IdentityProvenance::LegacyUnknown).unwrap(),
        "legacy_unknown"
    );
}

#[test]
fn canonical_v1_checksum_fixture_is_stable() {
    let document: RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    assert_eq!(
        render_document_sha256(&document).unwrap(),
        include_str!("fixtures/render_document_v1.sha256").trim()
    );
    let mut changed = document.clone();
    changed.customer.as_mut().unwrap().name = Some("Another identity".into());
    assert_ne!(
        render_document_sha256(&document).unwrap(),
        render_document_sha256(&changed).unwrap()
    );
}

#[test]
fn accepted_offer_text_and_reference_are_canonical_and_optional() {
    let mut document: RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    assert!(document.accepted_offer.is_none());
    assert!(
        serde_json::to_value(&document)
            .unwrap()
            .get("accepted_offer")
            .is_none()
    );
    document.accepted_offer = Some(RenderAcceptedOffer {
        business_id: "authorized-business".into(),
        quote_id: "accepted-work".into(),
        revision_id: "accepted-revision".into(),
        snapshot_hash: "a".repeat(64),
        offered_terms: Some("Delivery after customer confirmation.".into()),
        customer_reference: Some("PO-100".into()),
        payment_terms_days: Some(30),
    });
    let digest = render_document_sha256(&document).unwrap();
    let mut changed = document.clone();
    changed.accepted_offer.as_mut().unwrap().offered_terms =
        Some("Different accepted terms.".into());
    assert_ne!(render_document_sha256(&changed).unwrap(), digest);
    let mut changed = document.clone();
    changed.accepted_offer.as_mut().unwrap().customer_reference = Some("PO-101".into());
    assert_ne!(render_document_sha256(&changed).unwrap(), digest);
    let serialized = serde_json::to_string(&document).unwrap();
    assert_eq!(
        serde_json::from_str::<RenderDocument>(&serialized).unwrap(),
        document
    );
}

#[test]
fn effective_date_is_optional_and_does_not_rewrite_actual_issue_time() {
    let legacy: RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    let old_hash = render_document_sha256(&legacy).unwrap();
    assert_eq!(
        old_hash,
        include_str!("fixtures/render_document_v1.sha256").trim()
    );
    assert!(legacy.transaction_date.is_none());
    assert!(legacy.transaction_date_source.is_none());
    let old_json = serde_json::to_value(&legacy).unwrap();
    assert!(old_json.get("transaction_date").is_none());
    assert!(old_json.get("transaction_date_source").is_none());
    let mut explicit_null = old_json.clone();
    explicit_null["transaction_date"] = serde_json::Value::Null;
    explicit_null["transaction_date_source"] = serde_json::Value::Null;
    let null_legacy: RenderDocument = serde_json::from_value(explicit_null).unwrap();
    assert_eq!(render_document_sha256(&null_legacy).unwrap(), old_hash);
    let mut historical = legacy.clone();
    historical.transaction_date = Some("2026-06-01".into());
    historical.transaction_date_source = Some("explicit".into());
    let reference: RenderDocument = serde_json::from_str(include_str!(
        "fixtures/render_document_v1_transaction_date.json"
    ))
    .unwrap();
    assert_eq!(reference, historical);
    let historical_json = serde_json::to_value(&historical).unwrap();
    assert_eq!(historical_json["transaction_date"], "2026-06-01");
    assert_eq!(historical_json["transaction_date_source"], "explicit");
    assert_eq!(historical_json["issued_at"], old_json["issued_at"]);
    assert_eq!(historical.amounts, legacy.amounts);
    assert_eq!(historical.lines, legacy.lines);
    assert_eq!(historical.terms, legacy.terms);
    assert!(historical_json.get("backdate_reason").is_none());
    assert!(historical_json.get("transaction_sequence").is_none());
    assert_ne!(render_document_sha256(&historical).unwrap(), old_hash);
    assert_eq!(
        serde_json::from_value::<RenderDocument>(historical_json).unwrap(),
        historical
    );
    let mut changed = historical.clone();
    changed.transaction_date = Some("2026-06-02".into());
    assert_ne!(
        render_document_sha256(&changed).unwrap(),
        render_document_sha256(&historical).unwrap()
    );
    changed = historical.clone();
    changed.transaction_date_source = Some("server_today".into());
    assert_ne!(
        render_document_sha256(&changed).unwrap(),
        render_document_sha256(&historical).unwrap()
    );
    let mut invalid = old_json;
    invalid["transaction_date"] = serde_json::json!("2026-02-30");
    assert!(serde_json::from_value::<RenderDocument>(invalid).is_err());
}

#[test]
fn credit_allowance_original_ar_uses_signed_on_account_evidence() {
    use crate::domain::ledger::{
        original_on_account_doc_eligible, original_on_account_from_evidence,
    };
    let amount = rust_decimal::Decimal::new(-125, 2);
    assert!(original_on_account_doc_eligible("sale_credit_note", None));
    assert_eq!(
        original_on_account_from_evidence(true, true, amount),
        amount
    );
    assert_eq!(
        original_on_account_from_evidence(true, false, amount),
        rust_decimal::Decimal::ZERO
    );
}

fn request(key: &str) -> SaleRequest {
    SaleRequest {
        charges: None,
        service: None,
        customer_reference: None,
        customer_notes: None,
        idempotency_key: key.into(),
        period_id: "s2-period".into(),
        party_id: Some("s2-party".into()),
        memo: Some("Private staff memo".into()),
        discount_amount: Some("0.01".into()),
        warranty_policy_id: None,
        credit_override_reason: None,
        manual_discount_reason: None,
        promotion_preview_token: None,
        lines: vec![SaleLineInput {
            kind: "service".into(),
            device_id: None,
            variant_id: None,
            service_id: Some("s2-service".into()),
            quantity: Some("3".into()),
            unit_price: "0.01".into(),
            pack_version_id: None,
            line_amount_override: None,
            discount_amount: None,
            discount_percent: None,
            options: None,
            note: None,
        }],
        settlements: vec![SettlementInput {
            method: "on_account".into(),
            amount: "0.02".into(),
            terminal_reference: None,
            cash_session_id: None,
        }],
        due_on: None,
        payment_terms_days: None,
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; cargo test document_snapshot -- --ignored --test-threads=1"]
async fn issue_replay_history_return_rollback_and_ordinary_role_guards() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    // Create the legacy record before the date-admission migration, matching
    // an actual upgrade instead of inserting around the new economic guard.
    crate::ensure_control_schema(&postgres.url).await.unwrap();
    let pool = sqlx::PgPool::connect(&postgres.url).await.unwrap();
    sqlx::migrate!("./migrations")
        .run_to(71, &pool)
        .await
        .unwrap();
    crate::seed::seed(&pool).await.unwrap();
    crate::bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .unwrap();
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    for sql in [
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('s2-period','S2', '2026-01-01','2026-12-31','open')",
        "INSERT INTO parties(id,display_name,is_customer,phone,email,customer_payment_terms_days) VALUES('s2-party','Original customer',true,'5550000','original@example.invalid',30)",
        "INSERT INTO services(id,name) VALUES('s2-service','Original service')",
        "ALTER TABLE shop_settings ADD COLUMN IF NOT EXISTS business_address TEXT",
        "ALTER TABLE shop_settings ADD COLUMN IF NOT EXISTS business_phone TEXT",
        "ALTER TABLE shop_settings ADD COLUMN IF NOT EXISTS business_email TEXT",
        "UPDATE shop_settings SET shop_name='Original issuer',business_address='Original address',business_phone='5551000',business_email='issuer@example.invalid' WHERE id=1",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }

    sqlx::query("INSERT INTO documents(id,doc_type,status,doc_number,party_id) VALUES('s2-legacy','sale','posted','SI-old','s2-party')").execute(&pool).await.unwrap();
    crate::db::migrate(&pool).await.unwrap();

    let mut tasks = Vec::new();
    for _ in 0..6 {
        let p = pool.clone();
        let a = actor.clone();
        tasks.push(tokio::spawn(async move {
            post_sale(&p, &a, true, request("s2-same")).await.unwrap()
        }));
    }
    let mut documents = Vec::new();
    for task in tasks {
        documents.push(task.await.unwrap());
    }
    let sale = &documents[0];
    assert!(
        documents
            .iter()
            .all(|d| d.id == sale.id && d.doc_number == sale.doc_number)
    );
    assert_eq!(sale.doc_number, "KW-SI-00000001");
    assert_eq!(
        sale.render_document.issuer.address.as_deref(),
        Some("Original address")
    );
    assert_eq!(
        sale.render_document.issuer.phone.as_deref(),
        Some("5551000")
    );
    assert_eq!(
        sale.render_document.issuer.email.as_deref(),
        Some("issuer@example.invalid")
    );
    assert_eq!(
        sale.render_document.amounts,
        RenderAmounts {
            subtotal: "0.03".into(),
            discount: "0.01".into(),
            tax: "0.00".into(),
            total: "0.02".into(),
            ..RenderAmounts::default()
        }
    );
    assert_eq!(
        sale.render_document.lines[0].net_amount.as_deref(),
        Some("0.02")
    );
    assert_eq!(sale.render_document.terms.payment_terms_days, Some(30));
    assert_eq!(sale.render_document.original_on_account, "0.02");
    let event_count: i64 = sqlx::query_scalar("SELECT count(*) FROM document_event_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(event_count, 1);
    let journal_count: i64 = sqlx::query_scalar("SELECT count(*) FROM journals")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(journal_count, 1);
    let receivable: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT sum(amount) FROM subledger_entries WHERE entry_kind='receivable'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(receivable, rust_decimal::Decimal::new(2, 2));
    let mut changed = request("s2-same");
    changed.memo = Some("changed payload".into());
    assert_eq!(
        post_sale(&pool, &actor, true, changed)
            .await
            .unwrap_err()
            .code,
        "idempotency_mismatch"
    );

    for sql in [
        "UPDATE parties SET display_name='Current customer',phone='999',email='current@example.invalid',is_active=false WHERE id='s2-party'",
        "UPDATE services SET name='Current service' WHERE id='s2-service'",
        "UPDATE shop_settings SET shop_name='Current issuer',business_address='Changed address',business_phone='9991000',business_email='changed@example.invalid',tax_configured=true WHERE id=1",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    let historical = load_document_pool(&pool, &sale.id).await.unwrap();
    assert_eq!(historical.render_document, sale.render_document);
    assert_eq!(
        render_document_sha256(&historical.render_document).unwrap(),
        render_document_sha256(&sale.render_document).unwrap()
    );
    let page = list_document_register_page(
        &pool,
        "sale",
        false,
        Some("Original customer"),
        None,
        None,
        false,
        0,
        50,
    )
    .await
    .unwrap();
    assert_eq!(
        page.rows[0].party_name.as_deref(),
        Some("Original customer")
    );
    assert_eq!(page.rows[0].party_name_provenance, "recorded_at_issue");
    let public = serde_json::to_string(&historical.render_document).unwrap();
    for forbidden in [
        "unit_cost",
        "Private staff memo",
        "journal_lines",
        "Current customer",
    ] {
        assert!(!public.contains(forbidden));
    }
    sqlx::query("UPDATE parties SET is_active=true WHERE id='s2-party'")
        .execute(&pool)
        .await
        .unwrap();
    let returned = post_sale_return(
        &pool,
        &actor,
        SaleReturnRequest {
            idempotency_key: "s2-return".into(),
            period_id: "s2-period".into(),
            original_sale_id: sale.id.clone(),
            memo: None,
            devices: None,
            accessories: None,
            services: Some(vec![SaleReturnService {
                service_id: "s2-service".into(),
                quantity: Some("3".into()),
            }]),
            settlements: vec![SettlementInput {
                method: "on_account".into(),
                amount: "0.02".into(),
                terminal_reference: None,
                cash_session_id: None,
            }],
        },
    )
    .await
    .unwrap();
    assert_eq!(
        returned.render_document.amounts,
        sale.render_document.amounts
    );
    assert_eq!(
        returned.render_document.lines[0]
            .identity
            .service_name
            .as_deref(),
        Some("Original service")
    );
    assert_eq!(returned.render_document.original_on_account, "-0.02");

    let legacy = load_document_pool(&pool, "s2-legacy").await.unwrap();
    assert_eq!(legacy.render_document.snapshot_version, 0);
    assert_eq!(
        legacy.render_document.identity_provenance,
        IdentityProvenance::LegacyUnknown
    );
    assert!(legacy.render_document.issuer.name.is_none());
    assert!(legacy.render_document.customer.is_none());
    assert_eq!(legacy.tax_status, "legacy_unknown");
    let snap_count: i64 = sqlx::query_scalar("SELECT count(*) FROM document_render_snapshots")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(snap_count, 2, "legacy GET does not backfill");

    // Inject failure after ledger/AR/idempotency writes: deferred outbox must
    // abort the complete transaction, including the number-series advance.
    sqlx::query("CREATE FUNCTION s2_fail_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected event failure'; END; $$").execute(&pool).await.unwrap();
    sqlx::query("CREATE TRIGGER s2_event_failure BEFORE INSERT ON document_event_outbox FOR EACH ROW EXECUTE FUNCTION s2_fail_event()").execute(&pool).await.unwrap();
    assert!(
        post_sale(&pool, &actor, true, request("s2-fail"))
            .await
            .is_err()
    );
    let failed_keys: i64 =
        sqlx::query_scalar("SELECT count(*) FROM idempotency_keys WHERE request_key='s2-fail'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(failed_keys, 0);
    let after_journals: i64 = sqlx::query_scalar("SELECT count(*) FROM journals")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(after_journals, 2);
    let after_series: i64 =
        sqlx::query_scalar("SELECT last_value FROM document_number_series WHERE doc_type='sale'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(after_series, 1);
    sqlx::query("DROP TRIGGER s2_event_failure ON document_event_outbox")
        .execute(&pool)
        .await
        .unwrap();
    let retry = post_sale(&pool, &actor, true, request("s2-fail"))
        .await
        .unwrap();
    assert_eq!(retry.doc_number, "KW-SI-00000002");

    // Audit actor survives user rename and removal without a mutable FK rewrite.
    sqlx::query("INSERT INTO users(id,username,password_hash,role) VALUES('s2-removed','Original actor','not-a-login','accountant')").execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id) VALUES('s2-removal','s2-removed','fixture','fixture','fixture')").execute(&pool).await.unwrap();
    sqlx::query("DELETE FROM users WHERE id='s2-removed'")
        .execute(&pool)
        .await
        .unwrap();
    let snapshot: serde_json::Value =
        sqlx::query_scalar("SELECT actor_snapshot FROM audit_events WHERE id='s2-removal'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(snapshot["username"], "Original actor");
    assert_eq!(snapshot["user_id"], "s2-removed");

    sqlx::query("CREATE ROLE s2_ordinary NOLOGIN")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("GRANT USAGE ON SCHEMA public TO s2_ordinary")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("GRANT SELECT,INSERT,UPDATE,DELETE,TRUNCATE ON audit_events,document_lines,document_render_snapshots TO s2_ordinary").execute(&pool).await.unwrap();
    let statements = [
        (
            "UPDATE audit_events SET action='tampered' WHERE id='s2-removal'",
            false,
        ),
        ("DELETE FROM audit_events WHERE id='s2-removal'", false),
        ("TRUNCATE audit_events", false),
        (
            "UPDATE document_lines SET line_amount=999 WHERE document_id=$1",
            true,
        ),
        ("DELETE FROM document_lines WHERE document_id=$1", true),
        (
            "INSERT INTO document_lines(id,document_id,line_no,line_kind) VALUES('tamper',$1,99,'service')",
            true,
        ),
        (
            "UPDATE document_render_snapshots SET render_document='{}' WHERE document_id=$1",
            true,
        ),
    ];
    for (statement, with_document_id) in statements {
        let mut tx = pool.begin().await.unwrap();
        sqlx::query("SET LOCAL ROLE s2_ordinary")
            .execute(&mut *tx)
            .await
            .unwrap();
        let query = sqlx::query(statement);
        let query = if with_document_id {
            query.bind(&sale.id)
        } else {
            query
        };
        let error = query.execute(&mut *tx).await.unwrap_err();
        let db = error.as_database_error().unwrap();
        assert!(
            db.message().contains("immutable"),
            "unexpected guard: {error}"
        );
        tx.rollback().await.unwrap();
    }
    // Include the referencing table and explicitly grant its TRUNCATE right.
    // A single-table failure could otherwise be only a fulfillment FK error.
    sqlx::query("GRANT TRUNCATE ON fulfillment_record_lines TO s2_ordinary")
        .execute(&pool)
        .await
        .unwrap();
    let line_count: i64 = sqlx::query_scalar("SELECT count(*) FROM document_lines")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(
        line_count > 0,
        "truncate regression requires retained issued lines"
    );
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE s2_ordinary")
        .execute(&mut *tx)
        .await
        .unwrap();
    let error = sqlx::query("TRUNCATE document_lines, fulfillment_record_lines")
        .execute(&mut *tx)
        .await
        .unwrap_err();
    let db = error.as_database_error().unwrap();
    assert_eq!(
        db.code().as_deref(),
        Some("P0001"),
        "not an FK or privilege rejection: {error}"
    );
    assert_eq!(db.message(), "posted ledger rows are immutable");
    tx.rollback().await.unwrap();
    let retained: i64 = sqlx::query_scalar("SELECT count(*) FROM document_lines")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(retained, line_count);

    // Positive control, only inside this owned DB transaction: without the
    // statement trigger, the exact ordinary-role command must succeed. Rollback
    // restores both rows and trigger state; never disable guards in a live DB.
    let mut control = pool.begin().await.unwrap();
    sqlx::query("ALTER TABLE document_lines DISABLE TRIGGER document_lines_no_truncate")
        .execute(&mut *control)
        .await
        .unwrap();
    sqlx::query("SET LOCAL ROLE s2_ordinary")
        .execute(&mut *control)
        .await
        .unwrap();
    sqlx::query("TRUNCATE document_lines, fulfillment_record_lines")
        .execute(&mut *control)
        .await
        .expect("positive control proves no FK/privilege blocker");
    let empty: i64 = sqlx::query_scalar("SELECT count(*) FROM document_lines")
        .fetch_one(&mut *control)
        .await
        .unwrap();
    assert_eq!(empty, 0);
    control.rollback().await.unwrap();
    let restored: i64 = sqlx::query_scalar("SELECT count(*) FROM document_lines")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(restored, line_count);
    let enabled: String = sqlx::query_scalar("SELECT tgenabled::text FROM pg_trigger WHERE tgname='document_lines_no_truncate' AND tgrelid='document_lines'::regclass")
        .fetch_one(&pool).await.unwrap();
    assert_eq!(enabled, "O", "rollback restores the statement guard");
    pool.close().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; cargo test document_snapshot -- --ignored --test-threads=1"]
async fn number_series_concurrent_collision_rollback_and_schema_scope() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    sqlx::query("INSERT INTO documents(id,doc_type,status,doc_number) VALUES('legacy-conflict','sale','draft','KW-SI-00000001')").execute(&pool).await.unwrap();
    let mut tasks = Vec::new();
    for n in 0..12 {
        let p = pool.clone();
        tasks.push(tokio::spawn(async move {
            let mut tx = p.begin().await.unwrap();
            let number = allocate_document_number(&mut tx, "sale", "SI")
                .await
                .unwrap();
            sqlx::query(
                "INSERT INTO documents(id,doc_type,status,doc_number) VALUES($1,'sale','draft',$2)",
            )
            .bind(format!("same8pre-{n}"))
            .bind(&number)
            .execute(&mut *tx)
            .await
            .unwrap();
            tx.commit().await.unwrap();
            number
        }));
    }
    let mut numbers = HashSet::new();
    for task in tasks {
        assert!(numbers.insert(task.await.unwrap()));
    }
    assert_eq!(numbers.len(), 12);
    assert!(numbers.contains("KW-SI-00000002"));
    assert!(numbers.contains("KW-SI-00000013"));
    let mut rollback = pool.begin().await.unwrap();
    assert_eq!(
        allocate_document_number(&mut rollback, "sale", "SI")
            .await
            .unwrap(),
        "KW-SI-00000014"
    );
    rollback.rollback().await.unwrap();
    let mut retry = pool.begin().await.unwrap();
    assert_eq!(
        allocate_document_number(&mut retry, "sale", "SI")
            .await
            .unwrap(),
        "KW-SI-00000014"
    );
    assert_eq!(
        allocate_document_number(&mut retry, "sale_return", "SR")
            .await
            .unwrap(),
        "KW-SR-00000001"
    );
    assert_eq!(
        allocate_document_number(&mut retry, "customer_receipt", "CR")
            .await
            .unwrap(),
        "KW-CR-00000001"
    );
    assert_eq!(
        allocate_document_number(&mut retry, "customer_receipt", "CDA")
            .await
            .unwrap(),
        "KW-CR-00000002"
    );
    assert_eq!(
        allocate_document_number(&mut retry, "supplier_payment", "SAA")
            .await
            .unwrap(),
        "KW-SP-00000001"
    );
    assert_eq!(
        allocate_document_number(&mut retry, "inventory_adjustment", "ST")
            .await
            .unwrap(),
        "KW-IA-00000001"
    );
    assert_eq!(
        allocate_document_number(&mut retry, "inventory_adjustment", "ADJ")
            .await
            .unwrap(),
        "KW-IA-00000002"
    );
    retry.commit().await.unwrap();
    sqlx::query("CREATE SCHEMA s2_second")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("CREATE TABLE s2_second.document_number_series(LIKE public.document_number_series INCLUDING ALL)").execute(&pool).await.unwrap();
    sqlx::query("CREATE TABLE s2_second.documents(LIKE public.documents INCLUDING ALL)")
        .execute(&pool)
        .await
        .unwrap();
    let options: sqlx::postgres::PgConnectOptions = postgres.url.parse().unwrap();
    let second = sqlx::postgres::PgPoolOptions::new()
        .max_connections(1)
        .connect_with(options.options([("search_path", "s2_second")]))
        .await
        .unwrap();
    let mut tx = second.begin().await.unwrap();
    assert_eq!(
        allocate_document_number(&mut tx, "sale", "SI")
            .await
            .unwrap(),
        "KW-SI-00000001"
    );
    tx.commit().await.unwrap();
    second.close().await;
    pool.close().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator slot and combined S4 0072 + S2 0073 source"]
async fn transaction_date_migration_preserves_seals_and_new_issue_provenance() {
    use crate::domain::ledger::{hash_payload, lock_idempotency};
    use crate::domain::sale::post_sale_tx;
    use crate::domain::transaction_date::{DateInput, admit, dated_payload};

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    crate::bootstrap_owner(&pool, "owner", "snapshot-date-owner-pass")
        .await
        .unwrap();
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    for sql in [
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('s2-period','S2 date', '1900-01-01','2200-12-31','open')",
        "INSERT INTO parties(id,display_name,is_customer,customer_payment_terms_days) VALUES('s2-party','Date buyer',true,30)",
        "INSERT INTO services(id,name) VALUES('s2-service','Date service')",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }

    // Reconstruct only the old builder definition on this owned disposable DB,
    // then issue through real posting. No seal/financial guard is disabled.
    const PRE_DATE_MIGRATION: &str =
        include_str!("../../migrations/0069_accepted_quote_invoice_snapshots.sql");
    let start = PRE_DATE_MIGRATION
        .find("CREATE OR REPLACE FUNCTION")
        .unwrap();
    let pre_date_builder: &'static str = &PRE_DATE_MIGRATION[start..];
    sqlx::raw_sql(pre_date_builder)
        .execute(&pool)
        .await
        .unwrap();
    let before = post_sale(&pool, &actor, true, request("s2-date-before-migration"))
        .await
        .unwrap();
    assert!(before.render_document.transaction_date.is_none());
    let old_json: serde_json::Value = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&before.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::raw_sql(include_str!(
        "../../migrations/0073_document_transaction_dates.sql"
    ))
    .execute(&pool)
    .await
    .unwrap();
    let old_read = load_document_pool(&pool, &before.id).await.unwrap();
    assert_eq!(old_read.render_document, before.render_document);
    assert_eq!(
        old_read.render_document_sha256,
        before.render_document_sha256
    );
    let old_stored: serde_json::Value = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&before.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(old_stored, old_json);
    // The live row is now date-capable, but reading a seal never enriches it.
    let rebuilt: serde_json::Value =
        sqlx::query_scalar("SELECT build_document_render_snapshot($1)")
            .bind(&before.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(rebuilt.get("transaction_date").is_some());
    assert!(old_stored.get("transaction_date").is_none());

    let ordinary = post_sale(&pool, &actor, true, request("s2-date-server-today"))
        .await
        .unwrap();
    assert_eq!(
        ordinary.render_document.transaction_date_source.as_deref(),
        Some("server_today")
    );
    let (date, source): (chrono::NaiveDate, String) = sqlx::query_as(
        "SELECT transaction_date,transaction_date_source FROM documents WHERE id=$1",
    )
    .bind(&ordinary.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        ordinary.render_document.transaction_date.as_deref(),
        Some(date.to_string().as_str())
    );
    assert_eq!(source, "server_today");
    assert_eq!(
        chrono::DateTime::parse_from_rfc3339(
            ordinary.render_document.issued_at.as_deref().unwrap()
        )
        .unwrap(),
        chrono::DateTime::parse_from_rfc3339(ordinary.posted_at.as_deref().unwrap()).unwrap()
    );

    // Explicit today is admitted by both foundation and historical-enabled roots.
    // A June-vs-October case is provided by the pure fixture; historical HTTP
    // eligibility/costing is S4's independent gate, not bypassed by this test.
    let input = DateInput {
        transaction_date: Some(date),
        backdate_reason: None,
    };
    let explicit_request = request("s2-date-explicit");
    let hash = hash_payload(
        &dated_payload(serde_json::to_value(&explicit_request).unwrap(), &input).unwrap(),
    );
    let mut tx = pool.begin().await.unwrap();
    assert!(
        lock_idempotency(&mut tx, &actor, "s2-date-explicit", &hash)
            .await
            .unwrap()
            .is_none()
    );
    admit(&mut tx, &actor, &input, true).await.unwrap();
    let explicit = post_sale_tx(
        &mut tx,
        &actor,
        true,
        false,
        explicit_request,
        None,
        None,
        Some(hash),
        true,
        false,
        true,
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(
        explicit.render_document.transaction_date,
        ordinary.render_document.transaction_date
    );
    assert_eq!(
        explicit.render_document.transaction_date_source.as_deref(),
        Some("explicit")
    );
    assert_eq!(
        chrono::DateTime::parse_from_rfc3339(
            explicit.render_document.issued_at.as_deref().unwrap()
        )
        .unwrap(),
        chrono::DateTime::parse_from_rfc3339(explicit.posted_at.as_deref().unwrap()).unwrap()
    );
    assert_eq!(
        explicit.render_document.amounts,
        ordinary.render_document.amounts
    );
    let sealed = load_document_pool(&pool, &explicit.id).await.unwrap();
    assert_eq!(sealed.render_document, explicit.render_document);
    assert_eq!(
        sealed.render_document_sha256,
        explicit.render_document_sha256
    );
    assert!(
        serde_json::to_value(&sealed.render_document)
            .unwrap()
            .get("transaction_sequence")
            .is_none()
    );
    assert!(
        serde_json::to_value(&sealed.render_document)
            .unwrap()
            .get("backdate_reason")
            .is_none()
    );
    let (documents, journals, events): (i64, i64, i64) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM documents),(SELECT count(*) FROM journals),(SELECT count(*) FROM document_event_outbox)")
        .fetch_one(&pool).await.unwrap();
    assert_eq!((documents, journals, events), (3, 3, 3));
    let imbalance: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM (SELECT journal_id FROM journal_lines GROUP BY journal_id HAVING sum(debit_amount)<>sum(credit_amount)) unbalanced")
        .fetch_one(&pool).await.unwrap();
    assert_eq!(imbalance, 0);
}

#[test]
fn presentation_is_an_optional_canonical_extension() {
    let document: RenderDocument =
        serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
    assert!(document.presentation.is_none());
    assert!(
        serde_json::to_value(&document)
            .unwrap()
            .get("presentation")
            .is_none()
    );
    let mut presented = document.clone();
    presented.presentation = Some(RenderPresentation {
        customer_reference: Some("PO-1".into()),
        customer_notes: None,
    });
    let json = serde_json::to_value(&presented).unwrap();
    assert_eq!(json["presentation"]["customer_reference"], "PO-1");
    assert!(json["presentation"]["customer_notes"].is_null());
    assert_ne!(
        render_document_sha256(&presented).unwrap(),
        render_document_sha256(&document).unwrap()
    );
    let reparsed: RenderDocument = serde_json::from_value(json).unwrap();
    assert_eq!(reparsed, presented);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test document_snapshot -- --ignored --test-threads=1"]
async fn sale_presentation_is_frozen_into_the_issued_invoice() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    crate::bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .unwrap();
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    for sql in [
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('s2-period','S2 presentation','1900-01-01','2200-12-31','open')",
        "INSERT INTO parties(id,display_name,is_customer) VALUES('s2-party','Presentation buyer',true)",
        "INSERT INTO services(id,name) VALUES('s2-service','Presentation service')",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    let presented_request = |key: &str| {
        let mut sale = request(key);
        sale.customer_reference = Some("  PO-55 ".into());
        sale.customer_notes = Some("Deliver to gate 2.\nCall first.".into());
        sale
    };
    let sale = post_sale(&pool, &actor, true, presented_request("presented"))
        .await
        .unwrap();
    let expected = RenderPresentation {
        customer_reference: Some("PO-55".into()),
        customer_notes: Some("Deliver to gate 2.\nCall first.".into()),
    };
    assert_eq!(sale.render_document.presentation, Some(expected.clone()));
    let stored: serde_json::Value = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&sale.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(stored["presentation"]["customer_reference"], "PO-55");
    assert!(!stored.to_string().contains("Private staff memo"));
    let reloaded = load_document_pool(&pool, &sale.id).await.unwrap();
    assert_eq!(reloaded.render_document, sale.render_document);
    assert_eq!(reloaded.render_document_sha256, sale.render_document_sha256);
    let facts = crate::document_delivery::snapshot_adapter::from_render_document(
        "legacy-public",
        &reloaded.render_document,
    )
    .unwrap();
    assert!(
        facts
            .references
            .iter()
            .any(|fact| fact.label == "Customer reference" && fact.value == "PO-55")
    );
    assert!(
        facts
            .references
            .iter()
            .any(|fact| fact.label == "Notes" && fact.value == "Deliver to gate 2.\nCall first.")
    );
    let replay = post_sale(&pool, &actor, true, presented_request("presented"))
        .await
        .unwrap();
    assert_eq!(replay.id, sale.id);
    let mut changed = presented_request("presented");
    changed.customer_reference = Some("PO-56".into());
    assert_eq!(
        post_sale(&pool, &actor, true, changed)
            .await
            .unwrap_err()
            .code,
        "idempotency_mismatch"
    );

    // Without the new fields the issued JSON has no presentation key and no row.
    let plain = post_sale(&pool, &actor, true, request("plain"))
        .await
        .unwrap();
    assert!(plain.render_document.presentation.is_none());
    let plain_stored: serde_json::Value = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&plain.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(plain_stored.get("presentation").is_none());
    let rows: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM document_issue_presentations WHERE document_id=$1",
    )
    .bind(&plain.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(rows, 0);

    // Invalid presentation and order fulfillment write nothing.
    let documents_before: i64 = sqlx::query_scalar("SELECT count(*) FROM documents")
        .fetch_one(&pool)
        .await
        .unwrap();
    let mut too_long = request("too-long");
    too_long.customer_reference = Some("R".repeat(201));
    assert_eq!(
        post_sale(&pool, &actor, true, too_long)
            .await
            .unwrap_err()
            .code,
        "validation_failed"
    );
    let mut tx = pool.begin().await.unwrap();
    crate::domain::transaction_date::admit_today(&mut tx, &actor)
        .await
        .unwrap();
    let mut fulfillment = request("fulfillment");
    fulfillment.customer_notes = Some("Not for orders".into());
    let error = crate::domain::sale::post_sale_tx_with_reservation_owner(
        &mut tx,
        &actor,
        true,
        false,
        fulfillment,
        None,
        None,
        None,
        false,
        false,
        false,
        Some("any-order"),
    )
    .await
    .unwrap_err();
    assert_eq!(error.code, "validation_failed");
    tx.rollback().await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM documents")
            .fetch_one(&pool)
            .await
            .unwrap(),
        documents_before
    );

    // Ordinary SQL guard: sealed presentation is immutable; no late capture.
    for (sql, id) in [
        (
            "UPDATE document_issue_presentations SET customer_reference='PO-X' WHERE document_id=$1",
            &sale.id,
        ),
        (
            "DELETE FROM document_issue_presentations WHERE document_id=$1",
            &sale.id,
        ),
        (
            "INSERT INTO document_issue_presentations(document_id,customer_reference) VALUES($1,'late')",
            &plain.id,
        ),
        (
            "INSERT INTO document_issue_presentations(document_id,customer_reference) VALUES($1,'missing')",
            &"no-such-document".to_string(),
        ),
    ] {
        assert!(
            sqlx::query(sql).bind(id).execute(&pool).await.is_err(),
            "{sql}"
        );
    }
    assert!(
        sqlx::raw_sql("TRUNCATE document_issue_presentations")
            .execute(&pool)
            .await
            .is_err()
    );

    // HTTP: the strict request accepts the new optional fields.
    let login = crate::test_support::send(
        router.clone(),
        crate::test_support::json_request(
            axum::http::Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"owner","password":"correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    let cookies = crate::test_support::cookies_from(&login);
    let response = crate::test_support::send(
        router,
        crate::test_support::json_request(
            axum::http::Method::POST,
            "/api/sales",
            serde_json::json!({
                "idempotency_key":"http-presented","period_id":"s2-period","party_id":"s2-party",
                "lines":[{"kind":"service","service_id":"s2-service","quantity":"1","unit_price":"0.01"}],
                "settlements":[{"method":"on_account","amount":"0.01"}],
                "customer_reference":"PO-HTTP","customer_notes":"Thank you"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), axum::http::StatusCode::CREATED);
    let body = crate::test_support::json_body(response).await;
    assert_eq!(
        body["render_document"]["presentation"],
        serde_json::json!({"customer_reference":"PO-HTTP","customer_notes":"Thank you"})
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test document_snapshot -- --ignored --test-threads=1"]
async fn sale_service_facts_are_frozen_with_daily_order_numbers() {
    use crate::domain::sale_service::SaleServiceInput;
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .unwrap();
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    for sql in [
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('s2-period','S2 service','1900-01-01','2200-12-31','open')",
        "INSERT INTO parties(id,display_name,is_customer) VALUES('s2-party','Café guest',true)",
        "INSERT INTO services(id,name) VALUES('s2-service','Café service')",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    let served = |key: &str, order_type: &str, table: Option<&str>, guests: Option<i32>| {
        let mut sale = request(key);
        sale.service = Some(SaleServiceInput {
            order_type: order_type.into(),
            table_label: table.map(str::to_string),
            guests,
            channel_id: None,
        });
        sale
    };
    let documents = |pool: sqlx::PgPool| async move {
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM documents")
            .fetch_one(&pool)
            .await
            .unwrap()
    };

    // Table service off: the facts are refused and nothing posts.
    let before = documents(pool.clone()).await;
    assert_eq!(
        post_sale(&pool, &actor, true, served("off", "takeaway", None, None))
            .await
            .unwrap_err()
            .code,
        "validation_failed"
    );
    assert_eq!(documents(pool.clone()).await, before);
    sqlx::query("UPDATE shop_settings SET capability_table_service=true WHERE id=1")
        .execute(&pool)
        .await
        .unwrap();

    // Order numbers count 1, 2... per business date; a replay keeps its number.
    let first = post_sale(
        &pool,
        &actor,
        true,
        served("first", "dine_in", Some(" 4 "), Some(2)),
    )
    .await
    .unwrap();
    assert_eq!(
        first.render_document.service,
        Some(RenderService {
            order_number: 1,
            order_type: "dine_in".into(),
            table_label: Some("4".into()),
            guests: Some(2),
        })
    );
    let second = post_sale(
        &pool,
        &actor,
        true,
        served("second", "takeaway", None, None),
    )
    .await
    .unwrap();
    let second_service = second.render_document.service.clone().unwrap();
    assert_eq!(second_service.order_number, 2);
    assert_eq!(second_service.table_label, None);
    let replay = post_sale(
        &pool,
        &actor,
        true,
        served("second", "takeaway", None, None),
    )
    .await
    .unwrap();
    assert_eq!(replay.id, second.id);
    assert_eq!(replay.render_document.service, Some(second_service));
    let stored: serde_json::Value = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&first.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(stored["service"]["order_number"], 1);
    assert_eq!(stored["service"]["table_label"], "4");
    let reloaded = load_document_pool(&pool, &first.id).await.unwrap();
    assert_eq!(reloaded.render_document, first.render_document);
    assert_eq!(
        reloaded.render_document_sha256,
        first.render_document_sha256
    );
    let (business_date, last): (chrono::NaiveDate, i32) =
        sqlx::query_as("SELECT business_date,last_number FROM service_order_counters")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(Some(business_date), first.transaction_date);
    assert_eq!(last, 2);

    // A sale without facts has no service key, no row and takes no number.
    let plain = post_sale(&pool, &actor, true, request("plain"))
        .await
        .unwrap();
    assert!(plain.render_document.service.is_none());
    let plain_stored: serde_json::Value = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&plain.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(plain_stored.get("service").is_none());
    assert_eq!(
        plain.render_document_sha256,
        render_document_sha256(&plain.render_document).unwrap()
    );

    // Invalid facts and order fulfillment write nothing and take no number.
    let before = documents(pool.clone()).await;
    for bad in [
        served("bad-type", "pickup", None, None),
        served("bad-table", "takeaway", Some("4"), None),
        served("bad-guests", "dine_in", None, Some(100)),
    ] {
        assert_eq!(
            post_sale(&pool, &actor, true, bad).await.unwrap_err().code,
            "validation_failed"
        );
    }
    let mut tx = pool.begin().await.unwrap();
    crate::domain::transaction_date::admit_today(&mut tx, &actor)
        .await
        .unwrap();
    let error = crate::domain::sale::post_sale_tx_with_reservation_owner(
        &mut tx,
        &actor,
        true,
        false,
        served("fulfillment", "takeaway", None, None),
        None,
        None,
        None,
        false,
        false,
        false,
        Some("any-order"),
    )
    .await
    .unwrap_err();
    assert_eq!(error.code, "validation_failed");
    tx.rollback().await.unwrap();
    assert_eq!(documents(pool.clone()).await, before);
    let last: i32 = sqlx::query_scalar("SELECT last_number FROM service_order_counters")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(last, 2);

    // Ordinary SQL guard: sealed facts are immutable; no late capture.
    for (sql, id) in [
        (
            "UPDATE document_issue_service_facts SET table_label='9' WHERE document_id=$1",
            &first.id,
        ),
        (
            "DELETE FROM document_issue_service_facts WHERE document_id=$1",
            &first.id,
        ),
        (
            "INSERT INTO document_issue_service_facts(document_id,business_date,order_number,order_type) VALUES($1,'2026-01-01',90,'takeaway')",
            &plain.id,
        ),
    ] {
        assert!(
            sqlx::query(sql).bind(id).execute(&pool).await.is_err(),
            "{sql}"
        );
    }
    assert!(
        sqlx::raw_sql("TRUNCATE document_issue_service_facts")
            .execute(&pool)
            .await
            .is_err()
    );
}

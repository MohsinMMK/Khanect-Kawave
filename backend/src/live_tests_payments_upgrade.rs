use std::time::Duration;

use rust_decimal::Decimal;
use sqlx::{PgPool, Row};

use crate::auth::extract::Role;
use crate::bootstrap_owner;
use crate::domain::commerce::{AllocationInput, SettlementInput};
use crate::domain::payments::credits::{
    CreditDisposition, CreditDraftRequest, CreditLineInput, CreditTransitionRequest,
    cancel_credit_draft, create_credit_draft, get_credit_note, issue_credit_note,
};
use crate::domain::payments::{MoneyRequest, post_customer_receipt};
use crate::domain::payments::{
    post_advance_refund, post_customer_deposit, post_deposit_refund, post_supplier_advance,
};
use crate::domain::returns::{SaleReturnRequest, SaleReturnService, post_sale_return};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::test_support::{LIVE_DB, OwnedTestPostgres};

struct Fixture {
    pool: PgPool,
    actor: String,
    party: String,
    service: String,
    periods: [String; 2],
}

impl Fixture {
    async fn new(pool: PgPool) -> Self {
        bootstrap_owner(&pool, "owner", "disposable-test-password")
            .await
            .unwrap();
        let actor = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let party = crate::ids::new_id();
        sqlx::query("INSERT INTO parties(id,display_name,is_customer,is_supplier) VALUES($1,'Dual role fixture',TRUE,TRUE)").bind(&party).execute(&pool).await.unwrap();
        let service = crate::ids::new_id();
        sqlx::query(
            "INSERT INTO services(id,name,created_by_user_id) VALUES($1,'Fixture service',$2)",
        )
        .bind(&service)
        .bind(&actor)
        .execute(&pool)
        .await
        .unwrap();
        let periods = [crate::ids::new_id(), crate::ids::new_id()];
        // These direct SQL fixtures exercise distinct period-row lock identities,
        // not period creation. Both must admit omitted-date posting on the real
        // server day; nonoverlap/chronology policies have their own API tests.
        for (i, id) in periods.iter().enumerate() {
            sqlx::query("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status,created_by_user_id) VALUES($1,$2,$3::date,$4::date,'open',$5)")
                .bind(id).bind(format!("Fixture {i}")).bind("1900-01-01").bind("2200-12-31").bind(&actor).execute(&pool).await.unwrap();
        }
        Self {
            pool,
            actor,
            party,
            service,
            periods,
        }
    }

    fn sale_request(&self, key: &str) -> SaleRequest {
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: key.into(),
            period_id: self.periods[0].clone(),
            party_id: Some(self.party.clone()),
            memo: None,
            discount_amount: None,
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "service".into(),
                device_id: None,
                variant_id: None,
                service_id: Some(self.service.clone()),
                quantity: Some("10".into()),
                unit_price: "10.00".into(),
                pack_version_id: None,
                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements: vec![tender("on_account", "100.00")],
            due_on: None,
            payment_terms_days: None,
        }
    }

    async fn sale(&self, key: &str) -> String {
        post_sale(&self.pool, &self.actor, true, self.sale_request(key))
            .await
            .unwrap()
            .id
    }

    async fn ambiguous_sale(&self, key: &str) -> String {
        let request = self.sale_request(key);
        let hash = crate::domain::ledger::hash_payload(&serde_json::to_value(&request).unwrap());
        let mut fixture = self.pool.begin().await.unwrap();
        assert!(
            crate::domain::ledger::lock_idempotency(&mut fixture, &self.actor, key, &hash)
                .await
                .unwrap()
                .is_none()
        );
        crate::domain::transaction_date::admit_today(&mut fixture, &self.actor)
            .await
            .unwrap();
        let sale = crate::domain::sale::post_sale_tx(
            &mut fixture,
            &self.actor,
            true,
            false,
            request,
            None,
            None,
            Some(hash),
            true,
            false,
            true,
        )
        .await
        .unwrap();
        // Construct ambiguous legacy attribution before the initial seal, under
        // the original command's date context. Never append to an issued parent.
        sqlx::query("INSERT INTO subledger_entries(id,party_id,entry_kind,document_id,amount,open_amount) VALUES($1,$2,'receivable',$3,10,10)")
            .bind(crate::ids::new_id()).bind(&self.party).bind(&sale.id)
            .execute(&mut *fixture).await.unwrap();
        fixture.commit().await.unwrap();
        sale.id
    }

    fn receipt(&self, key: &str, period: usize, targets: &[(&str, &str)]) -> MoneyRequest {
        let total = targets
            .iter()
            .map(|(_, amount)| crate::money::parse_money(amount).unwrap())
            .sum::<Decimal>();
        MoneyRequest {
            commission_amount: None,
            idempotency_key: key.into(),
            period_id: self.periods[period].clone(),
            party_id: self.party.clone(),
            memo: None,
            settlements: vec![tender("bank_transfer", &crate::money::money_string(total))],
            allocations: Some(
                targets
                    .iter()
                    .map(|(document_id, amount)| AllocationInput {
                        document_id: (*document_id).into(),
                        amount: (*amount).into(),
                    })
                    .collect(),
            ),
        }
    }

    fn service_return(&self, id: &str, key: &str) -> SaleReturnRequest {
        SaleReturnRequest {
            idempotency_key: key.into(),
            period_id: self.periods[1].clone(),
            original_sale_id: id.into(),
            memo: None,
            devices: None,
            accessories: None,
            services: Some(vec![SaleReturnService {
                service_id: self.service.clone(),
                quantity: Some("6".into()),
            }]),
            settlements: vec![tender("on_account", "60.00")],
        }
    }

    async fn assert_balanced(&self) {
        let bad:i64=sqlx::query_scalar("SELECT COUNT(*) FROM (SELECT journal_id FROM journal_lines GROUP BY journal_id HAVING SUM(debit_amount)<>SUM(credit_amount)) j").fetch_one(&self.pool).await.unwrap();
        assert_eq!(bad, 0);
    }
}

fn tender(method: &str, amount: &str) -> SettlementInput {
    SettlementInput {
        method: method.into(),
        amount: amount.into(),
        terminal_reference: None,
        cash_session_id: None,
    }
}

fn credit_request(
    f: &Fixture,
    sale: &str,
    key: &str,
    amount: &str,
    disposition: CreditDisposition,
) -> CreditDraftRequest {
    CreditDraftRequest {
        idempotency_key: key.into(),
        period_id: f.periods[1].clone(),
        original_sale_id: sale.into(),
        disposition,
        reason: "Retained service allowance".into(),
        lines: vec![CreditLineInput {
            original_line_no: 1,
            amount: amount.into(),
        }],
    }
}
fn transition(key: &str) -> CreditTransitionRequest {
    CreditTransitionRequest {
        idempotency_key: key.into(),
        expected_version: 1,
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn accepted_terms_override_current_policy_preserve_unknown_and_credit_provenance() {
    use super::{
        AcceptedQuoteTerms, insert_entry, insert_entry_with_accepted_terms, lock_subledger_party,
    };
    use crate::domain::ledger::{
        LedgerPost, account_by_purpose, credit, debit, insert_document_line_snapshot, post_ledger,
    };
    async fn invoice(f: &Fixture, key: &str, accepted: Option<AcceptedQuoteTerms>) -> String {
        let mut tx = f.pool.begin().await.unwrap();
        crate::domain::transaction_date::admit_today(&mut tx, &f.actor)
            .await
            .unwrap();
        lock_subledger_party(&mut tx, &f.party).await.unwrap();
        let ar = account_by_purpose(&mut tx, "ar").await.unwrap();
        let revenue = account_by_purpose(&mut tx, "revenue_service")
            .await
            .unwrap();
        let posted = post_ledger(
            &mut tx,
            &f.actor,
            LedgerPost {
                document_id: crate::ids::new_id(),
                doc_type: "sale",
                number_prefix: "SI",
                period_id: f.periods[0].clone(),
                party_id: Some(f.party.clone()),
                originating_document_id: None,
                linked_document_id: None,
                offset_amount: None,
                memo: key.into(),
                lines: vec![
                    debit(ar, Decimal::from(10), Some(f.party.clone()), "on_account"),
                    credit(revenue, Decimal::from(10), None, "fixture service"),
                ],
                source: "accepted-terms-fixture",
                reversal_of_journal_id: None,
            },
        )
        .await
        .unwrap();
        insert_document_line_snapshot(
            &mut tx,
            &posted.document_id,
            1,
            "service",
            None,
            None,
            Some(&f.service),
            Decimal::ONE,
            Decimal::from(10),
            None,
            Decimal::from(10),
            "",
            None,
        )
        .await
        .unwrap();
        sqlx::query("UPDATE document_lines SET pricing_snapshot=$2 WHERE document_id=$1")
            .bind(&posted.document_id).bind(serde_json::json!({"source_type":"fixed","source_label":"Fixture service","price_group_id":null,"configured_price":null,"final_unit_price":"10.00","overridden":false,"net_entitlement":"10.00"})).execute(&mut *tx).await.unwrap();
        if let Some(accepted) = accepted {
            insert_entry_with_accepted_terms(
                &mut tx,
                &f.party,
                "receivable",
                &posted.document_id,
                &posted.journal_id,
                Decimal::from(10),
                accepted,
            )
            .await
            .unwrap();
        } else {
            insert_entry(
                &mut tx,
                &f.party,
                "receivable",
                &posted.document_id,
                &posted.journal_id,
                Decimal::from(10),
            )
            .await
            .unwrap();
        }
        tx.commit().await.unwrap();
        posted.document_id
    }
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    sqlx::query("UPDATE parties SET customer_payment_terms_days=60 WHERE id=$1")
        .bind(&f.party)
        .execute(&f.pool)
        .await
        .unwrap();
    let agreed = invoice(
        &f,
        "accepted-seven",
        Some(AcceptedQuoteTerms::new(Some(7)).unwrap()),
    )
    .await;
    let unknown = invoice(
        &f,
        "accepted-unknown",
        Some(AcceptedQuoteTerms::new(None).unwrap()),
    )
    .await;
    let legacy = invoice(&f, "direct-current", None).await;
    for (id, days, source) in [
        (&agreed, Some(7), "accepted_quote_revision"),
        (&unknown, None, "accepted_quote_revision"),
        (&legacy, Some(60), "captured_at_posting"),
    ] {
        let row=sqlx::query("SELECT s.payment_terms_days_snapshot,s.payment_terms_snapshot_source,s.due_on,d.transaction_date AS economic_day FROM subledger_entries s JOIN documents d ON d.id=s.document_id WHERE d.id=$1")
            .bind(id).fetch_one(&f.pool).await.unwrap();
        assert_eq!(
            row.try_get::<Option<i32>, _>("payment_terms_days_snapshot")
                .unwrap(),
            days
        );
        assert_eq!(
            row.try_get::<String, _>("payment_terms_snapshot_source")
                .unwrap(),
            source
        );
        let economic_day: Option<chrono::NaiveDate> = row.try_get("economic_day").unwrap();
        let economic_day =
            economic_day.expect("fixture postings must carry an economic transaction date");
        assert_eq!(
            row.try_get::<Option<chrono::NaiveDate>, _>("due_on")
                .unwrap(),
            days.map(|days| economic_day + chrono::Days::new(days as u64))
        );
        let render: serde_json::Value = sqlx::query_scalar(
            "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
        )
        .bind(id)
        .fetch_one(&f.pool)
        .await
        .unwrap();
        assert_eq!(
            render["terms"]["payment_terms_days"],
            serde_json::json!(days)
        );
        assert_eq!(render["terms"]["provenance"], source);
    }
    sqlx::query("UPDATE parties SET customer_payment_terms_days=90 WHERE id=$1")
        .bind(&f.party)
        .execute(&f.pool)
        .await
        .unwrap();
    let note = create_credit_draft(
        &f.pool,
        &f.actor,
        Role::Owner,
        credit_request(
            &f,
            &agreed,
            "accepted-terms-credit-draft",
            "5.00",
            CreditDisposition::ReduceReceivable,
        ),
    )
    .await
    .unwrap();
    let issued = issue_credit_note(
        &f.pool,
        &f.actor,
        Role::Owner,
        &note.id,
        transition("accepted-terms-credit-issue"),
    )
    .await
    .unwrap();
    let preserved:bool=sqlx::query_scalar("SELECT credit.payment_terms_days_snapshot=7 AND credit.payment_terms_snapshot_source='accepted_quote_revision' AND credit.due_on=original.due_on FROM subledger_entries credit JOIN subledger_entries original ON original.document_id=$1 WHERE credit.document_id=$2")
        .bind(&agreed).bind(issued.issued_document_id).fetch_one(&f.pool).await.unwrap();
    assert!(preserved);
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn money_waits_for_party_before_locking_posting_period() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let sale = f.sale("party-lock-original").await;
    let mut party_guard = f.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM parties WHERE id=$1 FOR UPDATE")
        .bind(&f.party)
        .fetch_one(&mut *party_guard)
        .await
        .unwrap();
    let receipt = f.receipt("party-lock-receipt", 0, &[(&sale, "10.00")]);
    let pool = f.pool.clone();
    let actor = f.actor.clone();
    let task = tokio::spawn(async move { post_customer_receipt(&pool, &actor, receipt).await });
    tokio::time::timeout(Duration::from_secs(5),async {
        loop {
            let waiting:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND state='active' AND wait_event_type='Lock')")
                .fetch_one(&f.pool).await.unwrap();
            if waiting {break;}
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.expect("receipt must reach its blocked party guard");
    // This NOWAIT probe fails if receipt has acquired the posting period and
    // only then blocked on its implicit document/party FK. No timing guess.
    let mut period_probe = f.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM accounting_periods WHERE id=$1 FOR UPDATE NOWAIT")
        .bind(&f.periods[0])
        .fetch_one(&mut *period_probe)
        .await
        .expect("receipt must not hold the period while waiting for the party");
    period_probe.rollback().await.unwrap();
    party_guard.commit().await.unwrap();
    tokio::time::timeout(Duration::from_secs(5), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn allowance_and_returns_preserve_original_rounding_and_stock() {
    use crate::domain::commerce::AccessoryIntake;
    use crate::domain::opening::{OpeningRequest, post_opening};
    use crate::domain::posting::JournalLineInput;
    use crate::domain::returns::SaleReturnAccessory;
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    sqlx::raw_sql("INSERT INTO products(id,name) VALUES('allowance-product','Allowance item');
        INSERT INTO variants(id,product_id,sku,name,tracking_mode,condition_default)
        VALUES('allowance-variant','allowance-product','ALLOW-1','Allowance variant','quantity','new')")
        .execute(&f.pool).await.unwrap();
    let capital: String =
        sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose='capital'")
            .fetch_one(&f.pool)
            .await
            .unwrap();
    post_opening(
        &f.pool,
        &f.actor,
        OpeningRequest {
            idempotency_key: "allowance-opening".into(),
            period_id: f.periods[0].clone(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "allowance-variant".into(),
                quantity: "3".into(),
                unit_cost: "0.01".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            lines: vec![JournalLineInput {
                account_id: capital,
                debit: "0.00".into(),
                credit: "0.03".into(),
                party_id: None,
                memo: None,
            }],
        },
    )
    .await
    .unwrap();
    let sale = post_sale(
        &f.pool,
        &f.actor,
        true,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "allowance-rounded-sale".into(),
            period_id: f.periods[0].clone(),
            party_id: Some(f.party.clone()),
            memo: None,
            discount_amount: Some("0.01".into()),
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some("allowance-variant".into()),
                service_id: None,
                quantity: Some("3".into()),
                unit_price: "0.34".into(),
                pack_version_id: None,
                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements: vec![tender("on_account", "1.01")],
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .unwrap()
    .id;
    let stock_before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM stock_cost_events")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    let note = create_credit_draft(
        &f.pool,
        &f.actor,
        Role::Owner,
        credit_request(
            &f,
            &sale,
            "allowance-rounded-draft",
            "0.34",
            CreditDisposition::ReduceReceivable,
        ),
    )
    .await
    .unwrap();
    let issued = issue_credit_note(
        &f.pool,
        &f.actor,
        Role::Owner,
        &note.id,
        transition("allowance-rounded-issue"),
    )
    .await
    .unwrap();
    let render: serde_json::Value = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&issued.issued_document_id)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert_eq!(render["document_type"], "sale_credit_note");
    assert_eq!(render["amounts"]["total"], "0.34");
    assert_eq!(render["amounts"]["tax"], "0.00");
    assert_eq!(render["tax_applied"], false);
    assert_eq!(render["original_on_account"], "-0.34");
    assert_eq!(render["references"]["originating_document_id"], sale);
    assert_eq!(render["lines"][0]["gross_amount"], "0.34");
    assert_eq!(render["lines"][0]["net_amount"], "0.34");
    assert_eq!(render["lines"][0]["unit_price"], "0.00");
    assert_eq!(
        crate::money::parse_quantity(render["lines"][0]["quantity"].as_str().unwrap()).unwrap(),
        Decimal::ZERO
    );
    assert!(render["lines"][0].get("unit_cost").is_none());
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM stock_cost_events")
            .fetch_one(&f.pool)
            .await
            .unwrap(),
        stock_before
    );
    // The original 1.01 net minus 0.34 allowance leaves 0.67. The first
    // quantity receives 0.22 and the final two receive the exact 0.45 remainder.
    for (key, qty, amount) in [
        ("allowance-return-one", "1", "0.22"),
        ("allowance-return-final", "2", "0.45"),
    ] {
        post_sale_return(
            &f.pool,
            &f.actor,
            SaleReturnRequest {
                idempotency_key: key.into(),
                period_id: f.periods[1].clone(),
                original_sale_id: sale.clone(),
                memo: None,
                devices: None,
                services: None,
                accessories: Some(vec![SaleReturnAccessory {
                    variant_id: "allowance-variant".into(),
                    quantity: qty.into(),
                    options_key: None,
                }]),
                settlements: vec![tender("on_account", amount)],
            },
        )
        .await
        .unwrap();
    }
    let stock=sqlx::query("SELECT SUM(quantity) AS qty,SUM(value_amount) AS value FROM stock_cost_events WHERE variant_id='allowance-variant'")
        .fetch_one(&f.pool).await.unwrap();
    assert_eq!(
        stock.try_get::<Decimal, _>("qty").unwrap(),
        Decimal::from(3)
    );
    assert_eq!(
        stock.try_get::<Decimal, _>("value").unwrap(),
        Decimal::new(3, 2)
    );
    let mut tx = f.pool.begin().await.unwrap();
    let balance = crate::domain::subledger::document_balances(&mut tx, &sale)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(balance[0].original_amount, "1.01");
    assert_eq!(balance[0].open_amount, "0.00");
    assert_eq!(balance[0].allocated_amount, "1.01");
    assert_eq!(balance[0].allocations.len(), 3);
    assert!(
        create_credit_draft(
            &f.pool,
            &f.actor,
            Role::Owner,
            credit_request(
                &f,
                &sale,
                "allowance-rounded-exhausted",
                "0.01",
                CreditDisposition::CustomerCredit
            )
        )
        .await
        .is_err()
    );
    assert!(
        reverse_document(
            &f.pool,
            &f.actor,
            &issued.issued_document_id.unwrap(),
            ReverseRequest {
                idempotency_key: "allowance-unsupported-reverse".into(),
                period_id: f.periods[1].clone(),
                memo: None,
            }
        )
        .await
        .is_err()
    );
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn credit_draft_issue_replay_cancel_and_return_share_exact_entitlement() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let sale = f.sale("credit-original").await;
    sqlx::query("UPDATE parties SET customer_payment_terms_days=30 WHERE id=$1")
        .bind(&f.party)
        .execute(&f.pool)
        .await
        .unwrap();
    let before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    let request = credit_request(
        &f,
        &sale,
        "credit-draft",
        "25.00",
        CreditDisposition::ReduceReceivable,
    );
    let note = create_credit_draft(&f.pool, &f.actor, Role::Owner, request.clone())
        .await
        .unwrap();
    let replay = create_credit_draft(&f.pool, &f.actor, Role::Owner, request.clone())
        .await
        .unwrap();
    assert_eq!(note.id, replay.id);
    let mut changed = request.clone();
    changed.reason = "Changed reason".into();
    assert_eq!(
        create_credit_draft(&f.pool, &f.actor, Role::Owner, changed)
            .await
            .unwrap_err()
            .code,
        "idempotency_mismatch"
    );
    assert_eq!(
        create_credit_draft(&f.pool, &f.actor, Role::Cashier, request)
            .await
            .unwrap_err()
            .code,
        "forbidden"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM documents")
            .fetch_one(&f.pool)
            .await
            .unwrap(),
        before
    );
    let issued = issue_credit_note(
        &f.pool,
        &f.actor,
        Role::Accountant,
        &note.id,
        transition("credit-issue"),
    )
    .await
    .unwrap();
    assert_eq!(issued.status, "issued");
    assert_eq!(issued.version, 2);
    assert_eq!(issued.stock_effect, "none");
    assert_eq!(issued.refund_status, "not_recorded_by_credit_issue");
    let preserved_terms: bool = sqlx::query_scalar(
        "SELECT (credit.payment_terms_days_snapshot IS NOT DISTINCT FROM original.payment_terms_days_snapshot)
            AND (credit.due_on IS NOT DISTINCT FROM original.due_on)
            AND (credit.payment_terms_snapshot_source IS NOT DISTINCT FROM original.payment_terms_snapshot_source)
         FROM subledger_entries credit JOIN subledger_entries original ON original.document_id=$1
         WHERE credit.document_id=$2 AND credit.entry_kind='receivable' AND original.entry_kind='receivable'",
    )
    .bind(&sale)
    .bind(&issued.issued_document_id)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert!(preserved_terms);
    let replay = issue_credit_note(
        &f.pool,
        &f.actor,
        Role::Accountant,
        &note.id,
        transition("credit-issue"),
    )
    .await
    .unwrap();
    assert_eq!(issued.issued_document_id, replay.issued_document_id);
    assert_eq!(
        issue_credit_note(
            &f.pool,
            &f.actor,
            Role::Owner,
            &note.id,
            transition("credit-new-issue")
        )
        .await
        .unwrap_err()
        .code,
        "version_conflict"
    );
    let draft = create_credit_draft(
        &f.pool,
        &f.actor,
        Role::Owner,
        credit_request(
            &f,
            &sale,
            "cancel-draft",
            "5.00",
            CreditDisposition::ReduceReceivable,
        ),
    )
    .await
    .unwrap();
    let cancelled = cancel_credit_draft(
        &f.pool,
        &f.actor,
        Role::Owner,
        &draft.id,
        transition("cancel-command"),
    )
    .await
    .unwrap();
    assert_eq!(cancelled.status, "cancelled");
    assert_eq!(
        get_credit_note(&f.pool, Role::Owner, &draft.id)
            .await
            .unwrap()
            .version,
        2
    );
    let preview = crate::domain::returns::preview_sale_return(
        &f.pool,
        crate::domain::returns::SaleReturnPreviewRequest {
            original_sale_id: sale.clone(),
            devices: vec![],
            accessories: vec![],
            services: vec![SaleReturnService {
                service_id: f.service.clone(),
                quantity: Some("10".into()),
            }],
        },
    )
    .await
    .unwrap();
    assert_eq!(preview.net, "75.00");
    let mut ret = f.service_return(&sale, "credited-full-return");
    ret.services.as_mut().unwrap()[0].quantity = Some("10".into());
    ret.settlements = vec![tender("on_account", "75.00")];
    post_sale_return(&f.pool, &f.actor, ret).await.unwrap();
    assert_eq!(
        create_credit_draft(
            &f.pool,
            &f.actor,
            Role::Owner,
            credit_request(
                &f,
                &sale,
                "exhausted-credit",
                "0.01",
                CreditDisposition::ReduceReceivable
            )
        )
        .await
        .unwrap_err()
        .code,
        "conflict"
    );
    let stock: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM stock_cost_events")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert_eq!(stock, 0);
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn concurrent_credit_issues_and_payment_race_use_the_same_original_lock() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let sale = f.sale("concurrent-credit-original").await;
    let a = create_credit_draft(
        &f.pool,
        &f.actor,
        Role::Owner,
        credit_request(
            &f,
            &sale,
            "credit-a",
            "70.00",
            CreditDisposition::ReduceReceivable,
        ),
    )
    .await
    .unwrap();
    let b = create_credit_draft(
        &f.pool,
        &f.actor,
        Role::Owner,
        credit_request(
            &f,
            &sale,
            "credit-b",
            "70.00",
            CreditDisposition::ReduceReceivable,
        ),
    )
    .await
    .unwrap();
    let (a, b) = tokio::join!(
        issue_credit_note(&f.pool, &f.actor, Role::Owner, &a.id, transition("issue-a")),
        issue_credit_note(&f.pool, &f.actor, Role::Owner, &b.id, transition("issue-b"))
    );
    assert_ne!(a.is_ok(), b.is_ok());
    assert_eq!(a.err().or(b.err()).unwrap().code, "conflict");
    let sale = f.sale("credit-payment-original").await;
    let note = create_credit_draft(
        &f.pool,
        &f.actor,
        Role::Owner,
        credit_request(
            &f,
            &sale,
            "credit-payment-draft",
            "60.00",
            CreditDisposition::ReduceReceivable,
        ),
    )
    .await
    .unwrap();
    let (a, b) = tokio::join!(
        issue_credit_note(
            &f.pool,
            &f.actor,
            Role::Owner,
            &note.id,
            transition("credit-payment-issue")
        ),
        post_customer_receipt(
            &f.pool,
            &f.actor,
            f.receipt("credit-payment-receipt", 0, &[(&sale, "70.00")])
        )
    );
    assert_ne!(a.is_ok(), b.is_ok());
    assert_eq!(a.err().or(b.err()).unwrap().code, "conflict");
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn paid_credit_creates_liability_and_separate_refund_evidence() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let sale = f.sale("paid-credit-original").await;
    post_customer_receipt(
        &f.pool,
        &f.actor,
        f.receipt("paid-credit-receipt", 0, &[(&sale, "100.00")]),
    )
    .await
    .unwrap();
    let before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM recorded_settlements")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    let note = create_credit_draft(
        &f.pool,
        &f.actor,
        Role::Owner,
        credit_request(
            &f,
            &sale,
            "paid-credit-draft",
            "25.00",
            CreditDisposition::CustomerCredit,
        ),
    )
    .await
    .unwrap();
    let issued = issue_credit_note(
        &f.pool,
        &f.actor,
        Role::Owner,
        &note.id,
        transition("paid-credit-issue"),
    )
    .await
    .unwrap();
    let credit_doc = issued.issued_document_id.unwrap();
    let issued_render: serde_json::Value = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&credit_doc)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert_eq!(issued_render["amounts"]["total"], "25.00");
    assert_eq!(issued_render["original_on_account"], "0.00");
    let unsupported = reverse_document(
        &f.pool,
        &f.actor,
        &credit_doc,
        ReverseRequest {
            idempotency_key: "credit-liability-unsupported-reverse".into(),
            period_id: f.periods[1].clone(),
            memo: None,
        },
    )
    .await
    .unwrap_err();
    assert!(unsupported.message.contains("cannot be cancelled"));
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM recorded_settlements")
            .fetch_one(&f.pool)
            .await
            .unwrap(),
        before
    );
    let liability:Decimal=sqlx::query_scalar("SELECT open_amount FROM subledger_entries WHERE document_id=$1 AND entry_kind='customer_deposit'").bind(&credit_doc).fetch_one(&f.pool).await.unwrap();
    assert_eq!(liability, Decimal::from(25));
    post_deposit_refund(
        &f.pool,
        &f.actor,
        MoneyRequest {
            commission_amount: None,
            idempotency_key: "credit-separate-refund".into(),
            period_id: f.periods[1].clone(),
            party_id: f.party.clone(),
            memo: Some("Recorded bank refund after allowance".into()),
            settlements: vec![tender("bank_transfer", "10.00")],
            allocations: Some(vec![AllocationInput {
                document_id: credit_doc.clone(),
                amount: "10.00".into(),
            }]),
        },
    )
    .await
    .unwrap();
    let liability:Decimal=sqlx::query_scalar("SELECT open_amount FROM subledger_entries WHERE document_id=$1 AND entry_kind='customer_deposit'").bind(&credit_doc).fetch_one(&f.pool).await.unwrap();
    assert_eq!(liability, Decimal::from(15));
    let after_refund_render: serde_json::Value = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&credit_doc)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert_eq!(issued_render, after_refund_render);
    assert_eq!(
        sqlx::query_scalar::<_, Decimal>(
            "SELECT open_amount FROM subledger_entries WHERE document_id=$1"
        )
        .bind(sale)
        .fetch_one(&f.pool)
        .await
        .unwrap(),
        Decimal::ZERO
    );
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn deposits_advances_and_dual_party_ar_ap_reconcile_independently() {
    use crate::domain::opening::{OpeningRequest, post_opening};
    use crate::domain::posting::JournalLineInput;
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let sale = f.sale("deposit-sale").await;
    let deposit = post_customer_deposit(
        &f.pool,
        &f.actor,
        f.receipt("deposit-record", 0, &[(&sale, "40.00")]),
    )
    .await
    .unwrap();
    // The receipt-shaped fixture allocates the full deposit; create another unapplied source.
    let mut unapplied = f.receipt("deposit-unapplied", 0, &[(&sale, "30.00")]);
    unapplied.allocations = None;
    let unapplied = post_customer_deposit(&f.pool, &f.actor, unapplied)
        .await
        .unwrap();
    let mut refund = f.receipt("deposit-refund", 1, &[(&unapplied.id, "10.00")]);
    refund.settlements = vec![tender("bank_transfer", "10.00")];
    post_deposit_refund(&f.pool, &f.actor, refund)
        .await
        .unwrap();
    let ap: String = sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose='ap'")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    let capital: String =
        sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose='capital'")
            .fetch_one(&f.pool)
            .await
            .unwrap();
    let bill = post_opening(
        &f.pool,
        &f.actor,
        OpeningRequest {
            idempotency_key: "supplier-opening".into(),
            period_id: f.periods[0].clone(),
            memo: None,
            devices: None,
            accessories: None,
            lines: vec![
                JournalLineInput {
                    account_id: capital,
                    debit: "100.00".into(),
                    credit: "0.00".into(),
                    party_id: None,
                    memo: None,
                },
                JournalLineInput {
                    account_id: ap,
                    debit: "0.00".into(),
                    credit: "100.00".into(),
                    party_id: Some(f.party.clone()),
                    memo: None,
                },
            ],
        },
    )
    .await
    .unwrap();
    let mut advance = f.receipt("supplier-advance", 0, &[(&bill.id, "50.00")]);
    advance.settlements = vec![tender("bank_transfer", "80.00")];
    let advance = post_supplier_advance(&f.pool, &f.actor, advance)
        .await
        .unwrap();
    post_advance_refund(
        &f.pool,
        &f.actor,
        f.receipt("supplier-advance-refund", 1, &[(&advance.id, "20.00")]),
    )
    .await
    .unwrap();
    let mut tx = f.pool.begin().await.unwrap();
    let ar = super::document_balances(&mut tx, &sale).await.unwrap();
    let ap = super::document_balances(&mut tx, &bill.id).await.unwrap();
    let advance = super::document_balances(&mut tx, &advance.id)
        .await
        .unwrap();
    let deposit = super::document_balances(&mut tx, &deposit.id)
        .await
        .unwrap();
    assert_eq!(ar[0].open_amount, "60.00");
    assert_eq!(ap[0].open_amount, "50.00");
    assert_eq!(advance[0].open_amount, "10.00");
    assert_eq!(deposit[0].open_amount, "0.00");
    tx.rollback().await.unwrap();
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn split_receipts_and_two_allocations_racing_preserve_residual() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let sale = f.sale("split-sale").await;
    let mut request = f.receipt("split-payment", 0, &[(&sale, "20.00")]);
    let mut recorded_card = tender("card_terminal", "8.00");
    recorded_card.terminal_reference = Some("disposable-fixture-terminal-reference".into());
    request.settlements = vec![tender("bank_transfer", "12.00"), recorded_card];
    let receipt = post_customer_receipt(&f.pool, &f.actor, request.clone())
        .await
        .unwrap();
    let replay = post_customer_receipt(&f.pool, &f.actor, request)
        .await
        .unwrap();
    assert_eq!(receipt.id, replay.id);
    let tender_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM recorded_settlements WHERE document_id=$1")
            .bind(&receipt.id)
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert_eq!(tender_count, 2);
    let (a, b) = tokio::join!(
        post_customer_receipt(
            &f.pool,
            &f.actor,
            f.receipt("race-a", 0, &[(&sale, "50.00")])
        ),
        post_customer_receipt(
            &f.pool,
            &f.actor,
            f.receipt("race-b", 1, &[(&sale, "50.00")])
        )
    );
    assert_ne!(a.is_ok(), b.is_ok());
    assert_eq!(a.err().or(b.err()).unwrap().code, "conflict");
    let mut tx = f.pool.begin().await.unwrap();
    let balances = super::document_balances(&mut tx, &sale).await.unwrap();
    assert_eq!(balances[0].original_amount, "100.00");
    assert_eq!(balances[0].open_amount, "30.00");
    assert_eq!(balances[0].allocated_amount, "70.00");
    assert_eq!(balances[0].allocations.len(), 2);
    tx.rollback().await.unwrap();
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn opposite_batch_order_serializes_across_posting_periods() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let first = f.sale("batch-first").await;
    let second = f.sale("batch-second").await;
    let (a, b) = tokio::time::timeout(Duration::from_secs(10), async {
        tokio::join!(
            post_customer_receipt(
                &f.pool,
                &f.actor,
                f.receipt("batch-a", 0, &[(&first, "40.00"), (&second, "40.00")])
            ),
            post_customer_receipt(
                &f.pool,
                &f.actor,
                f.receipt("batch-b", 1, &[(&second, "40.00"), (&first, "40.00")])
            )
        )
    })
    .await
    .expect("allocation batches must not deadlock");
    a.unwrap();
    b.unwrap();
    let rows = sqlx::query("SELECT open_amount FROM subledger_entries WHERE document_id=ANY($1)")
        .bind(vec![&first, &second])
        .fetch_all(&f.pool)
        .await
        .unwrap();
    assert!(
        rows.iter()
            .all(|r| r.get::<Decimal, _>("open_amount") == Decimal::from(20))
    );
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn return_vs_receipt_and_ambiguous_original_roll_back() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let sale = f.sale("return-race-sale").await;
    let before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    let (a, b) = tokio::join!(
        post_customer_receipt(
            &f.pool,
            &f.actor,
            f.receipt("return-race-receipt", 0, &[(&sale, "70.00")])
        ),
        post_sale_return(
            &f.pool,
            &f.actor,
            f.service_return(&sale, "return-race-return")
        )
    );
    assert_ne!(a.is_ok(), b.is_ok());
    assert_eq!(a.err().or(b.err()).unwrap().code, "conflict");
    let after: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert_eq!(after, before + 1);
    let ambiguous = f.ambiguous_sale("ambiguous-sale").await;
    let before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    let error = post_sale_return(
        &f.pool,
        &f.actor,
        f.service_return(&ambiguous, "ambiguous-return"),
    )
    .await
    .unwrap_err();
    assert_eq!(error.code, "conflict");
    assert!(error.message.contains("more than one amount owed"));
    let after: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert_eq!(before, after);
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn reversal_vs_receipt_cannot_erase_an_allocation() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let sale = f.sale("reversal-race-sale").await;
    let (a, b) = tokio::join!(
        post_customer_receipt(
            &f.pool,
            &f.actor,
            f.receipt("reversal-race-receipt", 0, &[(&sale, "60.00")])
        ),
        reverse_document(
            &f.pool,
            &f.actor,
            &sale,
            ReverseRequest {
                idempotency_key: "reversal-race-reverse".into(),
                period_id: f.periods[1].clone(),
                memo: None
            }
        )
    );
    assert_ne!(a.is_ok(), b.is_ok());
    assert_eq!(a.err().or(b.err()).unwrap().code, "conflict");
    let mut tx = f.pool.begin().await.unwrap();
    let balances = super::document_balances(&mut tx, &sale).await.unwrap();
    assert!(matches!(
        (
            balances[0].open_amount.as_str(),
            balances[0].allocated_amount.as_str()
        ),
        ("40.00", "60.00") | ("0.00", "0.00")
    ));
    tx.rollback().await.unwrap();
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator Docker slot; owned disposable database"]
async fn cancelled_invoice_refuses_a_new_or_waiting_credit_note() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let sale = f.sale("cancelled-credit-sale").await;
    // A draft made before the cancellation must not be given afterwards.
    let draft = create_credit_draft(
        &f.pool,
        &f.actor,
        Role::Owner,
        credit_request(
            &f,
            &sale,
            "cancelled-credit-draft",
            "10.00",
            CreditDisposition::CustomerCredit,
        ),
    )
    .await
    .unwrap();
    reverse_document(
        &f.pool,
        &f.actor,
        &sale,
        ReverseRequest {
            idempotency_key: "cancelled-credit-reverse".into(),
            period_id: f.periods[1].clone(),
            memo: None,
        },
    )
    .await
    .unwrap();
    let before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&f.pool)
        .await
        .unwrap();

    let refused = create_credit_draft(
        &f.pool,
        &f.actor,
        Role::Owner,
        credit_request(
            &f,
            &sale,
            "cancelled-credit-new",
            "10.00",
            CreditDisposition::CustomerCredit,
        ),
    )
    .await
    .unwrap_err();
    assert_eq!(refused.code, "conflict");
    assert_eq!(
        refused.message,
        "This invoice was cancelled, so it cannot get a credit note."
    );

    let refused_issue = issue_credit_note(
        &f.pool,
        &f.actor,
        Role::Owner,
        &draft.id,
        transition("cancelled-credit-issue"),
    )
    .await
    .unwrap_err();
    assert_eq!(refused_issue.code, "conflict");
    assert_eq!(
        refused_issue.message,
        "This invoice was cancelled, so it cannot get a credit note."
    );

    let notes: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM sale_credit_notes WHERE original_sale_id=$1")
            .bind(&sale)
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert_eq!(notes, 1, "only the earlier draft exists");
    let status = get_credit_note(&f.pool, Role::Owner, &draft.id)
        .await
        .unwrap()
        .status;
    assert_eq!(status, "draft");
    let after: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert_eq!(after, before, "no credit document was posted");
    f.assert_balanced().await;
}

//! Spending credit a party already holds: an open customer deposit or store
//! credit against a later invoice, and a supplier advance against a later bill.

use axum::http::StatusCode;
use rust_decimal::Decimal;
use sqlx::PgPool;

use crate::auth::extract::Role;
use crate::bootstrap_owner;
use crate::domain::commerce::{AllocationInput, SettlementInput};
use crate::domain::document_activity::invoice_activity;
use crate::domain::ledger::list_documents;
use crate::domain::money_registers::{
    PaymentRegisterFilter, RegisterSort, list_payment_register_page,
};
use crate::domain::payments::credits::{
    CreditDisposition, CreditDraftRequest, CreditLineInput, CreditTransitionRequest,
    create_credit_draft, issue_credit_note,
};
use crate::domain::payments::{
    CreditApplyRequest, MoneyRequest, apply_customer_credit, apply_supplier_advance,
    post_customer_deposit, post_customer_receipt, post_supplier_advance,
};
use crate::domain::reports::{party_open_documents, trial_balance};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::test_support::{LIVE_DB, OwnedTestPostgres};

struct Fixture {
    pool: PgPool,
    actor: String,
    party: String,
    other_party: String,
    service: String,
    period: String,
}

impl Fixture {
    async fn new(pool: PgPool) -> Self {
        bootstrap_owner(&pool, "owner", "disposable-test-password")
            .await
            .unwrap();
        let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let party = crate::ids::new_id();
        sqlx::query("INSERT INTO parties(id,display_name,is_customer,is_supplier) VALUES($1,'Credit holder',TRUE,TRUE)")
            .bind(&party).execute(&pool).await.unwrap();
        let other_party = crate::ids::new_id();
        sqlx::query("INSERT INTO parties(id,display_name,is_customer,is_supplier) VALUES($1,'Other customer',TRUE,TRUE)")
            .bind(&other_party).execute(&pool).await.unwrap();
        let service = crate::ids::new_id();
        sqlx::query(
            "INSERT INTO services(id,name,created_by_user_id) VALUES($1,'Fixture service',$2)",
        )
        .bind(&service)
        .bind(&actor)
        .execute(&pool)
        .await
        .unwrap();
        let period = crate::ids::new_id();
        sqlx::query("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status,created_by_user_id) VALUES($1,'Fixture',$2::date,$3::date,'open',$4)")
            .bind(&period).bind("1900-01-01").bind("2200-12-31").bind(&actor).execute(&pool).await.unwrap();
        Self {
            pool,
            actor,
            party,
            other_party,
            service,
            period,
        }
    }

    async fn on_account_sale(&self, key: &str, party: &str) -> String {
        let request = SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: key.into(),
            period_id: self.period.clone(),
            party_id: Some(party.into()),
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
        };
        post_sale(&self.pool, &self.actor, true, request)
            .await
            .unwrap()
            .id
    }

    /// A deposit or advance taken without applying it to anything.
    fn unapplied_money(&self, key: &str, amount: &str) -> MoneyRequest {
        MoneyRequest {
            commission_amount: None,
            idempotency_key: key.into(),
            period_id: self.period.clone(),
            party_id: self.party.clone(),
            memo: None,
            settlements: vec![tender("bank_transfer", amount)],
            allocations: None,
        }
    }

    fn apply(&self, key: &str, party: &str, targets: &[(&str, &str)]) -> CreditApplyRequest {
        CreditApplyRequest {
            idempotency_key: key.into(),
            period_id: self.period.clone(),
            party_id: party.into(),
            allocations: targets
                .iter()
                .map(|(document_id, amount)| AllocationInput {
                    document_id: (*document_id).into(),
                    amount: (*amount).into(),
                })
                .collect(),
        }
    }

    async fn open_amount(&self, document_id: &str, entry_kind: &str) -> Decimal {
        sqlx::query_scalar(
            "SELECT COALESCE(SUM(open_amount),0) FROM subledger_entries
             WHERE document_id=$1 AND entry_kind=$2",
        )
        .bind(document_id)
        .bind(entry_kind)
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    async fn assert_balanced(&self) {
        let unbalanced: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM (SELECT journal_id FROM journal_lines GROUP BY journal_id
             HAVING SUM(debit_amount)<>SUM(credit_amount)) j",
        )
        .fetch_one(&self.pool)
        .await
        .unwrap();
        assert_eq!(unbalanced, 0);
        let trial = trial_balance(&self.pool, None).await.unwrap();
        assert_eq!(trial.total_debit, trial.total_credit);
    }

    async fn assert_apply_cannot_be_reversed(&self, apply_id: &str, key: &str) {
        let error = reverse_document(
            &self.pool,
            &self.actor,
            apply_id,
            ReverseRequest {
                idempotency_key: key.into(),
                period_id: self.period.clone(),
                memo: None,
            },
        )
        .await
        .unwrap_err();
        assert_ne!(error.status, StatusCode::OK);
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

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn customer_deposit_pays_a_later_invoice_oldest_first() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let older = post_customer_deposit(&f.pool, &f.actor, f.unapplied_money("dep-old", "30.00"))
        .await
        .unwrap();
    let newer = post_customer_deposit(&f.pool, &f.actor, f.unapplied_money("dep-new", "50.00"))
        .await
        .unwrap();
    let invoice = f.on_account_sale("credit-sale", &f.party).await;
    let other_invoice = f.on_account_sale("other-sale", &f.other_party).await;

    let empty = apply_customer_credit(&f.pool, &f.actor, f.apply("apply-empty", &f.party, &[]))
        .await
        .unwrap_err();
    assert_eq!(empty.status, StatusCode::BAD_REQUEST);
    let zero = apply_customer_credit(
        &f.pool,
        &f.actor,
        f.apply("apply-zero", &f.party, &[(&invoice, "0.00")]),
    )
    .await
    .unwrap_err();
    assert_eq!(zero.status, StatusCode::BAD_REQUEST);
    let over_credit = apply_customer_credit(
        &f.pool,
        &f.actor,
        f.apply("apply-over-credit", &f.party, &[(&invoice, "90.00")]),
    )
    .await
    .unwrap_err();
    assert_eq!(over_credit.status, StatusCode::CONFLICT);
    assert!(
        over_credit.message.contains("80.00"),
        "{}",
        over_credit.message
    );
    let not_theirs = apply_customer_credit(
        &f.pool,
        &f.actor,
        f.apply("apply-other-party", &f.party, &[(&other_invoice, "10.00")]),
    )
    .await
    .unwrap_err();
    assert_eq!(not_theirs.status, StatusCode::NOT_FOUND);

    // 70 uses all of the older deposit, then 40 of the newer one.
    let request = f.apply("apply-credit", &f.party, &[(&invoice, "70.00")]);
    let applied = apply_customer_credit(&f.pool, &f.actor, request.clone())
        .await
        .unwrap();
    assert_eq!(
        applied.originating_document_id.as_deref(),
        Some(older.id.as_str())
    );
    assert_eq!(applied.source.as_deref(), Some("deposit_apply"));
    let replay = apply_customer_credit(&f.pool, &f.actor, request)
        .await
        .unwrap();
    assert_eq!(replay.id, applied.id);
    assert_eq!(
        f.open_amount(&invoice, "receivable").await,
        Decimal::from(30)
    );
    assert_eq!(
        f.open_amount(&older.id, "customer_deposit").await,
        Decimal::ZERO
    );
    assert_eq!(
        f.open_amount(&newer.id, "customer_deposit").await,
        Decimal::from(10)
    );
    // The invoice activity names and links the deposits, not the apply documents.
    let activity = invoice_activity(&f.pool, &invoice, Role::Owner)
        .await
        .unwrap();
    let mut applied_from = activity
        .iter()
        .filter(|event| event.kind == "deposit_applied")
        .map(|event| event.document_id.clone().unwrap())
        .collect::<Vec<_>>();
    applied_from.sort();
    let mut deposits_used = vec![older.id.clone(), newer.id.clone()];
    deposits_used.sort();
    assert_eq!(applied_from, deposits_used);
    let apply_journals: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM journals WHERE source='deposit_apply'")
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert_eq!(apply_journals, 2);

    // 30 is still owed but only 10 of credit is left: the credit cap refuses.
    let over_left = apply_customer_credit(
        &f.pool,
        &f.actor,
        f.apply("apply-over-left", &f.party, &[(&invoice, "20.00")]),
    )
    .await
    .unwrap_err();
    assert_eq!(over_left.status, StatusCode::CONFLICT);
    assert!(
        over_left.message.contains("only 10.00 of credit"),
        "{}",
        over_left.message
    );

    let deposits = party_open_documents(&f.pool, &f.party, "customer_deposit")
        .await
        .unwrap();
    assert_eq!(deposits.len(), 1);
    assert_eq!(deposits[0].document_id, newer.id);
    assert_eq!(deposits[0].open_amount, "10.00");

    let page = list_payment_register_page(
        &f.pool,
        &PaymentRegisterFilter {
            kinds: vec!["customer_deposit"],
            methods: Vec::new(),
            party_id: Some(&f.party),
            status: None,
            date_from: None,
            date_to: None,
            search: None,
            id: None,
            sort: RegisterSort::default(),
            offset: 0,
            limit: 50,
        },
    )
    .await
    .unwrap();
    assert_eq!(page.rows.len(), 2);
    for (deposit, amount) in [(&older.id, "30.00"), (&newer.id, "40.00")] {
        let row = page.rows.iter().find(|row| &row.id == deposit).unwrap();
        assert_eq!(row.applied_to.len(), 1);
        assert_eq!(row.applied_to[0].document_id, invoice);
        assert_eq!(row.applied_to[0].amount, amount);
    }

    // With more credit than the invoice still owes, the target cap refuses.
    post_customer_deposit(&f.pool, &f.actor, f.unapplied_money("dep-more", "80.00"))
        .await
        .unwrap();
    let over_owed = apply_customer_credit(
        &f.pool,
        &f.actor,
        f.apply("apply-over-owed", &f.party, &[(&invoice, "40.00")]),
    )
    .await
    .unwrap_err();
    assert_eq!(over_owed.status, StatusCode::CONFLICT);
    assert!(
        over_owed.message.contains("more than the 30.00 still owed"),
        "{}",
        over_owed.message
    );

    // Finish paying the invoice with the rest of the credit and part cash.
    apply_customer_credit(
        &f.pool,
        &f.actor,
        f.apply("apply-rest", &f.party, &[(&invoice, "10.00")]),
    )
    .await
    .unwrap();
    post_customer_receipt(
        &f.pool,
        &f.actor,
        MoneyRequest {
            commission_amount: None,
            idempotency_key: "receipt-rest".into(),
            period_id: f.period.clone(),
            party_id: f.party.clone(),
            memo: None,
            settlements: vec![tender("cash", "20.00")],
            allocations: Some(vec![AllocationInput {
                document_id: invoice.clone(),
                amount: "20.00".into(),
            }]),
        },
    )
    .await
    .unwrap();
    assert_eq!(f.open_amount(&invoice, "receivable").await, Decimal::ZERO);
    let sales = list_documents(&f.pool, Some("sale")).await.unwrap();
    let summary = sales.iter().find(|row| row.id == invoice).unwrap();
    assert_eq!(summary.payment_state, "paid");
    // The 80 deposit is still open, so only the invoice refuses.
    let paid = apply_customer_credit(
        &f.pool,
        &f.actor,
        f.apply("apply-paid", &f.party, &[(&invoice, "1.00")]),
    )
    .await
    .unwrap_err();
    assert_eq!(paid.status, StatusCode::CONFLICT);
    assert_eq!(paid.message, "Nothing is still owed on this.");
    f.assert_apply_cannot_be_reversed(&applied.id, "reverse-apply")
        .await;
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn store_credit_from_a_credit_note_pays_a_later_invoice() {
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let first = f.on_account_sale("first-sale", &f.party).await;
    post_customer_receipt(
        &f.pool,
        &f.actor,
        MoneyRequest {
            commission_amount: None,
            idempotency_key: "first-receipt".into(),
            period_id: f.period.clone(),
            party_id: f.party.clone(),
            memo: None,
            settlements: vec![tender("bank_transfer", "100.00")],
            allocations: Some(vec![AllocationInput {
                document_id: first.clone(),
                amount: "100.00".into(),
            }]),
        },
    )
    .await
    .unwrap();
    let draft = create_credit_draft(
        &f.pool,
        &f.actor,
        Role::Owner,
        CreditDraftRequest {
            idempotency_key: "store-credit-draft".into(),
            period_id: f.period.clone(),
            original_sale_id: first.clone(),
            disposition: CreditDisposition::CustomerCredit,
            reason: "Service allowance".into(),
            lines: vec![CreditLineInput {
                original_line_no: 1,
                amount: "25.00".into(),
            }],
        },
    )
    .await
    .unwrap();
    let issued = issue_credit_note(
        &f.pool,
        &f.actor,
        Role::Owner,
        &draft.id,
        CreditTransitionRequest {
            idempotency_key: "store-credit-issue".into(),
            expected_version: 1,
        },
    )
    .await
    .unwrap();
    let credit_note = issued.issued_document_id.unwrap();
    assert_eq!(
        f.open_amount(&credit_note, "customer_deposit").await,
        Decimal::from(25)
    );

    let invoice = f.on_account_sale("second-sale", &f.party).await;
    let applied = apply_customer_credit(
        &f.pool,
        &f.actor,
        f.apply("use-store-credit", &f.party, &[(&invoice, "25.00")]),
    )
    .await
    .unwrap();
    assert_eq!(
        applied.originating_document_id.as_deref(),
        Some(credit_note.as_str())
    );
    assert_eq!(
        f.open_amount(&invoice, "receivable").await,
        Decimal::from(75)
    );
    assert_eq!(
        f.open_amount(&credit_note, "customer_deposit").await,
        Decimal::ZERO
    );
    let activity = invoice_activity(&f.pool, &invoice, Role::Owner)
        .await
        .unwrap();
    let used = activity
        .iter()
        .find(|event| event.kind == "credit_applied")
        .unwrap();
    assert_eq!(used.label, "Credit applied");
    assert_eq!(used.document_id.as_deref(), Some(credit_note.as_str()));
    let none_left = apply_customer_credit(
        &f.pool,
        &f.actor,
        f.apply("use-store-credit-again", &f.party, &[(&invoice, "5.00")]),
    )
    .await
    .unwrap_err();
    assert_eq!(none_left.status, StatusCode::CONFLICT);
    assert!(none_left.message.contains("0.00"), "{}", none_left.message);
    f.assert_balanced().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn supplier_advance_pays_a_later_bill() {
    use crate::domain::opening::{OpeningRequest, post_opening};
    use crate::domain::posting::JournalLineInput;
    let _serial = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;
    let advance = post_supplier_advance(&f.pool, &f.actor, f.unapplied_money("advance", "60.00"))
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
            idempotency_key: "supplier-bill".into(),
            period_id: f.period.clone(),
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

    let too_much = apply_supplier_advance(
        &f.pool,
        &f.actor,
        f.apply("advance-too-much", &f.party, &[(&bill.id, "70.00")]),
    )
    .await
    .unwrap_err();
    assert_eq!(too_much.status, StatusCode::CONFLICT);
    assert!(too_much.message.contains("60.00"), "{}", too_much.message);

    let request = f.apply("use-advance", &f.party, &[(&bill.id, "60.00")]);
    let applied = apply_supplier_advance(&f.pool, &f.actor, request.clone())
        .await
        .unwrap();
    assert_eq!(applied.source.as_deref(), Some("advance_apply"));
    assert_eq!(
        applied.originating_document_id.as_deref(),
        Some(advance.id.as_str())
    );
    let replay = apply_supplier_advance(&f.pool, &f.actor, request)
        .await
        .unwrap();
    assert_eq!(replay.id, applied.id);
    assert_eq!(f.open_amount(&bill.id, "payable").await, Decimal::from(40));
    assert_eq!(
        f.open_amount(&advance.id, "supplier_advance").await,
        Decimal::ZERO
    );
    f.assert_apply_cannot_be_reversed(&applied.id, "reverse-advance-apply")
        .await;
    f.assert_balanced().await;
}

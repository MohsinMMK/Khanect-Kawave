use chrono::NaiveDate;
use sqlx::PgPool;

use crate::bootstrap_owner;
use crate::domain::card::{CardSettlementRequest, post_card_settlement};
use crate::domain::cash::{CloseSessionRequest, OpenSessionRequest, close_session, open_session};
use crate::domain::commerce::{AllocationInput, SettlementInput};
use crate::domain::ledger::load_document_pool;
use crate::domain::opening::{OpeningRequest, post_opening};
use crate::domain::payments::{MoneyRequest, post_customer_deposit};
use crate::domain::period::{PeriodWrite, close_period, create_period, reopen_period};
use crate::domain::posting::JournalLineInput;
use crate::domain::returns::{SaleReturnRequest, SaleReturnService, post_sale_return};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::error::AppError;
use crate::test_support::{LIVE_DB, OwnedTestPostgres};

struct Fixture {
    pool: PgPool,
    actor: String,
    customer: String,
    service: String,
    period: String,
    closed_period: String,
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
        let customer = crate::ids::new_id();
        sqlx::query(
            "INSERT INTO parties(id,display_name,is_customer,is_supplier)
             VALUES($1,'Ledger fixture customer',TRUE,FALSE)",
        )
        .bind(&customer)
        .execute(&pool)
        .await
        .unwrap();
        let service = crate::ids::new_id();
        sqlx::query("INSERT INTO services(id,name,created_by_user_id) VALUES($1,'Fixture',$2)")
            .bind(&service)
            .bind(&actor)
            .execute(&pool)
            .await
            .unwrap();
        // Direct rows keep the fixture independent of the real server day.
        let period = crate::ids::new_id();
        sqlx::query(
            "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status,created_by_user_id)
             VALUES($1,'Open fixture','1900-01-01','2200-12-31','open',$2)",
        )
        .bind(&period)
        .bind(&actor)
        .execute(&pool)
        .await
        .unwrap();
        let closed_period = crate::ids::new_id();
        sqlx::query(
            "INSERT INTO accounting_periods(
                id,name,starts_on,ends_on,status,closed_at,closed_by_user_id,created_by_user_id
             ) VALUES($1,'Closed fixture','1900-01-01','2200-12-31','closed',now(),$2,$2)",
        )
        .bind(&closed_period)
        .bind(&actor)
        .execute(&pool)
        .await
        .unwrap();
        Self {
            pool,
            actor,
            customer,
            service,
            period,
            closed_period,
        }
    }

    fn tender(method: &str, amount: &str, reference: Option<&str>) -> SettlementInput {
        SettlementInput {
            method: method.into(),
            amount: amount.into(),
            terminal_reference: reference.map(str::to_string),
            cash_session_id: None,
        }
    }

    fn sale_request(
        &self,
        key: &str,
        party: Option<&str>,
        quantity: &str,
        unit_price: &str,
        settlements: Vec<SettlementInput>,
    ) -> SaleRequest {
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: key.into(),
            period_id: self.period.clone(),
            party_id: party.map(str::to_string),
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
                quantity: Some(quantity.into()),
                unit_price: unit_price.into(),
                pack_version_id: None,
                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements,
            due_on: None,
            payment_terms_days: None,
        }
    }

    async fn sale(
        &self,
        key: &str,
        party: Option<&str>,
        quantity: &str,
        unit_price: &str,
        settlements: Vec<SettlementInput>,
    ) -> Result<String, AppError> {
        post_sale(
            &self.pool,
            &self.actor,
            true,
            self.sale_request(key, party, quantity, unit_price, settlements),
        )
        .await
        .map(|view| view.id)
    }

    fn service_return(
        &self,
        key: &str,
        sale_id: &str,
        quantity: &str,
        settlements: Vec<SettlementInput>,
    ) -> SaleReturnRequest {
        SaleReturnRequest {
            idempotency_key: key.into(),
            period_id: self.period.clone(),
            original_sale_id: sale_id.into(),
            memo: None,
            devices: None,
            accessories: None,
            services: Some(vec![SaleReturnService {
                service_id: self.service.clone(),
                quantity: Some(quantity.into()),
            }]),
            settlements,
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn money_guards_refuse_apply_reversal_settled_card_refund_and_bad_input() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    let f = Fixture::new(pool).await;

    // H1: a deposit applied to an invoice creates a generated apply document that
    // must not be reversed on its own.
    let invoice = f
        .sale(
            "ledger-invoice",
            Some(&f.customer),
            "10",
            "10.00",
            vec![Fixture::tender("on_account", "100.00", None)],
        )
        .await
        .unwrap();
    post_customer_deposit(
        &f.pool,
        &f.actor,
        MoneyRequest {
            commission_amount: None,
            idempotency_key: "ledger-deposit".into(),
            period_id: f.period.clone(),
            party_id: f.customer.clone(),
            memo: None,
            settlements: vec![Fixture::tender("bank_transfer", "40.00", None)],
            allocations: Some(vec![AllocationInput {
                document_id: invoice.clone(),
                amount: "40.00".into(),
            }]),
        },
    )
    .await
    .unwrap();
    let apply_id: String =
        sqlx::query_scalar("SELECT document_id FROM journals WHERE source = 'deposit_apply'")
            .fetch_one(&f.pool)
            .await
            .unwrap();
    let apply_view = load_document_pool(&f.pool, &apply_id).await.unwrap();
    assert_eq!(apply_view.source.as_deref(), Some("deposit_apply"));
    let refused = reverse_document(
        &f.pool,
        &f.actor,
        &apply_id,
        ReverseRequest {
            idempotency_key: "ledger-reverse-apply".into(),
            period_id: f.period.clone(),
            memo: None,
        },
    )
    .await
    .expect_err("generated apply documents cannot be reversed");
    assert_eq!(refused.status.as_u16(), 409);
    assert!(refused.message.contains("deposit or advance"));
    let reversals: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM documents WHERE doc_type = 'reversal'")
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert_eq!(reversals, 0);

    // L5: card clearing cannot be opened on any date.
    let card_clearing: String =
        sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose = 'card_clearing'")
            .fetch_one(&f.pool)
            .await
            .unwrap();
    let capital: String =
        sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose = 'capital'")
            .fetch_one(&f.pool)
            .await
            .unwrap();
    let opening = post_opening(
        &f.pool,
        &f.actor,
        OpeningRequest {
            idempotency_key: "ledger-opening-card".into(),
            period_id: f.period.clone(),
            memo: None,
            devices: None,
            accessories: None,
            lines: vec![
                JournalLineInput {
                    account_id: card_clearing,
                    debit: "10.00".into(),
                    credit: "0.00".into(),
                    party_id: None,
                    memo: None,
                },
                JournalLineInput {
                    account_id: capital,
                    debit: "0.00".into(),
                    credit: "10.00".into(),
                    party_id: None,
                    memo: None,
                },
            ],
        },
    )
    .await
    .expect_err("card clearing opening is refused");
    assert_eq!(opening.status.as_u16(), 400);

    // M7: with no till open, cash stays unattributed; with one open till the server
    // attaches it.
    f.sale(
        "ledger-cash-no-till",
        None,
        "2",
        "5.00",
        vec![Fixture::tender("cash", "10.00", None)],
    )
    .await
    .unwrap();
    let unattributed: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM recorded_settlements WHERE method = 'cash' AND cash_session_id IS NULL",
    )
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert_eq!(unattributed, 1);
    let till = open_session(
        &f.pool,
        &f.actor,
        OpenSessionRequest {
            idempotency_key: None,
            opening_cash: "100.00".into(),
            notes: None,
        },
    )
    .await
    .unwrap();
    let cash_sale = f
        .sale(
            "ledger-cash-with-till",
            None,
            "10",
            "5.00",
            vec![Fixture::tender("cash", "50.00", None)],
        )
        .await
        .unwrap();
    let attached: Option<String> = sqlx::query_scalar(
        "SELECT cash_session_id FROM recorded_settlements WHERE document_id = $1",
    )
    .bind(&cash_sale)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert_eq!(attached.as_deref(), Some(till.id.as_str()));

    // L4: a zero-variance close still needs an open period.
    let close_request = |period_id: &str, key: &str| CloseSessionRequest {
        idempotency_key: key.into(),
        period_id: period_id.into(),
        counted_cash: "150.00".into(),
        notes: None,
    };
    let closed = close_session(
        &f.pool,
        &f.actor,
        &till.id,
        close_request(&f.closed_period, "ledger-close-closed-period"),
    )
    .await
    .expect_err("closed period is refused even with zero variance");
    assert_eq!(closed.code, "period_closed");
    let still_open: String = sqlx::query_scalar("SELECT status FROM cash_sessions WHERE id = $1")
        .bind(&till.id)
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert_eq!(still_open, "open");
    let closed_till = close_session(
        &f.pool,
        &f.actor,
        &till.id,
        close_request(&f.period, "ledger-close-open-period"),
    )
    .await
    .unwrap();
    assert_eq!(closed_till.variance_amount.as_deref(), Some("0.00"));

    // H2: a card payment settled to the bank cannot be refunded to the card.
    let card_sale = f
        .sale(
            "ledger-card-sale",
            None,
            "6",
            "5.00",
            vec![Fixture::tender("card_terminal", "30.00", Some("T-1"))],
        )
        .await
        .unwrap();
    post_card_settlement(
        &f.pool,
        &f.actor,
        CardSettlementRequest {
            idempotency_key: "ledger-card-settle".into(),
            period_id: f.period.clone(),
            clearing_amount: "30.00".into(),
            fee_amount: "0.00".into(),
            bank_amount: "30.00".into(),
            terminal_reference: Some("T-1".into()),
            memo: None,
        },
    )
    .await
    .unwrap();
    let card_refund = post_sale_return(
        &f.pool,
        &f.actor,
        f.service_return(
            "ledger-card-refund",
            &card_sale,
            "1",
            vec![Fixture::tender("card_terminal", "5.00", Some("R-1"))],
        ),
    )
    .await
    .expect_err("settled card money cannot be refunded to the card");
    assert_eq!(card_refund.status.as_u16(), 409);
    assert!(card_refund.message.contains("settled to the bank"));
    let refund_documents: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM documents WHERE doc_type = 'sale_return'")
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert_eq!(refund_documents, 0);
    post_sale_return(
        &f.pool,
        &f.actor,
        f.service_return(
            "ledger-cash-refund",
            &card_sale,
            "1",
            vec![Fixture::tender("bank_transfer", "5.00", None)],
        ),
    )
    .await
    .expect("the same refund works as a bank transfer");
    // A refund of money still waiting for the bank is allowed.
    let waiting = f
        .sale(
            "ledger-card-sale-waiting",
            None,
            "6",
            "5.00",
            vec![Fixture::tender("card_terminal", "30.00", Some("T-2"))],
        )
        .await
        .unwrap();
    post_sale_return(
        &f.pool,
        &f.actor,
        f.service_return(
            "ledger-card-refund-waiting",
            &waiting,
            "1",
            vec![Fixture::tender("card_terminal", "5.00", Some("R-2"))],
        ),
    )
    .await
    .expect("refund before settlement stays allowed");

    // L1: oversized input is a validation error, never a panic or a 500.
    let huge_price = f
        .sale(
            "ledger-huge-price",
            None,
            "1",
            "1000000000000.00",
            vec![Fixture::tender("bank_transfer", "1000000000000.00", None)],
        )
        .await
        .expect_err("price over the cap is refused");
    assert_eq!(huge_price.status.as_u16(), 400);
    let huge_quantity = f
        .sale(
            "ledger-huge-quantity",
            None,
            "99999999.9999",
            "999999999999.99",
            vec![Fixture::tender("bank_transfer", "1.00", None)],
        )
        .await
        .expect_err("product that overflows the column is refused");
    assert_eq!(huge_quantity.status.as_u16(), 400);

    // L1 / L2: database overflow and retryable failures map to client-safe errors.
    let overflow = sqlx::query("SELECT 1e20::numeric(20,2)")
        .fetch_one(&f.pool)
        .await
        .expect_err("numeric overflow");
    let overflow = AppError::from(overflow);
    assert_eq!(overflow.status.as_u16(), 400);
    for statement in [
        "DO $$ BEGIN RAISE EXCEPTION 'retry' USING ERRCODE = '40001'; END $$",
        "DO $$ BEGIN RAISE EXCEPTION 'retry' USING ERRCODE = '40P01'; END $$",
    ] {
        let error = sqlx::query(statement)
            .execute(&f.pool)
            .await
            .expect_err("raised failure");
        let mapped = AppError::from(error);
        assert_eq!(mapped.status.as_u16(), 503);
        assert_eq!(mapped.code, "try_again");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn period_changes_are_audited_and_creation_cannot_overlap() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", "disposable-test-password")
        .await
        .unwrap();
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let write = |name: &str, from: (i32, u32, u32), to: (i32, u32, u32)| PeriodWrite {
        name: name.into(),
        starts_on: NaiveDate::from_ymd_opt(from.0, from.1, from.2).unwrap(),
        ends_on: NaiveDate::from_ymd_opt(to.0, to.1, to.2).unwrap(),
    };

    // L17: the name limit counts characters, not bytes.
    let arabic_80 = "ش".repeat(80);
    create_period(
        &pool,
        &actor,
        write(&arabic_80, (2019, 1, 1), (2019, 12, 31)),
    )
    .await
    .expect("80 Arabic characters fit");
    let too_long = create_period(
        &pool,
        &actor,
        write(&"ش".repeat(81), (2018, 1, 1), (2018, 12, 31)),
    )
    .await
    .expect_err("81 characters are too long");
    assert_eq!(too_long.status.as_u16(), 400);

    // L6: two overlapping creates racing cannot both succeed.
    let first = create_period(&pool, &actor, write("Race A", (2021, 1, 1), (2021, 6, 30)));
    let second = create_period(&pool, &actor, write("Race B", (2021, 3, 1), (2021, 9, 30)));
    let (first, second) = tokio::join!(first, second);
    assert_eq!(first.is_ok() as u8 + second.is_ok() as u8, 1);
    let overlaps: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM accounting_periods a JOIN accounting_periods b
           ON a.id < b.id AND daterange(a.starts_on, a.ends_on, '[]') && daterange(b.starts_on, b.ends_on, '[]')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(overlaps, 0);

    // M8: create, close and reopen leave audit rows; reopen keeps the prior closer.
    let period = create_period(
        &pool,
        &actor,
        write("Audited", (2020, 1, 1), (2020, 12, 31)),
    )
    .await
    .unwrap();
    close_period(&pool, &actor, &period.id).await.unwrap();
    let again = close_period(&pool, &actor, &period.id)
        .await
        .expect_err("already closed");
    assert_eq!(again.status.as_u16(), 409);
    reopen_period(&pool, &actor, &period.id).await.unwrap();
    let reopened = reopen_period(&pool, &actor, &period.id)
        .await
        .expect_err("already open");
    assert_eq!(reopened.status.as_u16(), 409);
    let actions: Vec<String> = sqlx::query_scalar(
        "SELECT action FROM audit_events WHERE entity_type = 'accounting_period' AND entity_id = $1
         ORDER BY occurred_at, action",
    )
    .bind(&period.id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        actions,
        vec!["period.create", "period.close", "period.reopen"]
    );
    let prior_closer: Option<String> = sqlx::query_scalar(
        "SELECT payload->>'prior_closed_by_user_id' FROM audit_events WHERE action = 'period.reopen'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(prior_closer.as_deref(), Some(actor.as_str()));
    let metadata_cleared: bool = sqlx::query_scalar(
        "SELECT status = 'open' AND closed_at IS NULL AND closed_by_user_id IS NULL
         FROM accounting_periods WHERE id = $1",
    )
    .bind(&period.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(metadata_cleared);
}

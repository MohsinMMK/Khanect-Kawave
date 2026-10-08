use axum::http::{Method, StatusCode};
use chrono::NaiveDate;
use rust_decimal::Decimal;

use crate::bootstrap_owner;
use crate::domain::card::{CardSettlementRequest, post_card_settlement};
use crate::domain::cash::{
    CloseSessionRequest, MovementRequest, OpenSessionRequest, close_session, move_cash,
    open_session,
};
use crate::domain::commerce::SettlementInput;
use crate::domain::daily_money::{
    ExpenseCategoryWrite, create_expense_category, due_queue, reconciliation,
    update_expense_category,
};
use crate::domain::payments::{ExpenseRequest, post_expense};
use crate::domain::period::{PeriodWrite, create_period};
use crate::domain::returns::{SaleReturnRequest, SaleReturnService, post_sale_return};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::domain::subledger::{allocate, insert_entry};
use crate::domain::users::{CreateUserRequest, create_user};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send, wait_until_ready,
};

async fn login(router: axum::Router, username: &str, password: &str) -> SessionCookies {
    let response = send(
        router,
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": username, "password": password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn daily_money_reconciles_snapshots_dues_and_role_boundaries() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let owner = bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    assert_eq!(owner, "owner");
    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    create_user(
        &pool,
        &owner_id,
        CreateUserRequest {
            username: "till_user".into(),
            password: "cashier-pass-1".into(),
            role: "cashier".into(),
        },
    )
    .await
    .unwrap();
    let cashier_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='till_user'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let owner_session = login(router.clone(), "owner", "correct-horse-battery").await;
    let cashier_session = login(router.clone(), "till_user", "cashier-pass-1").await;
    let period = create_period(
        &pool,
        &owner_id,
        PeriodWrite {
            name: "Phase 8".into(),
            starts_on: NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
            ends_on: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
        },
    )
    .await
    .unwrap();

    let opex_id: String = sqlx::query_scalar(
        "SELECT id FROM accounts WHERE report_group IN ('operating_expense','operating_expenses')
         AND manual_posting_allowed AND is_active ORDER BY code LIMIT 1",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let category = create_expense_category(
        &pool,
        &owner_id,
        ExpenseCategoryWrite {
            name: "Utilities".into(),
            account_id: opex_id.clone(),
            is_active: None,
        },
    )
    .await
    .unwrap();
    let expense = post_expense(
        &pool,
        &owner_id,
        ExpenseRequest {
            idempotency_key: "phase8-expense".into(),
            period_id: period.id.clone(),
            amount: "15.00".into(),
            category_id: Some(category.id.clone()),
            account_id: None,
            memo: Some("electricity".into()),
            settlements: vec![SettlementInput {
                method: "bank_transfer".into(),
                amount: "15.00".into(),
                terminal_reference: None,
                cash_session_id: None,
            }],
        },
    )
    .await
    .unwrap();
    update_expense_category(
        &pool,
        &owner_id,
        &category.id,
        ExpenseCategoryWrite {
            name: "Premises utilities".into(),
            account_id: opex_id.clone(),
            is_active: Some(false),
        },
    )
    .await
    .unwrap();
    let snapshot: String = sqlx::query_scalar(
        "SELECT category_name_snapshot FROM expense_document_categories WHERE document_id=$1",
    )
    .bind(&expense.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(snapshot, "Utilities");

    let session = open_session(
        &pool,
        &owner_id,
        OpenSessionRequest {
            opening_cash: "100.00".into(),
            notes: Some("phase 8 real posting review".into()),
        },
    )
    .await
    .unwrap();
    for (key, kind, amount) in [("p8-in", "in", "20.00"), ("p8-out", "out", "5.00")] {
        move_cash(
            &pool,
            &owner_id,
            &session.id,
            MovementRequest {
                idempotency_key: key.into(),
                period_id: period.id.clone(),
                kind: kind.into(),
                amount: amount.into(),
                memo: None,
            },
        )
        .await
        .unwrap();
    }
    let service_id = "phase8-service";
    sqlx::query(
        "INSERT INTO services (id,name,is_active,created_by_user_id)
         VALUES ($1,'Phase 8 service',TRUE,$2)",
    )
    .bind(service_id)
    .bind(&owner_id)
    .execute(&pool)
    .await
    .unwrap();
    let sale = post_sale(
        &pool,
        &owner_id,
        true,
        SaleRequest {
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "phase8-real-sale".into(),
            period_id: period.id.clone(),
            party_id: None,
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
                service_id: Some(service_id.into()),
                quantity: Some("16".into()),
                unit_price: "5.00".into(),
                pack_version_id: None,

                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
            }],
            settlements: vec![
                SettlementInput {
                    method: "cash".into(),
                    amount: "50.00".into(),
                    terminal_reference: None,
                    cash_session_id: Some(session.id.clone()),
                },
                SettlementInput {
                    method: "card_terminal".into(),
                    amount: "30.00".into(),
                    terminal_reference: Some("phase8-terminal-sale".into()),
                    cash_session_id: None,
                },
            ],
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .unwrap();
    post_expense(
        &pool,
        &owner_id,
        ExpenseRequest {
            idempotency_key: "phase8-cash-expense".into(),
            period_id: period.id.clone(),
            amount: "15.00".into(),
            category_id: None,
            account_id: Some(opex_id),
            memo: None,
            settlements: vec![SettlementInput {
                method: "cash".into(),
                amount: "15.00".into(),
                terminal_reference: None,
                cash_session_id: Some(session.id.clone()),
            }],
        },
    )
    .await
    .unwrap();
    let settlement_pool = pool.clone();
    let settlement_actor = owner_id.clone();
    let settlement_period = period.id.clone();
    let return_pool = pool.clone();
    let return_actor = owner_id.clone();
    let return_period = period.id.clone();
    let return_session = session.id.clone();
    let sale_id = sale.id.clone();
    let (settlement_result, return_result) = tokio::join!(
        async move {
            post_card_settlement(
                &settlement_pool,
                &settlement_actor,
                CardSettlementRequest {
                    idempotency_key: "phase8-real-card-settlement".into(),
                    period_id: settlement_period,
                    clearing_amount: "20.00".into(),
                    fee_amount: "0.00".into(),
                    bank_amount: "20.00".into(),
                    terminal_reference: None,
                    memo: None,
                },
            )
            .await
        },
        async move {
            post_sale_return(
                &return_pool,
                &return_actor,
                SaleReturnRequest {
                    idempotency_key: "phase8-real-return".into(),
                    period_id: return_period,
                    original_sale_id: sale_id,
                    memo: None,
                    devices: None,
                    accessories: None,
                    services: Some(vec![SaleReturnService {
                        service_id: service_id.into(),
                        quantity: Some("3".into()),
                    }]),
                    settlements: vec![
                        SettlementInput {
                            method: "cash".into(),
                            amount: "10.00".into(),
                            terminal_reference: None,
                            cash_session_id: Some(return_session),
                        },
                        SettlementInput {
                            method: "card_terminal".into(),
                            amount: "5.00".into(),
                            terminal_reference: Some("phase8-terminal-return".into()),
                            cash_session_id: None,
                        },
                    ],
                },
            )
            .await
        }
    );
    settlement_result.unwrap();
    return_result.unwrap();
    let over_settlement = post_card_settlement(
        &pool,
        &owner_id,
        CardSettlementRequest {
            idempotency_key: "phase8-over-card-settlement".into(),
            period_id: period.id.clone(),
            clearing_amount: "6.00".into(),
            fee_amount: "0.00".into(),
            bank_amount: "6.00".into(),
            terminal_reference: None,
            memo: None,
        },
    )
    .await
    .expect_err("return-adjusted clearing cap must reject excess settlement");
    assert_eq!(over_settlement.status.as_u16(), 409);
    let before_close = reconciliation(&pool, &session.id, None, true)
        .await
        .unwrap();
    assert_eq!(before_close.expected_cash, "140.00");
    assert_eq!(before_close.counted_cash.status, "pending");
    assert_eq!(before_close.card_scope, "shop_all_posted_history");
    assert_eq!(before_close.card_collected.amount.as_deref(), Some("25.00"));
    assert_eq!(before_close.card_settled.amount.as_deref(), Some("20.00"));
    assert_eq!(
        before_close.card_outstanding.amount.as_deref(),
        Some("5.00")
    );
    assert_eq!(before_close.card_sources.len(), 2);
    assert!(
        before_close
            .sources
            .iter()
            .all(|row| row.method != "card_terminal")
    );
    let reversal_race_sale = post_sale(
        &pool,
        &owner_id,
        true,
        SaleRequest {
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "phase8-reversal-race-sale".into(),
            period_id: period.id.clone(),
            party_id: None,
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
                service_id: Some(service_id.into()),
                quantity: Some("2".into()),
                unit_price: "5.00".into(),
                pack_version_id: None,

                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
            }],
            settlements: vec![SettlementInput {
                method: "card_terminal".into(),
                amount: "10.00".into(),
                terminal_reference: Some("phase8-race-terminal".into()),
                cash_session_id: None,
            }],
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .unwrap();
    let card_race_pool = pool.clone();
    let card_race_actor = owner_id.clone();
    let card_race_period = period.id.clone();
    let reversal_race_pool = pool.clone();
    let reversal_race_actor = owner_id.clone();
    let reversal_race_period = period.id.clone();
    let reversal_race_sale_id = reversal_race_sale.id.clone();
    let (card_race, reversal_race) = tokio::join!(
        async move {
            post_card_settlement(
                &card_race_pool,
                &card_race_actor,
                CardSettlementRequest {
                    idempotency_key: "phase8-card-reversal-race-settle".into(),
                    period_id: card_race_period,
                    clearing_amount: "10.00".into(),
                    fee_amount: "0.00".into(),
                    bank_amount: "10.00".into(),
                    terminal_reference: Some("phase8-race-terminal".into()),
                    memo: None,
                },
            )
            .await
        },
        async move {
            reverse_document(
                &reversal_race_pool,
                &reversal_race_actor,
                &reversal_race_sale_id,
                ReverseRequest {
                    idempotency_key: "phase8-card-reversal-race-reverse".into(),
                    period_id: reversal_race_period,
                    memo: None,
                },
            )
            .await
        }
    );
    assert_eq!(
        usize::from(card_race.is_ok()) + usize::from(reversal_race.is_ok()),
        1,
        "card settlement allocation and source reversal must serialize"
    );
    close_session(
        &pool,
        &owner_id,
        &session.id,
        CloseSessionRequest {
            idempotency_key: "phase8-close".into(),
            period_id: period.id.clone(),
            counted_cash: "142.00".into(),
            notes: Some("review".into()),
        },
    )
    .await
    .unwrap();
    let after_close = reconciliation(&pool, &session.id, None, true)
        .await
        .unwrap();
    assert_eq!(after_close.counted_cash.amount.as_deref(), Some("142.00"));
    assert_eq!(after_close.variance.amount.as_deref(), Some("2.00"));
    let variance_docs: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM documents WHERE doc_type='cash_variance' AND status='posted'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(variance_docs, 1, "established close behavior stays intact");
    let cashier_till = open_session(
        &pool,
        &cashier_id,
        OpenSessionRequest {
            opening_cash: "0.00".into(),
            notes: None,
        },
    )
    .await
    .unwrap();
    let cashier_reconciliation = reconciliation(&pool, &cashier_till.id, Some(&cashier_id), false)
        .await
        .unwrap();
    assert_eq!(cashier_reconciliation.card_scope, "unavailable_for_role");
    assert_eq!(cashier_reconciliation.card_collected.status, "unavailable");
    assert!(cashier_reconciliation.card_collected.amount.is_none());
    close_session(
        &pool,
        &cashier_id,
        &cashier_till.id,
        CloseSessionRequest {
            idempotency_key: "phase8-cashier-close".into(),
            period_id: period.id.clone(),
            counted_cash: "0.00".into(),
            notes: None,
        },
    )
    .await
    .unwrap();

    sqlx::query(
        "INSERT INTO parties (
            id,display_name,is_customer,is_supplier,customer_payment_terms_days,created_by_user_id
         ) VALUES ('p8-customer','Due customer',TRUE,FALSE,30,$1)",
    )
    .bind(&owner_id)
    .execute(&pool)
    .await
    .unwrap();
    let mut fixture = crate::test_support::fixture_transaction(&pool).await;
    for (doc_id, journal_id) in [
        ("p8-invoice", "p8-journal"),
        ("p8-receipt", "p8-r-journal"),
        ("p8-legacy-invoice", "p8-legacy-journal"),
    ] {
        sqlx::query(
            "INSERT INTO documents (
                id,doc_type,status,doc_number,period_id,party_id,posted_at,posted_by_user_id,created_by_user_id
             ) VALUES ($1,CASE WHEN $1 IN ('p8-invoice','p8-legacy-invoice') THEN 'sale' ELSE 'customer_receipt' END,
                'posted',$1,$2,'p8-customer',now(),$3,$3)",
        )
        .bind(doc_id)
        .bind(&period.id)
        .bind(&owner_id)
        .execute(&mut *fixture)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO journals (id,document_id,period_id,source,posted_at,posted_by_user_id)
             VALUES ($1,$2,$3,'phase8-test',now(),$4)",
        )
        .bind(journal_id)
        .bind(doc_id)
        .bind(&period.id)
        .bind(&owner_id)
        .execute(&mut *fixture)
        .await
        .unwrap();
    }
    let invoice_entry = insert_entry(
        &mut fixture,
        "p8-customer",
        "receivable",
        "p8-invoice",
        "p8-journal",
        Decimal::from(100),
    )
    .await
    .unwrap();
    let receipt_entry = insert_entry(
        &mut fixture,
        "p8-customer",
        "receivable",
        "p8-receipt",
        "p8-r-journal",
        Decimal::from(-40),
    )
    .await
    .unwrap();
    allocate(
        &mut fixture,
        &receipt_entry,
        &invoice_entry,
        Decimal::from(40),
        "p8-receipt",
        &owner_id,
        "receivable",
        "receivable",
    )
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO subledger_entries (
            id,party_id,entry_kind,document_id,journal_id,amount,open_amount,
            payment_terms_days_snapshot,due_on,payment_terms_snapshot_source,created_at
         ) VALUES (
            'p8-legacy-entry','p8-customer','receivable','p8-legacy-invoice',
            'p8-legacy-journal',25,25,NULL,NULL,'legacy_unknown','2025-01-01'
         )",
    )
    .execute(&mut *fixture)
    .await
    .unwrap();
    fixture.commit().await.unwrap();
    sqlx::query("UPDATE parties SET customer_payment_terms_days=90 WHERE id='p8-customer'")
        .execute(&pool)
        .await
        .unwrap();
    let due = due_queue(&pool, "receivable").await.unwrap();
    assert_eq!(due.len(), 2);
    let current_due = due
        .iter()
        .find(|row| row.document_id == "p8-invoice")
        .unwrap();
    assert_eq!(current_due.open_amount, "60.00");
    assert_eq!(current_due.payment_terms_days_snapshot, Some(30));
    assert_eq!(
        current_due.payment_terms_snapshot_source,
        "captured_at_posting"
    );
    let legacy_due = due
        .iter()
        .find(|row| row.document_id == "p8-legacy-invoice")
        .unwrap();
    assert_eq!(legacy_due.payment_terms_days_snapshot, None);
    assert_eq!(legacy_due.due_on, None);
    assert_eq!(legacy_due.due_status, "unavailable");
    assert_eq!(legacy_due.payment_terms_snapshot_source, "legacy_unknown");

    let mut race_setup = crate::test_support::fixture_transaction(&pool).await;
    for (doc_id, journal_id, doc_type) in [("p8-race-invoice", "p8-race-journal", "sale")] {
        sqlx::query(
            "INSERT INTO documents (
                id,doc_type,status,doc_number,period_id,party_id,posted_at,posted_by_user_id,created_by_user_id
             ) VALUES ($1,$2,'posted',$1,$3,'p8-customer',now(),$4,$4)",
        )
        .bind(doc_id)
        .bind(doc_type)
        .bind(&period.id)
        .bind(&owner_id)
        .execute(&mut *race_setup)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO journals (id,document_id,period_id,source,posted_at,posted_by_user_id)
             VALUES ($1,$2,$3,'phase8-race',now(),$4)",
        )
        .bind(journal_id)
        .bind(doc_id)
        .bind(&period.id)
        .bind(&owner_id)
        .execute(&mut *race_setup)
        .await
        .unwrap();
    }
    let race_invoice = insert_entry(
        &mut race_setup,
        "p8-customer",
        "receivable",
        "p8-race-invoice",
        "p8-race-journal",
        Decimal::from(100),
    )
    .await
    .unwrap();
    race_setup.commit().await.unwrap();
    // Compete through the real receipt root: each successful command must
    // create its document, dated child entries and allocation atomically.
    let race = |key: &'static str| {
        let pool = pool.clone();
        let actor = owner_id.clone();
        let period_id = period.id.clone();
        async move {
            crate::domain::payments::post_customer_receipt(
                &pool,
                &actor,
                crate::domain::payments::MoneyRequest {
                    idempotency_key: key.into(),
                    period_id,
                    party_id: "p8-customer".into(),
                    memo: None,
                    settlements: vec![SettlementInput {
                        method: "bank_transfer".into(),
                        amount: "80.00".into(),
                        terminal_reference: None,
                        cash_session_id: None,
                    }],
                    allocations: Some(vec![crate::domain::commerce::AllocationInput {
                        document_id: "p8-race-invoice".into(),
                        amount: "80.00".into(),
                    }]),
                },
            )
            .await
        }
    };
    let (race_a, race_b) = tokio::join!(race("p8-race-receipt-a"), race("p8-race-receipt-b"));
    assert_eq!(usize::from(race_a.is_ok()) + usize::from(race_b.is_ok()), 1);
    let race_open: Decimal =
        sqlx::query_scalar("SELECT open_amount FROM subledger_entries WHERE id=$1")
            .bind(&race_invoice)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(race_open, Decimal::from(20));

    let forbidden = get_authed(
        router.clone(),
        "/api/due-queue?entry_kind=payable",
        &cashier_session,
    )
    .await;
    assert_eq!(forbidden.status(), StatusCode::FORBIDDEN);
    let categories_forbidden =
        get_authed(router.clone(), "/api/expense-categories", &cashier_session).await;
    assert_eq!(categories_forbidden.status(), StatusCode::FORBIDDEN);
    let owner_due = json_body(
        get_authed(
            router,
            "/api/due-queue?entry_kind=receivable",
            &owner_session,
        )
        .await,
    )
    .await;
    assert!(
        owner_due
            .as_array()
            .unwrap()
            .iter()
            .any(|row| { row["document_id"] == "p8-invoice" && row["open_amount"] == "60.00" })
    );
}

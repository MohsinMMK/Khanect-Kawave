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
            job: None,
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

    let open_request = || OpenSessionRequest {
        idempotency_key: Some("phase8-open".into()),
        opening_cash: "100.00".into(),
        notes: Some("phase 8 real posting review".into()),
    };
    let session = open_session(&pool, &owner_id, open_request())
        .await
        .unwrap();
    // A retried open (lost response) returns the till it opened, not the
    // one-open-till refusal; the same key with other details is refused.
    let replayed = open_session(&pool, &owner_id, open_request())
        .await
        .unwrap();
    assert_eq!(replayed.id, session.id);
    let changed = open_session(
        &pool,
        &owner_id,
        OpenSessionRequest {
            opening_cash: "90.00".into(),
            ..open_request()
        },
    )
    .await
    .unwrap_err();
    assert_eq!(changed.code, "idempotency_mismatch");
    let unkeyed = open_session(
        &pool,
        &owner_id,
        OpenSessionRequest {
            idempotency_key: None,
            ..open_request()
        },
    )
    .await
    .unwrap_err();
    assert_eq!(unkeyed.status, StatusCode::CONFLICT);
    let open_keys: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM idempotency_keys
         WHERE request_key='phase8-open' AND document_id IS NULL AND journal_id IS NULL",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        open_keys, 1,
        "opening a till records its key with no document"
    );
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
            charges: None,
            service: None,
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
                options: None,
                note: None,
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
            charges: None,
            service: None,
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
                options: None,
                note: None,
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
    let replayed_after_close = open_session(&pool, &owner_id, open_request())
        .await
        .unwrap();
    assert_eq!(replayed_after_close.id, session.id);
    assert_eq!(replayed_after_close.status, "closed");
    let cashier_till = open_session(
        &pool,
        &cashier_id,
        OpenSessionRequest {
            idempotency_key: None,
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
                    commission_amount: None,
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

/// FU-11: list access allows attribution without granting till management.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn cash_shared_open_till_lists_preserve_cashier_handler_boundaries() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    for (username, role) in [("cashier", "cashier"), ("accountant", "accountant")] {
        create_user(
            &pool,
            &owner_id,
            CreateUserRequest {
                username: username.into(),
                password: "cash-test-password".into(),
                role: role.into(),
                job: None,
            },
        )
        .await
        .unwrap();
    }
    let cashier_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='cashier'")
        .fetch_one(&pool)
        .await
        .unwrap();
    for (id, actor, status) in [
        ("owner-open", &owner_id, "open"),
        ("owner-closed", &owner_id, "closed"),
        ("cashier-closed", &cashier_id, "closed"),
    ] {
        sqlx::query("INSERT INTO cash_sessions (id, opened_by_user_id, opening_cash, status) VALUES ($1,$2,0,$3)")
            .bind(id)
            .bind(actor)
            .bind(status)
            .execute(&pool)
            .await
            .unwrap();
    }
    let cashier = login(router.clone(), "cashier", "cash-test-password").await;
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    let accountant = login(router.clone(), "accountant", "cash-test-password").await;
    for (cookies, books) in [(&cashier, false), (&owner, true), (&accountant, true)] {
        let response = get_authed(router.clone(), "/api/operational-alerts", cookies).await;
        assert_eq!(response.status(), StatusCode::OK);
        let alerts = json_body(response).await;
        assert!(
            !alerts
                .as_array()
                .unwrap()
                .iter()
                .any(|alert| alert["id"] == "open-till"),
            "Home must not show Till is closed while the owner's till is open"
        );
        let response = get_authed(router.clone(), "/api/reports/operational/shifts", cookies).await;
        assert_eq!(response.status(), StatusCode::OK);
        let report = json_body(response).await;
        let rows = report["rows"].as_array().unwrap();
        let ids: Vec<&str> = rows.iter().map(|row| row["id"].as_str().unwrap()).collect();
        assert!(ids.contains(&"owner-open"));
        assert!(ids.contains(&"cashier-closed"));
        assert_eq!(ids.contains(&"owner-closed"), books);
        assert_eq!(ids.len(), if books { 3 } else { 2 });
        let open = rows.iter().find(|row| row["id"] == "owner-open").unwrap();
        assert!(open["expected_cash"].is_null());
        assert!(open["counted_cash"].is_null());
        assert!(open["variance"].is_null());
        for path in [
            "/api/cash-sessions",
            "/api/pos/bootstrap",
            "/api/pos/sell-bootstrap",
        ] {
            let response = get_authed(router.clone(), path, cookies).await;
            assert_eq!(response.status(), StatusCode::OK, "{path}");
            let body = json_body(response).await;
            let rows = if path == "/api/cash-sessions" {
                &body
            } else {
                &body["cash_sessions"]
            }
            .as_array()
            .unwrap();
            let ids: Vec<&str> = rows.iter().map(|row| row["id"].as_str().unwrap()).collect();
            assert!(ids.contains(&"owner-open"), "open till missing: {path}");
            if path == "/api/pos/sell-bootstrap" {
                assert_eq!(ids, ["owner-open"]);
            } else {
                assert!(ids.contains(&"cashier-closed"));
                assert_eq!(ids.contains(&"owner-closed"), books);
                assert_eq!(ids.len(), if books { 3 } else { 2 });
            }
            let open = rows.iter().find(|row| row["id"] == "owner-open").unwrap();
            assert!(open["counted_cash"].is_null());
            assert!(open["expected_cash"].is_null());
            assert!(open["variance_amount"].is_null());
            assert_eq!(open.as_object().unwrap().len(), 10);
        }
    }
    for suffix in ["", "/reconciliation"] {
        let response = get_authed(
            router.clone(),
            &format!("/api/cash-sessions/owner-open{suffix}"),
            &cashier,
        )
        .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
    for (suffix, body) in [
        (
            "movements",
            serde_json::json!({"idempotency_key":"cashier-other-move", "period_id":"unused", "kind":"in", "amount":"1.00"}),
        ),
        (
            "close",
            serde_json::json!({"idempotency_key":"cashier-other-close", "period_id":"unused", "counted_cash":"0.00"}),
        ),
    ] {
        let response = send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/cash-sessions/owner-open/{suffix}"),
                body,
                Some(&cashier),
                true,
            ),
        )
        .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
    for cookies in [&owner, &accountant] {
        let response = get_authed(router.clone(), "/api/cash-sessions/owner-open", cookies).await;
        assert_eq!(response.status(), StatusCode::OK);
    }
    let response = get_authed(
        router.clone(),
        "/api/cash-sessions/cashier-closed",
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);

    // A full history page must not push the shop's open till off the list.
    sqlx::query(
        "INSERT INTO cash_sessions (id, opened_by_user_id, opening_cash, status, opened_at)
         SELECT 'cash-history-' || sequence, $1, 0, 'closed', now() + interval '1 day'
         FROM generate_series(1, 101) AS sequence",
    )
    .bind(&cashier_id)
    .execute(&pool)
    .await
    .unwrap();
    let response = get_authed(router.clone(), "/api/cash-sessions", &cashier).await;
    assert_eq!(response.status(), StatusCode::OK);
    let body = json_body(response).await;
    let rows = body.as_array().unwrap();
    assert_eq!(rows.len(), 101);
    assert!(rows.iter().any(|row| row["id"] == "owner-open"));
    assert!(!rows.iter().any(|row| row["id"] == "owner-closed"));

    // Once the shared till closes, Home prompts every role and the cashier's
    // report must immediately stop exposing that other person's closed row.
    sqlx::query("UPDATE cash_sessions SET status='closed', closed_at=now() WHERE id='owner-open'")
        .execute(&pool)
        .await
        .unwrap();
    for cookies in [&cashier, &owner, &accountant] {
        let response = get_authed(router.clone(), "/api/operational-alerts", cookies).await;
        assert_eq!(response.status(), StatusCode::OK);
        let alerts = json_body(response).await;
        assert!(
            alerts
                .as_array()
                .unwrap()
                .iter()
                .any(|alert| { alert["id"] == "open-till" && alert["title"] == "Till is closed" })
        );
    }
    let response = get_authed(
        router,
        "/api/reports/operational/shifts?limit=100",
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let report = json_body(response).await;
    let rows = report["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 100);
    assert!(rows.iter().all(|row| row["opened_by"] == "cashier"));
    assert!(report["next_cursor"].as_str().is_some());
}

async fn wait_for_row_lock_waiters(pool: &sqlx::PgPool, expected: i64) {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
    loop {
        let waiting: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'",
        )
        .fetch_one(pool)
        .await
        .unwrap();
        if waiting >= expected {
            return;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "expected {expected} lock waiters, observed {waiting}"
        );
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
}

async fn hold_period(
    pool: &sqlx::PgPool,
    period_id: &str,
) -> sqlx::Transaction<'static, sqlx::Postgres> {
    let mut holder = pool.begin().await.unwrap();
    sqlx::query("SELECT 1 FROM accounting_periods WHERE id = $1 FOR UPDATE")
        .bind(period_id)
        .execute(&mut *holder)
        .await
        .unwrap();
    holder
}

async fn assert_till_unlocked(pool: &sqlx::PgPool, till_id: &str, step: &str) {
    let mut probe = pool.begin().await.unwrap();
    let locked = sqlx::query("SELECT id FROM cash_sessions WHERE id = $1 FOR UPDATE NOWAIT")
        .bind(till_id)
        .fetch_optional(&mut *probe)
        .await;
    assert!(
        locked.is_ok(),
        "{step} must not hold the till while it waits for the period: {locked:?}"
    );
    probe.rollback().await.unwrap();
}

async fn assert_card_clearing_unlocked(pool: &sqlx::PgPool, step: &str) {
    let mut probe = pool.begin().await.unwrap();
    let free: bool = sqlx::query_scalar(
        "SELECT pg_try_advisory_xact_lock(hashtext(current_schema()), hashtext('card_clearing'))",
    )
    .fetch_one(&mut *probe)
    .await
    .unwrap();
    assert!(
        free,
        "{step} must not hold card clearing while it waits for the period"
    );
    probe.rollback().await.unwrap();
}

/// Lock order for money postings: period, then card clearing, then till. Sales,
/// payments and returns already take them in that order; a till movement, a till
/// close, a card payout or a cancellation that took the till or card clearing first
/// could deadlock with them. While another transaction holds the period row, each of
/// those paths must wait on the period holding neither the till nor card clearing,
/// and then finish normally.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn money_postings_lock_the_period_before_till_and_card_clearing() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let period = create_period(
        &pool,
        &owner_id,
        PeriodWrite {
            name: "Lock order".into(),
            starts_on: NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
            ends_on: NaiveDate::from_ymd_opt(2026, 12, 31).unwrap(),
        },
    )
    .await
    .unwrap();
    let till = open_session(
        &pool,
        &owner_id,
        OpenSessionRequest {
            idempotency_key: None,
            opening_cash: "50.00".into(),
            notes: None,
        },
    )
    .await
    .unwrap();
    let service_id = "lock-order-service";
    sqlx::query(
        "INSERT INTO services (id,name,is_active,created_by_user_id)
         VALUES ($1,'Lock order service',TRUE,$2)",
    )
    .bind(service_id)
    .bind(&owner_id)
    .execute(&pool)
    .await
    .unwrap();
    let sale = |key: &str, settlements: Vec<SettlementInput>| SaleRequest {
        charges: None,
        service: None,
        customer_reference: None,
        customer_notes: None,
        idempotency_key: key.into(),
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
            options: None,
            note: None,
        }],
        settlements,
        due_on: None,
        payment_terms_days: None,
    };
    let card = |amount: &str, reference: &str| SettlementInput {
        method: "card_terminal".into(),
        amount: amount.into(),
        terminal_reference: Some(reference.into()),
        cash_session_id: None,
    };
    post_sale(
        &pool,
        &owner_id,
        true,
        sale(
            "lock-order-card-sale",
            vec![card("10.00", "lock-order-paid-out")],
        ),
    )
    .await
    .unwrap();
    let cancelled_sale = post_sale(
        &pool,
        &owner_id,
        true,
        sale(
            "lock-order-mixed-sale",
            vec![
                card("6.00", "lock-order-cancelled"),
                SettlementInput {
                    method: "cash".into(),
                    amount: "4.00".into(),
                    terminal_reference: None,
                    cash_session_id: Some(till.id.clone()),
                },
            ],
        ),
    )
    .await
    .unwrap();

    // Cash movement: period before till.
    let holder = hold_period(&pool, &period.id).await;
    let (move_pool, move_actor, move_till, move_period) = (
        pool.clone(),
        owner_id.clone(),
        till.id.clone(),
        period.id.clone(),
    );
    let movement = tokio::spawn(async move {
        move_cash(
            &move_pool,
            &move_actor,
            &move_till,
            MovementRequest {
                idempotency_key: "lock-order-move".into(),
                period_id: move_period,
                kind: "in".into(),
                amount: "1.00".into(),
                memo: None,
            },
        )
        .await
    });
    wait_for_row_lock_waiters(&pool, 1).await;
    assert_till_unlocked(&pool, &till.id, "cash movement").await;
    holder.commit().await.unwrap();
    movement.await.unwrap().unwrap();

    // Card payout: period before card clearing.
    let holder = hold_period(&pool, &period.id).await;
    let (payout_pool, payout_actor, payout_period) =
        (pool.clone(), owner_id.clone(), period.id.clone());
    let payout = tokio::spawn(async move {
        post_card_settlement(
            &payout_pool,
            &payout_actor,
            CardSettlementRequest {
                idempotency_key: "lock-order-payout".into(),
                period_id: payout_period,
                clearing_amount: "10.00".into(),
                fee_amount: "0.00".into(),
                bank_amount: "10.00".into(),
                terminal_reference: Some("lock-order-paid-out".into()),
                memo: None,
            },
        )
        .await
    });
    wait_for_row_lock_waiters(&pool, 1).await;
    assert_card_clearing_unlocked(&pool, "card payout").await;
    holder.commit().await.unwrap();
    payout.await.unwrap().unwrap();

    // Cancelling a card and till sale: period before card clearing and the till.
    let holder = hold_period(&pool, &period.id).await;
    let (reverse_pool, reverse_actor, reverse_period, reverse_id) = (
        pool.clone(),
        owner_id.clone(),
        period.id.clone(),
        cancelled_sale.id.clone(),
    );
    let reversal = tokio::spawn(async move {
        reverse_document(
            &reverse_pool,
            &reverse_actor,
            &reverse_id,
            ReverseRequest {
                idempotency_key: "lock-order-reverse".into(),
                period_id: reverse_period,
                memo: None,
            },
        )
        .await
    });
    wait_for_row_lock_waiters(&pool, 1).await;
    assert_card_clearing_unlocked(&pool, "cancellation").await;
    assert_till_unlocked(&pool, &till.id, "cancellation").await;
    holder.commit().await.unwrap();
    reversal.await.unwrap().unwrap();

    // Till close: period before till; the period itself is still checked after the till.
    let holder = hold_period(&pool, &period.id).await;
    let (close_pool, close_actor, close_till, close_period) = (
        pool.clone(),
        owner_id.clone(),
        till.id.clone(),
        period.id.clone(),
    );
    let close = tokio::spawn(async move {
        close_session(
            &close_pool,
            &close_actor,
            &close_till,
            CloseSessionRequest {
                idempotency_key: "lock-order-close".into(),
                period_id: close_period,
                counted_cash: "51.00".into(),
                notes: None,
            },
        )
        .await
    });
    wait_for_row_lock_waiters(&pool, 1).await;
    assert_till_unlocked(&pool, &till.id, "till close").await;
    holder.commit().await.unwrap();
    let closed = close.await.unwrap().unwrap();
    assert_eq!(closed.status, "closed");
    assert_eq!(closed.variance_amount.as_deref(), Some("0.00"));

    // The checks keep their order: a closed till still answers before the period.
    let closed_till = close_session(
        &pool,
        &owner_id,
        &till.id,
        CloseSessionRequest {
            idempotency_key: "lock-order-close-again".into(),
            period_id: "no-such-period".into(),
            counted_cash: "0.00".into(),
            notes: None,
        },
    )
    .await
    .unwrap_err();
    assert_eq!(closed_till.message, "This till is already closed.");
}

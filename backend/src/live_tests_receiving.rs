use rust_decimal::Decimal;

use crate::bootstrap_owner;
use crate::domain::catalog_units::{ConfigureVariantUnitRequest, configure_variant_unit};
use crate::domain::commerce::{AccessoryIntake, IdentifierInput, SettlementInput};
use crate::domain::purchase::{PurchaseRequest, post_purchase};
use crate::domain::purchase_orders::{
    PurchaseOrderCreate, PurchaseOrderLineWrite, PurchaseOrderReceiptDeviceInput,
    PurchaseOrderReceiptLineInput, PurchaseOrderReceiptRequest, PurchaseOrderTransition,
    cancel_purchase_order, confirm_purchase_order, create_purchase_order, receive_purchase_order,
};
use crate::domain::returns::{PurchaseReturnRequest, SaleReturnAccessory, post_purchase_return};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::test_support::{LIVE_DB, OwnedTestPostgres, wait_until_ready};

fn receipt_request(
    key: &str,
    version: i32,
    period_id: &str,
    quantity_line_id: &str,
    quantity: &str,
    serialized: Option<(&str, &str)>,
    total: &str,
) -> PurchaseOrderReceiptRequest {
    let mut lines = vec![PurchaseOrderReceiptLineInput {
        order_line_id: quantity_line_id.into(),
        quantity: quantity.into(),
        devices: None,
        supplier_lot_code: None,
        expiry_date: None,
    }];
    if let Some((line_id, imei)) = serialized {
        lines.push(PurchaseOrderReceiptLineInput {
            order_line_id: line_id.into(),
            quantity: "1".into(),
            devices: Some(vec![PurchaseOrderReceiptDeviceInput {
                condition: "new".into(),
                identifiers: vec![IdentifierInput {
                    identifier_type: "imei".into(),
                    value: imei.into(),
                    manufacturer_scope: None,
                }],
            }]),
            supplier_lot_code: None,
            expiry_date: None,
        });
    }
    PurchaseOrderReceiptRequest {
        idempotency_key: key.into(),
        expected_version: version,
        period_id: period_id.into(),
        memo: Some("warehouse receipt".into()),
        lines,
        settlements: vec![SettlementInput {
            method: "on_account".into(),
            amount: total.into(),
            terminal_reference: None,
            cash_session_id: None,
        }],
    }
}

async fn posting_side_effects(pool: &sqlx::PgPool) -> (i64, i64, i64, i64, i64) {
    sqlx::query_as(
        "SELECT
            (SELECT COUNT(*) FROM purchase_order_receipts),
            (SELECT COUNT(*) FROM documents),
            (SELECT COUNT(*) FROM journals),
            (SELECT COUNT(*) FROM stock_cost_events),
            (SELECT COUNT(*) FROM idempotency_keys)",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn confirmed_order(
    pool: &sqlx::PgPool,
    actor_id: &str,
    key: &str,
    quantity: &str,
    include_serialized: bool,
) -> crate::domain::purchase_orders::PurchaseOrderView {
    let mut lines = vec![PurchaseOrderLineWrite {
        id: None,
        variant_id: "receipt-quantity".into(),
        quantity: quantity.into(),
        unit_cost: "4.00".into(),
        pack_version_id: None,
    }];
    if include_serialized {
        lines.push(PurchaseOrderLineWrite {
            id: None,
            variant_id: "receipt-serialized".into(),
            quantity: "2".into(),
            unit_cost: "10.00".into(),
            pack_version_id: None,
        });
    }
    let draft = create_purchase_order(
        pool,
        actor_id,
        PurchaseOrderCreate {
            idempotency_key: key.into(),
            supplier_id: "receipt-supplier".into(),
            supplier_reference: None,
            memo: Some("authoritative order".into()),
            lines,
        },
    )
    .await
    .unwrap();
    confirm_purchase_order(
        pool,
        actor_id,
        &draft.id,
        PurchaseOrderTransition {
            expected_version: draft.version,
        },
    )
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn purchase_order_partial_receiving_is_atomic_idempotent_and_concurrency_safe() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "receipt_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'receipt_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (
            id, name, starts_on, ends_on, status, closed_at, closed_by_user_id,
            created_by_user_id
         ) VALUES
            ('receipt-open-period', 'Receipt open', '1900-01-01','2200-12-31', 'open', NULL, NULL,
             (SELECT id FROM users WHERE username = 'receipt_owner')),
            ('receipt-closed-period', 'Receipt closed', '2026-08-01', '2026-08-31', 'closed', now(),
             (SELECT id FROM users WHERE username = 'receipt_owner'),
             (SELECT id FROM users WHERE username = 'receipt_owner'));
         INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('receipt-supplier', 'Receipt Supplier', FALSE, TRUE, TRUE);
         INSERT INTO products (id, name, is_active)
         VALUES ('receipt-product', 'Receipt Product', TRUE);
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default,
             required_identifier_kind, is_active
         ) VALUES
            ('receipt-quantity', 'receipt-product', 'RQ-1', 'Receipt Quantity',
             'quantity', 'new', NULL, TRUE),
            ('receipt-serialized', 'receipt-product', 'RS-1', 'Receipt Serialized',
             'serialized', 'new', 'imei', TRUE);",
    )
    .execute(&pool)
    .await
    .unwrap();

    let confirmed = confirmed_order(&pool, &actor_id, "receipt-order-main", "5", true).await;
    let quantity_line_id = confirmed.lines[0].id.clone();
    let serialized_line_id = confirmed.lines[1].id.clone();
    let first = receive_purchase_order(
        &pool,
        &actor_id,
        &confirmed.id,
        receipt_request(
            "receipt-main-1",
            confirmed.version,
            "receipt-open-period",
            &quantity_line_id,
            "2",
            Some((&serialized_line_id, "123456789012345")),
            "18.00",
        ),
    )
    .await
    .expect("first partial receipt");
    assert_eq!(first.order.receipt_status, "partially_received");
    assert_eq!(first.order.lines[0].remaining_quantity, "3.0000");
    assert_eq!(first.document.original_on_account, "18.00");
    assert_eq!(
        first.document.lines[0].identity.product_name.as_deref(),
        Some("Receipt Product")
    );
    assert_eq!(
        first.document.lines[0].identity.imeis,
        vec!["123456789012345"]
    );

    let replay = receive_purchase_order(
        &pool,
        &actor_id,
        &confirmed.id,
        receipt_request(
            "receipt-main-1",
            confirmed.version,
            "receipt-open-period",
            &quantity_line_id,
            "2",
            Some((&serialized_line_id, "123456789012345")),
            "18.00",
        ),
    )
    .await
    .expect("identical replay");
    assert_eq!(replay.receipt_id, first.receipt_id);
    let mismatch = receive_purchase_order(
        &pool,
        &actor_id,
        &confirmed.id,
        receipt_request(
            "receipt-main-1",
            confirmed.version,
            "receipt-open-period",
            &quantity_line_id,
            "1",
            None,
            "4.00",
        ),
    )
    .await
    .unwrap_err();
    assert_eq!(mismatch.code, "idempotency_mismatch");

    let stable_effects = posting_side_effects(&pool).await;
    for (key, period, quantity, serialized, expected_code) in [
        ("receipt-over", "receipt-open-period", "4", None, "conflict"),
        (
            "receipt-closed",
            "receipt-closed-period",
            "3",
            Some((&serialized_line_id[..], "223456789012345")),
            "period_closed",
        ),
        // The phone from the first receipt is still in stock.
        (
            "receipt-duplicate-imei",
            "receipt-open-period",
            "3",
            Some((&serialized_line_id[..], "123456789012345")),
            "validation_failed",
        ),
    ] {
        let result = receive_purchase_order(
            &pool,
            &actor_id,
            &confirmed.id,
            receipt_request(
                key,
                first.order.version,
                period,
                &quantity_line_id,
                quantity,
                serialized,
                if quantity == "4" { "16.00" } else { "22.00" },
            ),
        )
        .await
        .unwrap_err();
        assert_eq!(result.code, expected_code);
        assert_eq!(posting_side_effects(&pool).await, stable_effects);
    }

    sqlx::query("UPDATE parties SET is_active = FALSE WHERE id = 'receipt-supplier'")
        .execute(&pool)
        .await
        .unwrap();
    let inactive = receive_purchase_order(
        &pool,
        &actor_id,
        &confirmed.id,
        receipt_request(
            "receipt-inactive",
            first.order.version,
            "receipt-open-period",
            &quantity_line_id,
            "3",
            Some((&serialized_line_id, "223456789012345")),
            "22.00",
        ),
    )
    .await
    .unwrap_err();
    assert_eq!(inactive.message, "This customer or supplier is archived.");
    assert_eq!(posting_side_effects(&pool).await, stable_effects);
    sqlx::query("UPDATE parties SET is_active = TRUE WHERE id = 'receipt-supplier'")
        .execute(&pool)
        .await
        .unwrap();

    sqlx::raw_sql(
        "CREATE FUNCTION reject_receipt_audit() RETURNS TRIGGER AS $$
         BEGIN
           IF NEW.action = 'purchase_order.receive' THEN
             RAISE EXCEPTION 'forced receipt audit failure';
           END IF;
           RETURN NEW;
         END; $$ LANGUAGE plpgsql;
         CREATE TRIGGER reject_receipt_audit
         BEFORE INSERT ON audit_events FOR EACH ROW
         EXECUTE FUNCTION reject_receipt_audit();",
    )
    .execute(&pool)
    .await
    .unwrap();
    let audit_failure = receive_purchase_order(
        &pool,
        &actor_id,
        &confirmed.id,
        receipt_request(
            "receipt-audit-failure",
            first.order.version,
            "receipt-open-period",
            &quantity_line_id,
            "3",
            Some((&serialized_line_id, "223456789012345")),
            "22.00",
        ),
    )
    .await;
    assert!(audit_failure.is_err());
    assert_eq!(posting_side_effects(&pool).await, stable_effects);
    sqlx::raw_sql(
        "DROP TRIGGER reject_receipt_audit ON audit_events;
         DROP FUNCTION reject_receipt_audit();",
    )
    .execute(&pool)
    .await
    .unwrap();

    let second = receive_purchase_order(
        &pool,
        &actor_id,
        &confirmed.id,
        receipt_request(
            "receipt-main-2",
            first.order.version,
            "receipt-open-period",
            &quantity_line_id,
            "3",
            Some((&serialized_line_id, "223456789012345")),
            "22.00",
        ),
    )
    .await
    .expect("full receipt");
    assert_eq!(second.order.receipt_status, "fully_received");
    assert!(
        second
            .order
            .lines
            .iter()
            .all(|line| line.remaining_quantity == "0.0000")
    );
    let cancel = cancel_purchase_order(
        &pool,
        &actor_id,
        &confirmed.id,
        PurchaseOrderTransition {
            expected_version: second.order.version,
        },
    )
    .await
    .unwrap_err();
    assert!(
        cancel
            .message
            .contains("cannot be cancelled after goods were received")
    );
    let reverse = reverse_document(
        &pool,
        &actor_id,
        &second.document.id,
        ReverseRequest {
            idempotency_key: "receipt-reversal-block".into(),
            period_id: "receipt-open-period".into(),
            memo: None,
        },
    )
    .await
    .unwrap_err();
    assert!(
        reverse
            .message
            .contains("came from a purchase order receipt")
    );

    let supplier_return_request = PurchaseReturnRequest {
        idempotency_key: "receipt-supplier-return-1".into(),
        period_id: "receipt-open-period".into(),
        original_purchase_id: first.document.id.clone(),
        memo: Some("Return one received quantity without reopening the order".into()),
        devices: None,
        accessories: Some(vec![SaleReturnAccessory {
            variant_id: "receipt-quantity".into(),
            quantity: "1".into(),
            options_key: None,
        }]),
        settlements: vec![SettlementInput {
            method: "on_account".into(),
            amount: "4.00".into(),
            terminal_reference: None,
            cash_session_id: None,
        }],
    };
    let supplier_return = post_purchase_return(&pool, &actor_id, supplier_return_request.clone())
        .await
        .expect("supplier return from linked purchase receipt");
    assert_eq!(supplier_return.doc_type, "purchase_return");
    assert_eq!(
        supplier_return.originating_document_id.as_deref(),
        Some(first.document.id.as_str())
    );
    let return_replay = post_purchase_return(&pool, &actor_id, supplier_return_request)
        .await
        .expect("supplier return idempotent replay");
    assert_eq!(return_replay.id, supplier_return.id);
    let order_after_return =
        crate::domain::purchase_orders::get_purchase_order(&pool, &confirmed.id)
            .await
            .unwrap();
    assert_eq!(order_after_return.receipt_status, "fully_received");
    assert!(
        order_after_return
            .lines
            .iter()
            .all(|line| line.remaining_quantity == "0.0000")
    );
    let return_side_effects = posting_side_effects(&pool).await;
    let over_return = post_purchase_return(
        &pool,
        &actor_id,
        PurchaseReturnRequest {
            idempotency_key: "receipt-supplier-return-over".into(),
            period_id: "receipt-open-period".into(),
            original_purchase_id: first.document.id.clone(),
            memo: None,
            devices: None,
            accessories: Some(vec![SaleReturnAccessory {
                variant_id: "receipt-quantity".into(),
                quantity: "2".into(),
                options_key: None,
            }]),
            settlements: vec![SettlementInput {
                method: "on_account".into(),
                amount: "8.00".into(),
                terminal_reference: None,
                cash_session_id: None,
            }],
        },
    )
    .await
    .unwrap_err();
    assert_eq!(over_return.code, "conflict");
    assert_eq!(posting_side_effects(&pool).await, return_side_effects);

    let concurrent_order =
        confirmed_order(&pool, &actor_id, "receipt-order-concurrent", "1", false).await;
    let request_a = receipt_request(
        "receipt-concurrent-a",
        concurrent_order.version,
        "receipt-open-period",
        &concurrent_order.lines[0].id,
        "1",
        None,
        "4.00",
    );
    let request_b = receipt_request(
        "receipt-concurrent-b",
        concurrent_order.version,
        "receipt-open-period",
        &concurrent_order.lines[0].id,
        "1",
        None,
        "4.00",
    );
    let (result_a, result_b) = tokio::join!(
        receive_purchase_order(&pool, &actor_id, &concurrent_order.id, request_a),
        receive_purchase_order(&pool, &actor_id, &concurrent_order.id, request_b)
    );
    assert_ne!(result_a.is_ok(), result_b.is_ok());
    assert_eq!(
        result_a.or(result_b).unwrap().order.receipt_status,
        "fully_received"
    );

    let legacy_drift_order =
        confirmed_order(&pool, &actor_id, "receipt-order-legacy-drift", "1", false).await;
    sqlx::query(
        "ALTER TABLE purchase_order_lines
         DISABLE TRIGGER purchase_order_lines_confirmed_immutable",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "UPDATE purchase_order_lines
         SET base_unit_id_snapshot = NULL,
             base_unit_symbol_snapshot = 'retired-unit'
         WHERE id = $1",
    )
    .bind(&legacy_drift_order.lines[0].id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "ALTER TABLE purchase_order_lines
         ENABLE TRIGGER purchase_order_lines_confirmed_immutable",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::raw_sql(
        "INSERT INTO catalog_base_units (id, name, symbol)
         VALUES ('receipt-legacy-unit', 'Legacy drift unit', 'ldu');
         ALTER TABLE variants DISABLE TRIGGER variants_base_unit_assignment_guard;
         UPDATE variants SET base_unit_id = 'receipt-legacy-unit'
         WHERE id = 'receipt-quantity';
         ALTER TABLE variants ENABLE TRIGGER variants_base_unit_assignment_guard;",
    )
    .execute(&pool)
    .await
    .unwrap();
    let drift_effects = posting_side_effects(&pool).await;
    let legacy_drift = receive_purchase_order(
        &pool,
        &actor_id,
        &legacy_drift_order.id,
        receipt_request(
            "receipt-legacy-drift",
            legacy_drift_order.version,
            "receipt-open-period",
            &legacy_drift_order.lines[0].id,
            "1",
            None,
            "4.00",
        ),
    )
    .await
    .expect_err("legacy semantic drift must reject receipt posting");
    assert_eq!(legacy_drift.code, "conflict");
    assert!(
        legacy_drift
            .message
            .contains("changed since the order was confirmed")
    );
    assert_eq!(posting_side_effects(&pool).await, drift_effects);
    sqlx::raw_sql(
        "ALTER TABLE variants DISABLE TRIGGER variants_base_unit_assignment_guard;
         UPDATE variants SET base_unit_id = NULL WHERE id = 'receipt-quantity';
         ALTER TABLE variants ENABLE TRIGGER variants_base_unit_assignment_guard;",
    )
    .execute(&pool)
    .await
    .unwrap();

    let current_location_id: String =
        sqlx::query_scalar("SELECT current_location_id FROM shop_settings LIMIT 1")
            .fetch_one(&pool)
            .await
            .unwrap();
    let global_quantity: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity), 0) FROM stock_cost_events
         WHERE variant_id = 'receipt-quantity' AND device_id IS NULL",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let location_quantity: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity), 0) FROM stock_cost_events
         WHERE variant_id = 'receipt-quantity' AND device_id IS NULL AND location_id = $1",
    )
    .bind(current_location_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let device_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM devices
         WHERE variant_id = 'receipt-serialized' AND status = 'available'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(global_quantity, Decimal::from(5));
    assert_eq!(location_quantity, global_quantity);
    assert_eq!(device_count, 2);
    let receipt_audits: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events WHERE action = 'purchase_order.receive'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(receipt_audits, 3);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn legacy_po_receipt_keeps_null_precision_after_first_whole_configuration() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "legacy_po_owner", "correct-horse-battery")
        .await
        .unwrap();
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'legacy_po_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::query(
        "INSERT INTO accounting_periods (id, name, starts_on, ends_on, status, created_by_user_id)
         VALUES ('legacy-po-period', 'Legacy PO', '1900-01-01','2200-12-31', 'open', $1)",
    )
    .bind(&actor_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('legacy-po-supplier', 'Legacy PO supplier', FALSE, TRUE, TRUE);
         INSERT INTO products (id, name, is_active) VALUES ('legacy-po-product', 'Legacy PO product', TRUE);
         INSERT INTO catalog_base_units (id, name, symbol) VALUES ('legacy-po-unit', 'Piece', 'pc');
         INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default, base_unit_id, is_active)
         VALUES ('legacy-po-variant', 'legacy-po-product', 'LEG-PO', 'Legacy PO variant', 'quantity', 'new', 'legacy-po-unit', TRUE);",
    )
    .execute(&pool)
    .await
    .unwrap();
    let draft = create_purchase_order(
        &pool,
        &actor_id,
        PurchaseOrderCreate {
            idempotency_key: "legacy-po-order".into(),
            supplier_id: "legacy-po-supplier".into(),
            supplier_reference: None,
            memo: None,
            lines: vec![PurchaseOrderLineWrite {
                id: None,
                variant_id: "legacy-po-variant".into(),
                quantity: "1.5".into(),
                unit_cost: "4.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .unwrap();
    let confirmed = confirm_purchase_order(
        &pool,
        &actor_id,
        &draft.id,
        PurchaseOrderTransition {
            expected_version: draft.version,
        },
    )
    .await
    .unwrap();
    configure_variant_unit(
        &pool,
        &actor_id,
        "legacy-po-variant",
        ConfigureVariantUnitRequest {
            idempotency_key: "legacy-po-whole".into(),
            expected_version: 0,
            base_unit_id: "legacy-po-unit".into(),
            stock_precision_class: "whole".into(),
        },
    )
    .await
    .unwrap();
    let line_id = confirmed.lines[0].id.clone();
    let first = receive_purchase_order(
        &pool,
        &actor_id,
        &confirmed.id,
        receipt_request(
            "legacy-po-receipt-1",
            confirmed.version,
            "legacy-po-period",
            &line_id,
            "1",
            None,
            "4.00",
        ),
    )
    .await
    .unwrap();
    let final_receipt = receive_purchase_order(
        &pool,
        &actor_id,
        &confirmed.id,
        receipt_request(
            "legacy-po-receipt-2",
            first.order.version,
            "legacy-po-period",
            &line_id,
            "0.5",
            None,
            "2.00",
        ),
    )
    .await
    .unwrap();
    assert_eq!(final_receipt.order.receipt_status, "fully_received");
    let direct = post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "legacy-po-direct-fraction".into(),
            period_id: "legacy-po-period".into(),
            party_id: "legacy-po-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "legacy-po-variant".into(),
                quantity: "0.5".into(),
                unit_cost: "4.00".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: vec![SettlementInput {
                method: "on_account".into(),
                amount: "2.00".into(),
                terminal_reference: None,
                cash_session_id: None,
            }],
        },
    )
    .await
    .unwrap_err();
    assert_eq!(direct.code, "validation_failed");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn three_decimal_shop_receives_a_legacy_order_line() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "kwd_po_owner", "correct-horse-battery")
        .await
        .unwrap();
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'kwd_po_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    // The scale trigger aligns every money column to three places.
    sqlx::query(
        "UPDATE shop_settings SET country_code = 'KW', time_zone = 'Asia/Kuwait',
                base_currency = 'KWD', money_scale = 3 WHERE id = 1",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO accounting_periods (id, name, starts_on, ends_on, status, created_by_user_id)
         VALUES ('kwd-po-period', 'KWD PO', '1900-01-01','2200-12-31', 'open', $1)",
    )
    .bind(&actor_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('kwd-po-supplier', 'KWD PO supplier', FALSE, TRUE, TRUE);
         INSERT INTO products (id, name, is_active) VALUES ('kwd-po-product', 'KWD PO product', TRUE);
         INSERT INTO catalog_base_units (id, name, symbol) VALUES ('kwd-po-unit', 'Piece', 'pc');
         INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default, base_unit_id, is_active)
         VALUES ('kwd-po-variant', 'kwd-po-product', 'KWD-PO', 'KWD PO variant', 'quantity', 'new', 'kwd-po-unit', TRUE);",
    )
    .execute(&pool)
    .await
    .unwrap();
    crate::money::with_book(crate::money::Book::new("KWD", 3), async {
        let draft = create_purchase_order(
            &pool,
            &actor_id,
            PurchaseOrderCreate {
                idempotency_key: "kwd-po-order".into(),
                supplier_id: "kwd-po-supplier".into(),
                supplier_reference: None,
                memo: None,
                lines: vec![PurchaseOrderLineWrite {
                    id: None,
                    variant_id: "kwd-po-variant".into(),
                    quantity: "2".into(),
                    unit_cost: "1.234".into(),
                    pack_version_id: None,
                }],
            },
        )
        .await
        .unwrap();
        let confirmed = confirm_purchase_order(
            &pool,
            &actor_id,
            &draft.id,
            PurchaseOrderTransition {
                expected_version: draft.version,
            },
        )
        .await
        .unwrap();
        // Configuring the unit after confirming leaves a legacy line, which
        // receives through the stored order amount at the shop's scale.
        configure_variant_unit(
            &pool,
            &actor_id,
            "kwd-po-variant",
            ConfigureVariantUnitRequest {
                idempotency_key: "kwd-po-whole".into(),
                expected_version: 0,
                base_unit_id: "kwd-po-unit".into(),
                stock_precision_class: "whole".into(),
            },
        )
        .await
        .unwrap();
        let received = receive_purchase_order(
            &pool,
            &actor_id,
            &confirmed.id,
            receipt_request(
                "kwd-po-receipt",
                confirmed.version,
                "kwd-po-period",
                &confirmed.lines[0].id,
                "2",
                None,
                "2.468",
            ),
        )
        .await
        .unwrap();
        assert_eq!(received.order.receipt_status, "fully_received");
        let posted: Decimal = sqlx::query_scalar("SELECT SUM(debit_amount) FROM journal_lines")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(posted, Decimal::new(2468, 3));
    })
    .await;
}

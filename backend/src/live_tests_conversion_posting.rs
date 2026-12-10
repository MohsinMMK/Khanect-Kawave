use crate::bootstrap_owner;
use crate::db::DatabaseState;
use crate::domain::catalog_units::{
    ConfigureVariantUnitRequest, CreatePackRequest, RevisePackRequest, configure_variant_unit,
    create_pack, revise_pack,
};
use crate::domain::commerce::{AccessoryIntake, SettlementInput};
use crate::domain::opening::{OpeningRequest, post_opening};
use crate::domain::posting::JournalLineInput;
use crate::domain::purchase::{PurchaseRequest, post_purchase};
use crate::domain::returns::{
    PurchaseReturnRequest, SaleReturnAccessory, SaleReturnRequest, post_purchase_return,
    post_sale_return,
};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale, post_sale_tx};
use crate::domain::users::{CreateUserRequest, create_user};
use crate::test_support::{LIVE_DB, OwnedTestPostgres, wait_until_ready};
use crate::{AppState, app};

fn on_account(amount: &str) -> Vec<SettlementInput> {
    vec![SettlementInput {
        method: "on_account".into(),
        amount: amount.into(),
        terminal_reference: None,
        cash_session_id: None,
    }]
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn purchase_and_opening_snapshot_pack_conversions_exactly() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let router = app(AppState::for_tests(DatabaseState::Configured(pool.clone())));
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "conv_owner", "owner-password-1")
        .await
        .expect("owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='conv_owner'")
        .fetch_one(&pool)
        .await
        .expect("owner id");
    let capital_id: String =
        sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose='capital'")
            .fetch_one(&pool)
            .await
            .expect("capital");

    sqlx::raw_sql(
        "INSERT INTO accounting_periods (
             id,name,starts_on,ends_on,status,created_by_user_id
         ) VALUES ('conv-period','Conversion period','1900-01-01','2200-12-31','open',
                   (SELECT id FROM users WHERE username='conv_owner'));
         INSERT INTO parties (id,display_name,is_customer,is_supplier,is_active)
         VALUES ('conv-supplier','Conversion Supplier',FALSE,TRUE,TRUE),
                ('conv-customer','Conversion Customer',TRUE,FALSE,TRUE);
         INSERT INTO catalog_base_units (id,name,symbol,is_active)
         VALUES ('conv-each','Each','ea',TRUE);
         INSERT INTO products (id,name,is_active)
         VALUES ('conv-product','Conversion Product',TRUE);
         INSERT INTO variants (
             id,product_id,sku,name,tracking_mode,condition_default,
             required_identifier_kind,is_active,base_unit_id
         ) VALUES ('conv-variant','conv-product','CONV-1','Conversion Item',
                   'quantity','new',NULL,TRUE,'conv-each'),
                  ('legacy-sale-variant','conv-product','LEGACY-SALE','Legacy Sale Item',
                   'quantity','new',NULL,TRUE,'conv-each'),
                  ('legacy-purchase-variant','conv-product','LEGACY-PURCHASE','Legacy Purchase Item',
                   'quantity','new',NULL,TRUE,'conv-each');",
    )
    .execute(&pool)
    .await
    .expect("conversion fixtures");

    // Simulate legacy snapshots only in this owned fixture; modern sale/return
    // snapshots remain untouched. Verify repeated half-cent previews vs posting.
    for mode in ["legacy", "modern", "allocated_identity"] {
        let variant_id = format!("parity-{mode}");
        sqlx::query("INSERT INTO variants (id,product_id,sku,name,tracking_mode,condition_default) VALUES ($1,'conv-product',$1,$1,'quantity','new')")
            .bind(&variant_id).execute(&pool).await.unwrap();
        post_opening(
            &pool,
            &actor_id,
            OpeningRequest {
                idempotency_key: format!("parity-opening-{mode}"),
                period_id: "conv-period".into(),
                memo: None,
                devices: None,
                accessories: Some(vec![AccessoryIntake {
                    variant_id: variant_id.clone(),
                    quantity: "3".into(),
                    unit_cost: "0.01".into(),
                    pack_version_id: None,
                    supplier_lot_code: None,
                    expiry_date: None,
                    supplier_id: None,
                }]),
                lines: vec![JournalLineInput {
                    account_id: capital_id.clone(),
                    debit: "0.00".into(),
                    credit: "0.03".into(),
                    party_id: None,
                    memo: None,
                }],
            },
        )
        .await
        .unwrap();
        // Build legacy line facts inside the normal financial posting transaction,
        // before its deferred seal. Published modern documents are never rewritten.
        let request = SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: format!("parity-sale-{mode}"),
            period_id: "conv-period".into(),
            party_id: Some("conv-customer".into()),
            memo: None,
            discount_amount: None,
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some(variant_id.clone()),
                service_id: None,
                quantity: Some("3".into()),
                unit_price: "0.01".into(),
                pack_version_id: None,
                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements: on_account("0.03"),
            due_on: None,
            payment_terms_days: None,
        };
        let hash = crate::domain::ledger::hash_payload(&serde_json::to_value(&request).unwrap());
        let mut tx = pool.begin().await.unwrap();
        assert!(
            crate::domain::ledger::lock_idempotency(
                &mut tx,
                &actor_id,
                &request.idempotency_key,
                &hash,
            )
            .await
            .unwrap()
            .is_none()
        );
        crate::domain::transaction_date::admit_today(&mut tx, &actor_id)
            .await
            .unwrap();
        let sale = post_sale_tx(
            &mut tx,
            &actor_id,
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
        if mode != "modern" {
            sqlx::query("UPDATE document_lines SET pricing_snapshot=NULL, identity_snapshot=jsonb_build_object('allocated_entitlement', $2::boolean) WHERE document_id=$1")
                .bind(&sale.id).bind(mode == "allocated_identity").execute(&mut *tx).await.unwrap();
        }
        tx.commit().await.unwrap();
        let sale = crate::domain::ledger::load_document_pool(&pool, &sale.id)
            .await
            .unwrap();
        let sealed: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM document_render_snapshots WHERE document_id=$1)",
        )
        .bind(&sale.id)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert!(
            sealed,
            "fixture must commit through the normal deferred seal"
        );
        let original: Vec<serde_json::Value> = sqlx::query_scalar(
            "SELECT to_jsonb(dl) FROM document_lines dl WHERE document_id=$1 ORDER BY line_no",
        )
        .bind(&sale.id)
        .fetch_all(&pool)
        .await
        .unwrap();
        for index in 0..2 {
            let accessories = vec![SaleReturnAccessory {
                variant_id: variant_id.clone(),
                quantity: "0.5".into(),
                options_key: None,
            }];
            let preview = crate::domain::returns::preview_sale_return(
                &pool,
                crate::domain::returns::SaleReturnPreviewRequest {
                    original_sale_id: sale.id.clone(),
                    devices: vec![],
                    services: vec![],
                    accessories: accessories.clone(),
                },
            )
            .await
            .unwrap();
            let expected = if index == 0 || mode == "legacy" {
                "0.01"
            } else {
                "0.00"
            };
            assert_eq!(preview.gross, expected, "{mode} movement {index}");
            assert_eq!(preview.net, expected);
            let returned = post_sale_return(
                &pool,
                &actor_id,
                SaleReturnRequest {
                    idempotency_key: format!("parity-return-{mode}-{index}"),
                    period_id: "conv-period".into(),
                    original_sale_id: sale.id.clone(),
                    memo: None,
                    devices: None,
                    services: None,
                    accessories: Some(accessories),
                    settlements: if expected == "0.00" {
                        vec![]
                    } else {
                        on_account(expected)
                    },
                },
            )
            .await
            .unwrap();
            assert_eq!(returned.lines[0].line_amount, preview.gross);
        }
        let after: Vec<serde_json::Value> = sqlx::query_scalar(
            "SELECT to_jsonb(dl) FROM document_lines dl WHERE document_id=$1 ORDER BY line_no",
        )
        .bind(&sale.id)
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(original, after);
    }

    let legacy_sale_opening = post_opening(
        &pool,
        &actor_id,
        OpeningRequest {
            idempotency_key: "legacy-sale-opening".into(),
            period_id: "conv-period".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "legacy-sale-variant".into(),
                quantity: "1.5".into(),
                unit_cost: "10.00".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            lines: vec![JournalLineInput {
                account_id: capital_id.clone(),
                debit: "0.00".into(),
                credit: "15.00".into(),
                party_id: None,
                memo: Some("legacy fractional opening".into()),
            }],
        },
    )
    .await
    .expect("legacy fractional opening");
    assert!(
        legacy_sale_opening.lines[0]
            .identity
            .stock_precision_class
            .is_none()
    );

    let legacy_purchase = post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "legacy-fractional-purchase".into(),
            period_id: "conv-period".into(),
            party_id: "conv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "legacy-purchase-variant".into(),
                quantity: "1.5".into(),
                unit_cost: "10.00".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: on_account("15.00"),
        },
    )
    .await
    .expect("legacy fractional purchase");
    assert!(
        legacy_purchase.lines[0]
            .identity
            .stock_precision_class
            .is_none()
    );

    // Unpacked measured intake rounds 1.5 × 0.01 to two cents. Three
    // half-unit cash refunds must exhaust that persisted amount, not mint cents.
    for (suffix, quantity, amounts) in [
        ("thirds", "1.5", vec!["0.01", "0.01", "0.00"]),
        ("halves", "1", vec!["0.01", "0.00"]),
    ] {
        let variant_id = format!("fractional-{suffix}");
        sqlx::query("INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default) VALUES ($1, 'conv-product', $1, $1, 'quantity', 'new')")
            .bind(&variant_id).execute(&pool).await.unwrap();
        let purchase = post_purchase(
            &pool,
            &actor_id,
            PurchaseRequest {
                idempotency_key: format!("fractional-{suffix}"),
                period_id: "conv-period".into(),
                party_id: "conv-supplier".into(),
                source: "supplier".into(),
                memo: None,
                devices: None,
                accessories: Some(vec![AccessoryIntake {
                    variant_id: variant_id.clone(),
                    quantity: quantity.into(),
                    unit_cost: "0.01".into(),
                    pack_version_id: None,
                    supplier_lot_code: None,
                    expiry_date: None,
                    supplier_id: None,
                }]),
                settlements: on_account(if suffix == "thirds" { "0.02" } else { "0.01" }),
            },
        )
        .await
        .expect("fractional purchase");
        let original: serde_json::Value =
            sqlx::query_scalar("SELECT to_jsonb(d) FROM documents d WHERE id = $1")
                .bind(&purchase.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        for (index, amount) in amounts.iter().enumerate() {
            let returned = post_purchase_return(
                &pool,
                &actor_id,
                PurchaseReturnRequest {
                    idempotency_key: format!("fractional-{suffix}-{index}"),
                    period_id: "conv-period".into(),
                    original_purchase_id: purchase.id.clone(),
                    memo: None,
                    devices: None,
                    accessories: Some(vec![SaleReturnAccessory {
                        variant_id: variant_id.clone(),
                        quantity: "0.5".into(),
                        options_key: None,
                    }]),
                    settlements: if *amount == "0.00" {
                        vec![]
                    } else {
                        vec![SettlementInput {
                            method: "cash".into(),
                            amount: (*amount).into(),
                            terminal_reference: None,
                            cash_session_id: None,
                        }]
                    },
                },
            )
            .await
            .expect("fractional cash refund including zero-cent final");
            assert_eq!(returned.lines[0].line_amount, *amount);
        }
        let persisted: serde_json::Value =
            sqlx::query_scalar("SELECT to_jsonb(d) FROM documents d WHERE id = $1")
                .bind(&purchase.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(persisted, original);
        let balance: (rust_decimal::Decimal, rust_decimal::Decimal) = sqlx::query_as(
            "SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM(value_amount), 0) FROM stock_cost_events WHERE variant_id = $1"
        ).bind(&variant_id).fetch_one(&pool).await.unwrap();
        assert_eq!(
            balance,
            (rust_decimal::Decimal::ZERO, rust_decimal::Decimal::ZERO)
        );
    }

    let legacy_sale = post_sale(
        &pool,
        &actor_id,
        true,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "legacy-fractional-sale".into(),
            period_id: "conv-period".into(),
            party_id: Some("conv-customer".into()),
            memo: None,
            discount_amount: Some("0.00".into()),
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some("legacy-sale-variant".into()),
                service_id: None,
                quantity: Some("1.5".into()),
                unit_price: "10.00".into(),
                pack_version_id: None,

                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements: on_account("15.00"),
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .expect("legacy fractional sale");
    assert!(
        legacy_sale.lines[0]
            .identity
            .stock_precision_class
            .is_none()
    );

    for variant_id in ["legacy-sale-variant", "legacy-purchase-variant"] {
        configure_variant_unit(
            &pool,
            &actor_id,
            variant_id,
            ConfigureVariantUnitRequest {
                idempotency_key: format!("configure-{variant_id}-whole"),
                expected_version: 0,
                base_unit_id: "conv-each".into(),
                stock_precision_class: "whole".into(),
            },
        )
        .await
        .expect("initial legacy whole configuration");
    }

    for (original_purchase_id, idempotency_key, quantity, settlement) in [
        (
            &legacy_purchase.id,
            "legacy-purchase-return-partial",
            "0.5",
            "5.00",
        ),
        (
            &legacy_purchase.id,
            "legacy-purchase-return-final",
            "1",
            "10.00",
        ),
    ] {
        post_purchase_return(
            &pool,
            &actor_id,
            PurchaseReturnRequest {
                idempotency_key: idempotency_key.into(),
                period_id: "conv-period".into(),
                original_purchase_id: original_purchase_id.clone(),
                memo: None,
                devices: None,
                accessories: Some(vec![SaleReturnAccessory {
                    variant_id: "legacy-purchase-variant".into(),
                    quantity: quantity.into(),
                    options_key: None,
                }]),
                settlements: on_account(settlement),
            },
        )
        .await
        .expect("legacy fractional purchase return remains valid");
    }

    for (original_sale_id, idempotency_key, quantity, settlement) in [
        (&legacy_sale.id, "legacy-sale-return-partial", "0.5", "5.00"),
        (&legacy_sale.id, "legacy-sale-return-final", "1", "10.00"),
    ] {
        post_sale_return(
            &pool,
            &actor_id,
            SaleReturnRequest {
                idempotency_key: idempotency_key.into(),
                period_id: "conv-period".into(),
                original_sale_id: original_sale_id.clone(),
                memo: None,
                devices: None,
                accessories: Some(vec![SaleReturnAccessory {
                    variant_id: "legacy-sale-variant".into(),
                    quantity: quantity.into(),
                    options_key: None,
                }]),
                services: None,
                settlements: on_account(settlement),
            },
        )
        .await
        .expect("legacy fractional sale return remains valid");
    }

    configure_variant_unit(
        &pool,
        &actor_id,
        "conv-variant",
        ConfigureVariantUnitRequest {
            idempotency_key: "conv-configure".into(),
            expected_version: 0,
            base_unit_id: "conv-each".into(),
            stock_precision_class: "whole".into(),
        },
    )
    .await
    .expect("configure");
    let pack = create_pack(
        &pool,
        &actor_id,
        "conv-variant",
        CreatePackRequest {
            idempotency_key: "conv-pack".into(),
            expected_variant_version: 1,
            name: "Box".into(),
            symbol: "box".into(),
            stock_numerator: "12".into(),
            stock_denominator: "1".into(),
        },
    )
    .await
    .expect("create pack");

    let opening = post_opening(
        &pool,
        &actor_id,
        OpeningRequest {
            idempotency_key: "conv-opening".into(),
            period_id: "conv-period".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "conv-variant".into(),
                quantity: "2".into(),
                unit_cost: "100.00".into(),
                pack_version_id: Some(pack.id.clone()),
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            lines: vec![JournalLineInput {
                account_id: capital_id.clone(),
                debit: "0.00".into(),
                credit: "200.00".into(),
                party_id: None,
                memo: Some("opening equity".into()),
            }],
        },
    )
    .await
    .expect("opening");
    assert_eq!(opening.lines[0].quantity, "24.0000");
    assert_eq!(opening.lines[0].line_amount, "200.00");
    assert_eq!(
        opening.lines[0].identity.transaction_quantity.as_deref(),
        Some("2.0000")
    );
    assert_eq!(
        opening.lines[0].identity.pack_symbol.as_deref(),
        Some("box")
    );
    let opening_stock: (rust_decimal::Decimal, rust_decimal::Decimal) = sqlx::query_as(
        "SELECT quantity, value_amount FROM stock_cost_events
         WHERE document_id=$1 AND variant_id='conv-variant'",
    )
    .bind(&opening.id)
    .fetch_one(&pool)
    .await
    .expect("opening stock");
    assert_eq!(opening_stock.0, rust_decimal::Decimal::from(24));
    assert_eq!(opening_stock.1, rust_decimal::Decimal::new(20000, 2));

    let fractional_direct_opening = post_opening(
        &pool,
        &actor_id,
        OpeningRequest {
            idempotency_key: "conv-fractional-direct-opening".into(),
            period_id: "conv-period".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "conv-variant".into(),
                quantity: "0.5".into(),
                unit_cost: "10.00".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            lines: vec![JournalLineInput {
                account_id: capital_id.clone(),
                debit: "0.00".into(),
                credit: "5.00".into(),
                party_id: None,
                memo: Some("invalid fractional opening".into()),
            }],
        },
    )
    .await;
    assert!(
        fractional_direct_opening.is_err(),
        "whole stock must reject fractional direct opening quantity"
    );

    let fractional_pack = create_pack(
        &pool,
        &actor_id,
        "conv-variant",
        CreatePackRequest {
            idempotency_key: "conv-half-pack".into(),
            expected_variant_version: 2,
            name: "Half piece".into(),
            symbol: "half".into(),
            stock_numerator: "1".into(),
            stock_denominator: "2".into(),
        },
    )
    .await
    .expect("fractional pack");
    let half_piece = post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "conv-half-piece".into(),
            period_id: "conv-period".into(),
            party_id: "conv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "conv-variant".into(),
                quantity: "1".into(),
                unit_cost: "10.00".into(),
                pack_version_id: Some(fractional_pack.id),
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: on_account("10.00"),
        },
    )
    .await;
    assert!(
        half_piece.is_err(),
        "whole-stock conversion to a half piece must be rejected"
    );

    let fractional_direct_purchase = post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "conv-fractional-direct-purchase".into(),
            period_id: "conv-period".into(),
            party_id: "conv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "conv-variant".into(),
                quantity: "0.5".into(),
                unit_cost: "10.00".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: on_account("5.00"),
        },
    )
    .await;
    assert!(
        fractional_direct_purchase.is_err(),
        "whole stock must reject fractional direct purchase quantity"
    );

    let purchase = post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "conv-purchase".into(),
            period_id: "conv-period".into(),
            party_id: "conv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "conv-variant".into(),
                quantity: "2".into(),
                unit_cost: "100.00".into(),
                pack_version_id: Some(pack.id.clone()),
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: on_account("200.00"),
        },
    )
    .await
    .expect("packed purchase");
    assert_eq!(purchase.lines[0].quantity, "24.0000");
    assert_eq!(purchase.lines[0].line_amount, "200.00");
    assert_eq!(
        purchase.lines[0].identity.transaction_unit_cost.as_deref(),
        Some("100.00")
    );
    assert_eq!(
        purchase.lines[0].identity.stock_precision_class.as_deref(),
        Some("whole")
    );
    let purchase_stock: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT value_amount FROM stock_cost_events
         WHERE document_id=$1 AND variant_id='conv-variant'",
    )
    .bind(&purchase.id)
    .fetch_one(&pool)
    .await
    .expect("purchase stock value");
    assert_eq!(purchase_stock, rust_decimal::Decimal::new(20000, 2));

    let replay = post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "conv-purchase".into(),
            period_id: "conv-period".into(),
            party_id: "conv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "conv-variant".into(),
                quantity: "2".into(),
                unit_cost: "100.00".into(),
                pack_version_id: Some(pack.id.clone()),
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: on_account("200.00"),
        },
    )
    .await
    .expect("idempotent replay");
    assert_eq!(replay.id, purchase.id);
    let purchase_events: i64 =
        sqlx::query_scalar("SELECT count(*) FROM stock_cost_events WHERE document_id=$1")
            .bind(&purchase.id)
            .fetch_one(&pool)
            .await
            .expect("purchase event count");
    assert_eq!(purchase_events, 1);

    let revised = revise_pack(
        &pool,
        &actor_id,
        &pack.id,
        RevisePackRequest {
            idempotency_key: "conv-revise".into(),
            expected_variant_version: 3,
            name: "Large box".into(),
            symbol: "lbox".into(),
            stock_numerator: "24".into(),
            stock_denominator: "1".into(),
        },
    )
    .await
    .expect("revise pack");
    let stale_version_purchase = post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "conv-stale-pack".into(),
            period_id: "conv-period".into(),
            party_id: "conv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "conv-variant".into(),
                quantity: "1".into(),
                unit_cost: "120.00".into(),
                pack_version_id: Some(pack.id.clone()),
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: on_account("120.00"),
        },
    )
    .await
    .expect("superseded pack version remains a valid snapshot");
    assert_eq!(stale_version_purchase.lines[0].quantity, "12.0000");
    assert_eq!(stale_version_purchase.lines[0].line_amount, "120.00");
    assert_eq!(
        stale_version_purchase.lines[0]
            .identity
            .pack_symbol
            .as_deref(),
        Some("box")
    );
    let reverse = reverse_document(
        &pool,
        &actor_id,
        &stale_version_purchase.id,
        ReverseRequest {
            idempotency_key: "conv-reverse".into(),
            period_id: "conv-period".into(),
            memo: None,
        },
    )
    .await
    .expect("reverse packed purchase that still has its stock");
    assert_eq!(reverse.status, "posted");
    let reversed_qty: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
         WHERE document_id=$1 OR document_id=$2",
    )
    .bind(&stale_version_purchase.id)
    .bind(&reverse.id)
    .fetch_one(&pool)
    .await
    .expect("reversed stock");
    assert_eq!(reversed_qty, rust_decimal::Decimal::ZERO);

    let current_pack_purchase = post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "conv-current-pack".into(),
            period_id: "conv-period".into(),
            party_id: "conv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "conv-variant".into(),
                quantity: "1".into(),
                unit_cost: "240.00".into(),
                pack_version_id: Some(revised.id),
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: on_account("240.00"),
        },
    )
    .await
    .expect("current pack purchase");
    assert_eq!(current_pack_purchase.lines[0].quantity, "24.0000");

    let fractional_direct_return = post_purchase_return(
        &pool,
        &actor_id,
        PurchaseReturnRequest {
            idempotency_key: "conv-fractional-direct-return".into(),
            period_id: "conv-period".into(),
            original_purchase_id: purchase.id.clone(),
            memo: None,
            devices: None,
            accessories: Some(vec![SaleReturnAccessory {
                variant_id: "conv-variant".into(),
                quantity: "0.5".into(),
                options_key: None,
            }]),
            settlements: on_account("4.17"),
        },
    )
    .await;
    assert!(
        fractional_direct_return.is_err(),
        "whole stock must reject fractional purchase-return quantity"
    );

    let first_return = post_purchase_return(
        &pool,
        &actor_id,
        PurchaseReturnRequest {
            idempotency_key: "conv-return-1".into(),
            period_id: "conv-period".into(),
            original_purchase_id: purchase.id.clone(),
            memo: None,
            devices: None,
            accessories: Some(vec![SaleReturnAccessory {
                variant_id: "conv-variant".into(),
                quantity: "12".into(),
                options_key: None,
            }]),
            settlements: on_account("100.00"),
        },
    )
    .await
    .expect("partial packed return");
    assert_eq!(first_return.lines[0].quantity, "12.0000");
    assert_eq!(first_return.lines[0].line_amount, "100.00");
    assert!(
        first_return.lines[0]
            .identity
            .transaction_quantity
            .is_none()
    );

    let final_return = post_purchase_return(
        &pool,
        &actor_id,
        PurchaseReturnRequest {
            idempotency_key: "conv-return-2".into(),
            period_id: "conv-period".into(),
            original_purchase_id: purchase.id.clone(),
            memo: None,
            devices: None,
            accessories: Some(vec![SaleReturnAccessory {
                variant_id: "conv-variant".into(),
                quantity: "12".into(),
                options_key: None,
            }]),
            settlements: on_account("100.00"),
        },
    )
    .await
    .expect("final packed return remainder");
    assert_eq!(final_return.lines[0].line_amount, "100.00");

    let sales_before: i64 =
        sqlx::query_scalar("SELECT count(*) FROM documents WHERE doc_type = 'sale'")
            .fetch_one(&pool)
            .await
            .expect("sale count before cashier denial");
    let sale_events_before: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM stock_cost_events WHERE variant_id = 'conv-variant' AND event_kind = 'sale'",
    )
    .fetch_one(&pool)
    .await
    .expect("sale event count before cashier denial");
    let cashier_denial = post_sale(
        &pool,
        &actor_id,
        false,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "conv-packed-sale-cashier-denied".into(),
            period_id: "conv-period".into(),
            party_id: Some("conv-customer".into()),
            memo: None,
            discount_amount: Some("0.00".into()),
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some("conv-variant".into()),
                service_id: None,
                quantity: Some("1".into()),
                unit_price: "66.67".into(),
                pack_version_id: Some(pack.id.clone()),

                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements: on_account("66.67"),
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .expect_err("cashier pack price must fail closed");
    assert_eq!(cashier_denial.status.as_u16(), 403);
    let sales_after_denial: i64 =
        sqlx::query_scalar("SELECT count(*) FROM documents WHERE doc_type = 'sale'")
            .fetch_one(&pool)
            .await
            .expect("sale count after cashier denial");
    let sale_events_after_denial: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM stock_cost_events WHERE variant_id = 'conv-variant' AND event_kind = 'sale'",
    )
    .fetch_one(&pool)
    .await
    .expect("sale event count after cashier denial");
    assert_eq!(sales_after_denial, sales_before);
    assert_eq!(sale_events_after_denial, sale_events_before);

    let sale = post_sale(
        &pool,
        &actor_id,
        true,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "conv-packed-sale".into(),
            period_id: "conv-period".into(),
            party_id: Some("conv-customer".into()),
            memo: None,
            discount_amount: Some("0.00".into()),
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some("conv-variant".into()),
                service_id: None,
                quantity: Some("3".into()),
                unit_price: "66.67".into(),
                pack_version_id: Some(pack.id.clone()),

                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements: on_account("200.01"),
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .expect("packed sale through superseded immutable pack");
    assert_eq!(sale.lines[0].quantity, "36.0000");
    assert_eq!(sale.lines[0].line_amount, "200.01");
    assert_eq!(
        sale.lines[0].identity.transaction_quantity.as_deref(),
        Some("3.0000")
    );
    assert_eq!(
        sale.lines[0].identity.transaction_unit_price.as_deref(),
        Some("66.67")
    );
    let sale_replay = post_sale(
        &pool,
        &actor_id,
        true,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "conv-packed-sale".into(),
            period_id: "conv-period".into(),
            party_id: Some("conv-customer".into()),
            memo: None,
            discount_amount: Some("0.00".into()),
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some("conv-variant".into()),
                service_id: None,
                quantity: Some("3".into()),
                unit_price: "66.67".into(),
                pack_version_id: Some(pack.id.clone()),

                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements: on_account("200.01"),
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .expect("packed sale replay");
    assert_eq!(sale_replay.id, sale.id);
    let original_issue_value: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT -value_amount FROM stock_cost_events
         WHERE document_id = $1 AND variant_id = 'conv-variant' AND event_kind = 'sale'",
    )
    .bind(&sale.id)
    .fetch_one(&pool)
    .await
    .expect("packed sale issue value");
    assert!(original_issue_value > rust_decimal::Decimal::ZERO);

    let first_sale_return = post_sale_return(
        &pool,
        &actor_id,
        SaleReturnRequest {
            idempotency_key: "conv-sale-return-1".into(),
            period_id: "conv-period".into(),
            original_sale_id: sale.id.clone(),
            memo: None,
            devices: None,
            accessories: Some(vec![SaleReturnAccessory {
                variant_id: "conv-variant".into(),
                quantity: "12".into(),
                options_key: None,
            }]),
            services: None,
            settlements: on_account("66.67"),
        },
    )
    .await
    .expect("first packed sale return");
    assert_eq!(first_sale_return.lines[0].line_amount, "66.67");
    assert!(
        first_sale_return.lines[0]
            .identity
            .transaction_quantity
            .is_none()
    );
    let first_return_issue_value: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT value_amount FROM stock_cost_events
         WHERE document_id = $1 AND variant_id = 'conv-variant' AND event_kind = 'return_in'",
    )
    .bind(&first_sale_return.id)
    .fetch_one(&pool)
    .await
    .expect("first packed sale-return issue value");
    let final_sale_return = post_sale_return(
        &pool,
        &actor_id,
        SaleReturnRequest {
            idempotency_key: "conv-sale-return-2".into(),
            period_id: "conv-period".into(),
            original_sale_id: sale.id.clone(),
            memo: None,
            devices: None,
            accessories: Some(vec![SaleReturnAccessory {
                variant_id: "conv-variant".into(),
                quantity: "24".into(),
                options_key: None,
            }]),
            services: None,
            settlements: on_account("133.34"),
        },
    )
    .await
    .expect("final packed sale return");
    assert_eq!(final_sale_return.lines[0].line_amount, "133.34");
    let final_return_issue_value: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT value_amount FROM stock_cost_events
         WHERE document_id = $1 AND variant_id = 'conv-variant' AND event_kind = 'return_in'",
    )
    .bind(&final_sale_return.id)
    .fetch_one(&pool)
    .await
    .expect("final packed sale-return issue value");
    assert_eq!(
        first_return_issue_value + final_return_issue_value,
        original_issue_value,
        "final packed return must exhaust original issue value"
    );
    for returned in [&first_sale_return, &final_sale_return] {
        let inventory_net: rust_decimal::Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(jl.debit_amount - jl.credit_amount), 0)
             FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
             WHERE jl.journal_id = $1 AND a.account_purpose = 'inventory_accessory'",
        )
        .bind(returned.journal_id.as_deref().expect("return journal"))
        .fetch_one(&pool)
        .await
        .expect("return inventory GL");
        let cogs_net: rust_decimal::Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(jl.debit_amount - jl.credit_amount), 0)
             FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
             WHERE jl.journal_id = $1 AND a.account_purpose = 'cogs_accessory'",
        )
        .bind(returned.journal_id.as_deref().expect("return journal"))
        .fetch_one(&pool)
        .await
        .expect("return COGS GL");
        let stock_value: rust_decimal::Decimal = sqlx::query_scalar(
            "SELECT value_amount FROM stock_cost_events
             WHERE document_id = $1 AND variant_id = 'conv-variant' AND event_kind = 'return_in'",
        )
        .bind(&returned.id)
        .fetch_one(&pool)
        .await
        .expect("return stock value");
        assert_eq!(inventory_net, stock_value);
        assert_eq!(cogs_net, -stock_value);
    }
    let accountant = create_user(
        &pool,
        &actor_id,
        CreateUserRequest {
            username: "conv_accountant".into(),
            password: "accountant-password-1".into(),
            role: "accountant".into(),
            job: None,
        },
    )
    .await
    .expect("accountant");
    let accountant_sale = post_sale(
        &pool,
        &accountant.id,
        true,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "conv-packed-sale-accountant".into(),
            period_id: "conv-period".into(),
            party_id: Some("conv-customer".into()),
            memo: Some("Authorized transaction-unit override".into()),
            discount_amount: Some("0.00".into()),
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some("conv-variant".into()),
                service_id: None,
                quantity: Some("1".into()),
                unit_price: "66.67".into(),
                pack_version_id: Some(pack.id.clone()),

                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements: on_account("66.67"),
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .expect("accountant packed sale");
    assert!(
        accountant_sale.lines[0]
            .pricing
            .as_ref()
            .is_some_and(|pricing| pricing.overridden)
    );
    let accountant_audit: bool = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM audit_events
            WHERE actor_user_id = $1 AND action = 'sale.post' AND entity_id = $2
        )",
    )
    .bind(&accountant.id)
    .bind(&accountant_sale.id)
    .fetch_one(&pool)
    .await
    .expect("accountant sale audit");
    assert!(accountant_audit);

    let over_return = post_sale_return(
        &pool,
        &actor_id,
        SaleReturnRequest {
            idempotency_key: "conv-sale-return-over".into(),
            period_id: "conv-period".into(),
            original_sale_id: sale.id,
            memo: None,
            devices: None,
            accessories: Some(vec![SaleReturnAccessory {
                variant_id: "conv-variant".into(),
                quantity: "1".into(),
                options_key: None,
            }]),
            services: None,
            settlements: on_account("8.33"),
        },
    )
    .await;
    assert!(over_return.is_err(), "over-return must roll back");
}

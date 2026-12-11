//! Shop feature switches (Settings, Features). With IMEI and serial number
//! tracking off, nothing new can take in a device or make a device item, the
//! import preview flags device rows, and quantity stock keeps working. Turning
//! tracking off is refused while devices are still in stock.
use crate::bootstrap_owner;
use crate::domain::catalog::{VariantPatch, VariantWrite, create_variant, update_variant};
use crate::domain::catalog_import::{CatalogImportPreviewRequest, preview_import};
use crate::domain::commerce::{AccessoryIntake, DeviceIntake, IdentifierInput, SettlementInput};
use crate::domain::opening::{OpeningRequest, post_opening};
use crate::domain::purchase::{PurchaseRequest, post_purchase};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::domain::settings::{SettingsPatch, patch_settings};
use crate::domain::trade_in::{TradeInRequest, post_trade_in};
use crate::error::AppError;
use crate::test_support::{LIVE_DB, OwnedTestPostgres};
use axum::http::StatusCode;

const DEVICES_OFF: &str = "IMEI and serial number tracking is turned off";

fn on_account(amount: &str) -> Vec<SettlementInput> {
    vec![SettlementInput {
        method: "on_account".into(),
        amount: amount.into(),
        terminal_reference: None,
        cash_session_id: None,
    }]
}

fn phone(variant_id: &str, imei: &str) -> DeviceIntake {
    DeviceIntake {
        variant_id: variant_id.into(),
        condition: "new".into(),
        unit_cost: "50.00".into(),
        identifiers: vec![IdentifierInput {
            identifier_type: "imei".into(),
            value: imei.into(),
            manufacturer_scope: None,
        }],
        notes: None,
    }
}

fn case(variant_id: &str) -> AccessoryIntake {
    serde_json::from_value(serde_json::json!({
        "variant_id": variant_id,
        "quantity": "2",
        "unit_cost": "5.00",
    }))
    .expect("accessory intake")
}

fn purchase(
    key: &str,
    party_id: &str,
    source: &str,
    devices: Vec<DeviceIntake>,
    accessories: Vec<AccessoryIntake>,
    total: &str,
) -> PurchaseRequest {
    PurchaseRequest {
        idempotency_key: key.into(),
        period_id: "cap-period".into(),
        party_id: party_id.into(),
        source: source.into(),
        memo: None,
        devices: Some(devices),
        accessories: Some(accessories),
        settlements: on_account(total),
    }
}

fn accessory_sale(key: &str) -> SaleRequest {
    SaleRequest {
        charges: None,
        service: None,
        customer_reference: None,
        customer_notes: None,
        idempotency_key: key.into(),
        period_id: "cap-period".into(),
        party_id: Some("cap-customer".into()),
        memo: None,
        discount_amount: Some("0.00".into()),
        warranty_policy_id: None,
        credit_override_reason: None,
        manual_discount_reason: None,
        promotion_preview_token: None,
        lines: vec![SaleLineInput {
            kind: "accessory".into(),
            device_id: None,
            variant_id: Some("cap-case".into()),
            service_id: None,
            quantity: Some("1".into()),
            unit_price: "10.00".into(),
            pack_version_id: None,
            line_amount_override: None,
            discount_amount: None,
            discount_percent: None,
            options: None,
            note: None,
        }],
        settlements: on_account("10.00"),
        due_on: None,
        payment_terms_days: None,
    }
}

fn variant(sku: &str, tracking_mode: &str) -> VariantWrite {
    serde_json::from_value(serde_json::json!({
        "sku": sku,
        "name": sku,
        "tracking_mode": tracking_mode,
        "condition_default": "new",
        "required_identifier_kind": if tracking_mode == "serialized" { Some("imei") } else { None },
    }))
    .expect("variant write")
}

fn assert_devices_off<T: std::fmt::Debug>(result: Result<T, AppError>, what: &str) {
    let error = result.expect_err(what);
    assert_eq!(error.status, StatusCode::CONFLICT, "{what}: {error:?}");
    assert!(error.message.contains(DEVICES_OFF), "{what}: {error:?}");
}

fn general_retail_without_devices() -> SettingsPatch {
    serde_json::from_value(serde_json::json!({
        "business_profile": "general_retail",
        "capabilities": {
            "device_identity": false,
            "trade_ins": false,
            "warranties": false,
            "immediate_services": true,
        },
    }))
    .expect("settings patch")
}

async fn setup(pool: &sqlx::PgPool) -> String {
    bootstrap_owner(pool, "capability_owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'capability_owner'")
            .fetch_one(pool)
            .await
            .expect("owner id");
    sqlx::query(
        "INSERT INTO accounting_periods (id,name,starts_on,ends_on,status,created_by_user_id)
         VALUES ('cap-period','Capability period','1900-01-01','2200-12-31','open',$1)",
    )
    .bind(&actor_id)
    .execute(pool)
    .await
    .expect("period");
    sqlx::query(
        "INSERT INTO parties (id,display_name,is_customer,is_supplier,is_active)
         VALUES ('cap-customer','Capability Customer',TRUE,TRUE,TRUE),
                ('cap-supplier','Capability Supplier',FALSE,TRUE,TRUE)",
    )
    .execute(pool)
    .await
    .expect("parties");
    sqlx::query("INSERT INTO products (id,name,is_active) VALUES ('cap-product','Stock',TRUE)")
        .execute(pool)
        .await
        .expect("product");
    sqlx::query(
        "INSERT INTO variants (id,product_id,sku,name,tracking_mode,condition_default,required_identifier_kind,is_active,base_unit_id,base_selling_price)
         VALUES ('cap-phone','cap-product','CAP-PHONE','Phone','serialized','new','imei',TRUE,NULL,100.00),
                ('cap-case','cap-product','CAP-CASE','Case','quantity','new',NULL,TRUE,NULL,10.00)",
    )
    .execute(pool)
    .await
    .expect("variants");
    actor_id
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn device_tracking_off_stops_new_devices_and_keeps_quantity_stock() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    let actor_id = setup(&pool).await;

    // A device in stock blocks turning tracking off.
    post_purchase(
        &pool,
        &actor_id,
        purchase(
            "cap-stock",
            "cap-supplier",
            "supplier",
            vec![phone("cap-phone", "990000000000201")],
            vec![],
            "50.00",
        ),
    )
    .await
    .expect("device purchase while tracking is on");
    let refused = patch_settings(&pool, &actor_id, general_retail_without_devices())
        .await
        .expect_err("devices in stock keep tracking on");
    assert_eq!(refused.status, StatusCode::CONFLICT, "{refused:?}");
    assert!(
        refused.message.starts_with("1 device is still in stock."),
        "{refused:?}"
    );

    // Once the device leaves stock, the switch turns off.
    sqlx::query("UPDATE devices SET status = 'written_off', location_id = NULL, location_provenance = NULL WHERE variant_id = 'cap-phone'")
        .execute(&pool)
        .await
        .expect("take the device out of stock");
    let settings = patch_settings(&pool, &actor_id, general_retail_without_devices())
        .await
        .expect("turn tracking off");
    assert!(!settings.capabilities.device_identity);

    assert_devices_off(
        post_purchase(
            &pool,
            &actor_id,
            purchase(
                "cap-purchase-device",
                "cap-supplier",
                "supplier",
                vec![phone("cap-phone", "990000000000202")],
                vec![],
                "50.00",
            ),
        )
        .await,
        "purchase with a device",
    );
    assert_devices_off(
        post_opening(
            &pool,
            &actor_id,
            OpeningRequest {
                idempotency_key: "cap-opening".into(),
                period_id: "cap-period".into(),
                memo: None,
                devices: Some(vec![phone("cap-phone", "990000000000203")]),
                accessories: None,
                lines: vec![],
            },
        )
        .await,
        "opening stock with a device",
    );
    let trade_in = post_trade_in(
        &pool,
        &actor_id,
        true,
        true,
        TradeInRequest {
            idempotency_key: "cap-trade-in".into(),
            period_id: "cap-period".into(),
            party_id: "cap-customer".into(),
            memo: None,
            offset_amount: "10.00".into(),
            purchase: purchase(
                "cap-trade-in-purchase",
                "cap-customer",
                "individual",
                vec![phone("cap-phone", "990000000000204")],
                vec![],
                "10.00",
            ),
            sale: accessory_sale("cap-trade-in-sale"),
        },
    )
    .await
    .expect_err("trade-ins are off");
    assert_eq!(trade_in.status, StatusCode::CONFLICT, "{trade_in:?}");
    assert!(
        trade_in.message.starts_with("Trade-ins are turned off."),
        "{trade_in:?}"
    );
    assert_devices_off(
        create_variant(
            &pool,
            &actor_id,
            "cap-product",
            variant("CAP-PHONE-2", "serialized"),
        )
        .await,
        "new device item",
    );
    let quantity_item = create_variant(
        &pool,
        &actor_id,
        "cap-product",
        variant("CAP-CABLE", "quantity"),
    )
    .await
    .expect("a quantity item still saves");
    let to_device: VariantPatch = serde_json::from_value(serde_json::json!({
        "tracking_mode": "serialized",
        "required_identifier_kind": "imei",
    }))
    .expect("variant patch");
    assert_devices_off(
        update_variant(&pool, &actor_id, &quantity_item.id, to_device).await,
        "quantity item changed to a device",
    );

    let preview: CatalogImportPreviewRequest = serde_json::from_value(serde_json::json!({
        "rows": [
            {"row_number": 1, "product_name": "Phone", "sku": "IMP-PHONE", "variant_name": "Phone",
             "tracking_mode": "serialized", "condition_default": "new", "required_identifier_kind": "imei"},
            {"row_number": 2, "product_name": "Case", "sku": "IMP-CASE", "variant_name": "Case",
             "tracking_mode": "quantity", "condition_default": "new"}
        ]
    }))
    .expect("import preview request");
    let preview = preview_import(&pool, preview)
        .await
        .expect("import preview");
    let flagged: Vec<_> = preview
        .issues
        .iter()
        .filter(|issue| issue.field == "tracking_mode")
        .map(|issue| issue.row_number)
        .collect();
    assert_eq!(flagged, vec![1], "{:?}", preview.issues);

    // Quantity stock keeps working with tracking off.
    post_purchase(
        &pool,
        &actor_id,
        purchase(
            "cap-purchase-case",
            "cap-supplier",
            "supplier",
            vec![],
            vec![case("cap-case")],
            "10.00",
        ),
    )
    .await
    .expect("quantity purchase with tracking off");
}

fn settings_patch(body: serde_json::Value) -> SettingsPatch {
    serde_json::from_value(body).expect("settings patch")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn restaurant_turns_on_tables_and_never_tracks_devices() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    let actor_id = setup(&pool).await;

    // Choosing restaurant turns device tracking off, so a device in stock
    // blocks it like turning the switch off by hand.
    post_purchase(
        &pool,
        &actor_id,
        purchase(
            "rest-stock",
            "cap-supplier",
            "supplier",
            vec![phone("cap-phone", "990000000000301")],
            vec![],
            "50.00",
        ),
    )
    .await
    .expect("device purchase as an electronics shop");
    let refused = patch_settings(
        &pool,
        &actor_id,
        settings_patch(serde_json::json!({"business_profile": "restaurant"})),
    )
    .await
    .expect_err("a device in stock keeps tracking on");
    assert_eq!(refused.status, StatusCode::CONFLICT, "{refused:?}");

    // A shop saved before that check, with tracking already off and the
    // device still in stock, cannot become a restaurant either.
    sqlx::query(
        "UPDATE shop_settings SET business_profile = 'general_retail',
                capability_device_identity = FALSE, capability_trade_ins = FALSE,
                capability_warranties = FALSE
          WHERE id = 1",
    )
    .execute(&pool)
    .await
    .expect("a retail shop with tracking off and a device in stock");
    let refused = patch_settings(
        &pool,
        &actor_id,
        settings_patch(serde_json::json!({"business_profile": "restaurant"})),
    )
    .await
    .expect_err("a device in stock blocks becoming a restaurant");
    assert_eq!(refused.status, StatusCode::CONFLICT, "{refused:?}");
    assert!(
        refused
            .message
            .ends_with("before you make this shop a restaurant."),
        "{refused:?}"
    );

    sqlx::query("UPDATE devices SET status = 'written_off', location_id = NULL, location_provenance = NULL WHERE variant_id = 'cap-phone'")
        .execute(&pool)
        .await
        .expect("take the device out of stock");

    let restaurant = patch_settings(
        &pool,
        &actor_id,
        settings_patch(serde_json::json!({"business_profile": "restaurant"})),
    )
    .await
    .expect("become a restaurant");
    assert_eq!(
        serde_json::to_value(restaurant.business_profile).unwrap(),
        "restaurant"
    );
    assert!(restaurant.capabilities.table_service);
    assert!(!restaurant.capabilities.device_identity);
    assert!(!restaurant.capabilities.trade_ins && !restaurant.capabilities.warranties);

    // Device tracking cannot come back on while the shop is a restaurant or a
    // café, through the API or straight in the database.
    for (kind, words) in [
        ("clothing", "Clothing shops don't track"),
        ("hotel", "Hotels don't track"),
        ("restaurant", "Restaurants don't track"),
        ("cafe", "Cafés don't track"),
    ] {
        patch_settings(
            &pool,
            &actor_id,
            settings_patch(serde_json::json!({"business_profile": kind})),
        )
        .await
        .expect(kind);
        let refused = patch_settings(
            &pool,
            &actor_id,
            settings_patch(serde_json::json!({
                "capabilities": {"device_identity": true, "trade_ins": false,
                                 "warranties": false, "immediate_services": false},
            })),
        )
        .await
        .expect_err(kind);
        assert_eq!(refused.status, StatusCode::BAD_REQUEST, "{refused:?}");
        assert!(refused.message.starts_with(words), "{refused:?}");
        sqlx::query("UPDATE shop_settings SET capability_device_identity = TRUE WHERE id = 1")
            .execute(&pool)
            .await
            .expect_err(kind);
    }

    // A capabilities save without table_service keeps it; naming it changes it.
    let kept = patch_settings(
        &pool,
        &actor_id,
        settings_patch(serde_json::json!({
            "capabilities": {"device_identity": false, "trade_ins": false,
                             "warranties": false, "immediate_services": true},
        })),
    )
    .await
    .expect("save without table_service");
    assert!(kept.capabilities.table_service && kept.capabilities.immediate_services);
    let off = patch_settings(
        &pool,
        &actor_id,
        settings_patch(serde_json::json!({
            "capabilities": {"device_identity": false, "trade_ins": false,
                             "warranties": false, "immediate_services": true,
                             "table_service": false},
        })),
    )
    .await
    .expect("turn tables off");
    assert!(!off.capabilities.table_service);

    // Changing shop type again takes that type's defaults.
    let retail = patch_settings(
        &pool,
        &actor_id,
        settings_patch(serde_json::json!({"business_profile": "general_retail"})),
    )
    .await
    .expect("become general retail");
    assert!(!retail.capabilities.table_service && !retail.capabilities.device_identity);
    let electronics = patch_settings(
        &pool,
        &actor_id,
        settings_patch(serde_json::json!({"business_profile": "electronics"})),
    )
    .await
    .expect("become electronics again");
    assert!(electronics.capabilities.device_identity && !electronics.capabilities.table_service);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn warranties_off_sells_devices_without_one() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    let actor_id = setup(&pool).await;
    sqlx::raw_sql(
        "UPDATE shop_settings SET warranty_terms_text = 'Shop cover', warranty_duration_days = 30
          WHERE id = 1;
         INSERT INTO warranty_policies (id, name, duration_days, coverage_text, is_active)
         VALUES ('cap-policy', 'One year', 365, 'Full cover', TRUE);",
    )
    .execute(&pool)
    .await
    .expect("warranty terms");
    post_purchase(
        &pool,
        &actor_id,
        purchase(
            "war-stock",
            "cap-supplier",
            "supplier",
            vec![
                phone("cap-phone", "990000000000401"),
                phone("cap-phone", "990000000000402"),
            ],
            vec![],
            "100.00",
        ),
    )
    .await
    .expect("device purchase");
    let devices: Vec<String> =
        sqlx::query_scalar("SELECT id FROM devices WHERE variant_id = 'cap-phone' ORDER BY id")
            .fetch_all(&pool)
            .await
            .expect("devices");
    let sale = |key: &str, device: &str| {
        let mut request = accessory_sale(key);
        request.warranty_policy_id = Some("cap-policy".into());
        request.lines[0].kind = "device".into();
        request.lines[0].device_id = Some(device.into());
        request.lines[0].variant_id = None;
        request
    };
    let warranty = async |device: &str| -> (String, Option<chrono::NaiveDate>, String, bool) {
        sqlx::query_as(
            "SELECT status, starts_on, coverage_text, policy_id IS NOT NULL
             FROM device_warranties WHERE device_id = $1",
        )
        .bind(device)
        .fetch_one(&pool)
        .await
        .expect("warranty row")
    };

    post_sale(&pool, &actor_id, true, sale("war-on", &devices[0]))
        .await
        .expect("sale with warranties on");
    let (status, starts_on, coverage, policy) = warranty(&devices[0]).await;
    assert_eq!(status, "active");
    assert!(starts_on.is_some() && policy);
    assert_eq!(coverage, "Full cover");

    // Switched off, a cart that still names a policy sells without one.
    patch_settings(
        &pool,
        &actor_id,
        settings_patch(serde_json::json!({
            "capabilities": {"device_identity": true, "trade_ins": true,
                             "warranties": false, "immediate_services": true},
        })),
    )
    .await
    .expect("turn warranties off");
    post_sale(&pool, &actor_id, true, sale("war-off", &devices[1]))
        .await
        .expect("sale with warranties off");
    assert_eq!(
        warranty(&devices[1]).await,
        ("none".to_owned(), None, String::new(), false)
    );
    // The warranty already given stays.
    assert_eq!(warranty(&devices[0]).await.0, "active");
}

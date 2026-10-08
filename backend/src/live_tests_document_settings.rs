//! R2-BA "Invoices & quotes" settings (0078), numbering prefixes, immutable
//! business logo (0079) and frozen issuer presentation, on owned disposable
//! PostgreSQL only. Never uses a protected database.
use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use chrono::{Duration, Utc};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tower::ServiceExt;

use crate::bootstrap_owner;
use crate::document_delivery::contract::{ArtifactSelection, Paper, Template};
use crate::document_delivery::render::render_html_with_logo;
use crate::domain::document_settings::{
    DocumentSettingsPatch, LogoUpload, patch_document_settings, upload_logo,
};
use crate::domain::ledger::document_snapshot::{allocate_document_number, load_render_document};
use crate::domain::sales_work::quote_approval::{
    QuoteBusinessScope, QuoteGrantRequest, QuoteGrantScope, customer_quote_logo,
    get_current_quote_revision, prepare_quote_grant_tx, view_customer_quote,
};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
    wait_until_ready,
};

/// A valid 1x1 RGBA PNG.
const PNG_1X1: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/// Header-only PNG with the given IHDR size: enough for sniffing/dimensions.
fn header_png(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes.extend_from_slice(&[8, 6, 0, 0, 0]);
    bytes
}

async fn call(
    router: &axum::Router,
    method: Method,
    path: &str,
    body: Value,
    cookies: &SessionCookies,
) -> (StatusCode, Value) {
    let response = send(
        router.clone(),
        json_request(method, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn raw_get(
    router: &axum::Router,
    path: &str,
    cookies: Option<&SessionCookies>,
    extra: &[(header::HeaderName, &str)],
) -> axum::response::Response {
    let mut builder = Request::builder().uri(path);
    if let Some(cookies) = cookies {
        builder = builder.header(header::COOKIE, &cookies.cookie_header);
    }
    for (name, value) in extra {
        builder = builder.header(name, *value);
    }
    router
        .clone()
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap()
}

async fn body_bytes(response: axum::response::Response) -> Vec<u8> {
    response
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec()
}

async fn login(router: &axum::Router, username: &str, password: &str) -> SessionCookies {
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": username, "password": password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK, "login {username}");
    cookies_from(&response)
}

/// Owner, accountant and cashier sessions plus a period, customer and service.
async fn staff_fixture(
    router: &axum::Router,
    pool: &sqlx::PgPool,
) -> (SessionCookies, SessionCookies, SessionCookies) {
    bootstrap_owner(pool, "owner", "correct-horse-battery")
        .await
        .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('ds-period','Docs','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('ds-customer','Docs Customer',TRUE,FALSE,TRUE);
         INSERT INTO services(id,name,is_active,base_selling_price) VALUES('ds-service','Docs service',TRUE,100.00);",
    )
    .execute(pool)
    .await
    .unwrap();
    let owner = login(router, "owner", "correct-horse-battery").await;
    for (name, role) in [("books", "accountant"), ("till", "cashier")] {
        let (status, body) = call(
            router,
            Method::POST,
            "/api/users",
            json!({"username": name, "password": format!("{name}-pass-123"), "role": role}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let accountant = login(router, "books", "books-pass-123").await;
    let cashier = login(router, "till", "till-pass-123").await;
    (owner, accountant, cashier)
}

async fn post_sale(router: &axum::Router, cookies: &SessionCookies, key: &str) -> Value {
    let (status, sale) = call(
        router,
        Method::POST,
        "/api/sales",
        json!({
            "idempotency_key": key, "period_id": "ds-period", "party_id": "ds-customer",
            "customer_reference": format!("PO-{key}"), "customer_notes": "Gate 2",
            "lines": [{"kind": "service", "service_id": "ds-service", "unit_price": "100.00"}],
            "settlements": [{"method": "cash", "amount": "100.00"}],
        }),
        cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{sale}");
    sale
}

async fn create_work(
    router: &axum::Router,
    cookies: &SessionCookies,
    key: &str,
    kind: &str,
) -> String {
    let (status, work) = call(
        router,
        Method::POST,
        "/api/sales-work",
        json!({"idempotency_key": key, "kind": kind, "party_id": "ds-customer",
               "lines": [{"kind": "service", "service_id": "ds-service", "quantity": "1",
                          "unit_price": "100.00"}]}),
        cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{work}");
    work["work_number"].as_str().unwrap().to_string()
}

async fn version(router: &axum::Router, cookies: &SessionCookies) -> i64 {
    let (status, settings) = call(router, Method::GET, "/api/settings", Value::Null, cookies).await;
    assert_eq!(status, StatusCode::OK);
    settings["configuration_version"].as_i64().unwrap()
}

async fn audit_count(pool: &sqlx::PgPool, action: &str) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM audit_events WHERE action=$1")
        .bind(action)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test live_tests_document_settings -- --ignored --test-threads=1"]
async fn live_tests_document_settings_round_trip_roles_numbering_and_logo() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    let (owner, accountant, cashier) = staff_fixture(&router, &pool).await;

    // Defaults: nothing configured, today's formats.
    let (_, settings) = call(&router, Method::GET, "/api/settings", Value::Null, &cashier).await;
    for field in [
        "quote_validity_days",
        "invoice_default_notes",
        "quote_default_terms",
        "payment_details_text",
        "receipt_footer_text",
        "return_policy_text",
        "invoice_number_prefix",
        "quote_number_prefix",
        "logo",
    ] {
        assert!(settings[field].is_null(), "{field}: {settings}");
    }
    assert_eq!(settings["receipt_shows_reference_notes"], false);
    let first_sale = post_sale(&router, &owner, "n1").await;
    assert_eq!(first_sale["doc_number"], "KW-SI-00000001");
    let first_quote = create_work(&router, &owner, "q1", "quotation").await;
    assert!(first_quote.starts_with("QT-"), "{first_quote}");

    // Role guard, CAS and validation.
    let v = version(&router, &owner).await;
    let (status, _) = call(
        &router,
        Method::PATCH,
        "/api/settings/documents",
        json!({"expected_version": v, "receipt_footer_text": "Thanks"}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, conflict) = call(
        &router,
        Method::PATCH,
        "/api/settings/documents",
        json!({"expected_version": v - 1, "receipt_footer_text": "Thanks"}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{conflict}");
    assert_eq!(conflict["error"]["code"], "version_conflict");
    for invalid in [
        json!({"expected_version": v, "invoice_number_prefix": "INV-"}),
        json!({"expected_version": v, "invoice_number_prefix": "TOO-LONG-PREFIX"}),
        json!({"expected_version": v, "quote_number_prefix": "Q_1"}),
        json!({"expected_version": v, "quote_validity_days": 0}),
        json!({"expected_version": v, "quote_validity_days": 366}),
        json!({"expected_version": v, "receipt_footer_text": "x".repeat(501)}),
        json!({"expected_version": v, "payment_details_text": "bad\u{0007}"}),
        json!({"expected_version": v, "document_paper_default": "letter"}),
    ] {
        let (status, body) = call(
            &router,
            Method::PATCH,
            "/api/settings/documents",
            invalid.clone(),
            &accountant,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{invalid} -> {body}");
    }
    let (status, _) = call(
        &router,
        Method::PATCH,
        "/api/settings/documents",
        json!({"expected_version": v, "shop_name": "Not here"}),
        &accountant,
    )
    .await;
    assert!(status.is_client_error());
    assert_eq!(
        version(&router, &owner).await,
        v,
        "rejections change nothing"
    );

    let audits_before = audit_count(&pool, "settings.documents.patch").await;
    let (status, saved) = call(
        &router,
        Method::PATCH,
        "/api/settings/documents",
        json!({
            "expected_version": v,
            "quote_validity_days": 30,
            "invoice_default_notes": "  Thank you for your business.  ",
            "quote_default_terms": "Valid for 30 days. Prices in QAR.",
            "payment_details_text": "Bank: QNB\nIBAN: QA00QNBA000000000000000000000",
            "receipt_footer_text": "Thank you — شكرا",
            "return_policy_text": "Returns within 7 days with receipt.",
            "receipt_shows_reference_notes": true,
            "invoice_number_prefix": "inv-26",
            "quote_number_prefix": "Q26",
            "document_template_default": "detailed",
            "document_paper_default": "a5",
        }),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["configuration_version"].as_i64().unwrap(), v + 1);
    assert_eq!(saved["quote_validity_days"], 30);
    assert_eq!(
        saved["invoice_default_notes"],
        "Thank you for your business."
    );
    assert_eq!(saved["invoice_number_prefix"], "INV-26");
    assert_eq!(saved["quote_number_prefix"], "Q26");
    assert_eq!(saved["receipt_shows_reference_notes"], true);
    assert_eq!(saved["document_template_default"], "detailed");
    assert_eq!(saved["document_paper_default"], "a5");
    assert_eq!(
        audit_count(&pool, "settings.documents.patch").await,
        audits_before + 1
    );
    let audit: Value = sqlx::query_scalar(
        "SELECT payload FROM audit_events WHERE action='settings.documents.patch' ORDER BY occurred_at DESC LIMIT 1",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit["prior_version"].as_i64().unwrap(), v);
    assert_eq!(audit["invoice_number_prefix"], "INV-26");
    assert!(
        !audit.to_string().contains("QA00QNBA"),
        "audit keeps field names, not long customer-visible text"
    );
    // Cashier reads the same configuration; null clears, omitted keeps.
    let (_, read) = call(&router, Method::GET, "/api/settings", Value::Null, &cashier).await;
    assert_eq!(read["payment_details_text"], saved["payment_details_text"]);
    let (status, cleared) = call(
        &router,
        Method::PATCH,
        "/api/settings/documents",
        json!({"expected_version": v + 1, "invoice_default_notes": null, "quote_default_terms": "  "}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{cleared}");
    assert!(cleared["invoice_default_notes"].is_null());
    assert!(cleared["quote_default_terms"].is_null());
    assert_eq!(cleared["receipt_footer_text"], "Thank you — شكرا");

    // Numbering: only new sale invoices and quotations change; one sequence.
    let second_sale = post_sale(&router, &owner, "n2").await;
    assert_eq!(second_sale["doc_number"], "INV-26-00000002");
    let (_, first_again) = call(
        &router,
        Method::GET,
        &format!("/api/documents/{}", first_sale["id"].as_str().unwrap()),
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(first_again["doc_number"], "KW-SI-00000001");
    assert_eq!(
        first_again["render_document_sha256"],
        first_sale["render_document_sha256"]
    );
    {
        // Other document types keep their KW- series while a prefix is set.
        let mut tx = pool.begin().await.unwrap();
        assert_eq!(
            allocate_document_number(&mut tx, "sale_return", "SR")
                .await
                .unwrap(),
            "KW-SR-00000001"
        );
        assert_eq!(
            allocate_document_number(&mut tx, "customer_receipt", "CR")
                .await
                .unwrap(),
            "KW-CR-00000001"
        );
        tx.rollback().await.unwrap();
    }
    let quote = create_work(&router, &owner, "q2", "quotation").await;
    assert!(quote.starts_with("Q26-"), "{quote}");
    let held = create_work(&router, &owner, "h1", "held_cart").await;
    assert!(held.starts_with("HC-"), "{held}");
    let order = create_work(&router, &owner, "o1", "sales_order").await;
    assert!(order.starts_with("SO-"), "{order}");

    let v = version(&router, &owner).await;
    let (status, _) = call(
        &router,
        Method::PATCH,
        "/api/settings/documents",
        json!({"expected_version": v, "invoice_number_prefix": "B"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        post_sale(&router, &owner, "n3").await["doc_number"],
        "B-00000003"
    );
    let (status, _) = call(
        &router,
        Method::PATCH,
        "/api/settings/documents",
        json!({"expected_version": v + 1, "invoice_number_prefix": null, "quote_number_prefix": null}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        post_sale(&router, &owner, "n4").await["doc_number"],
        "KW-SI-00000004"
    );
    assert!(
        create_work(&router, &owner, "q3", "quotation")
            .await
            .starts_with("QT-")
    );
    let numbers: Vec<String> = sqlx::query_scalar(
        "SELECT doc_number FROM documents WHERE doc_type='sale' ORDER BY doc_number",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        numbers,
        [
            "B-00000003",
            "INV-26-00000002",
            "KW-SI-00000001",
            "KW-SI-00000004"
        ]
    );
    let work_numbers: Vec<String> =
        sqlx::query_scalar("SELECT work_number FROM sales_work_items ORDER BY work_number")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(work_numbers.len(), 5);
    assert!(work_numbers.contains(&first_quote));

    // Logo: role guard, type/size/SVG rejection.
    let v = version(&router, &owner).await;
    let png = STANDARD.decode(PNG_1X1).unwrap();
    let upload = |bytes: &[u8], mime: &str, v: i64| json!({"expected_version": v, "logo_base64": STANDARD.encode(bytes), "logo_mime": mime});
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/settings/logo",
        upload(&png, "image/png", v),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let svg = br#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#;
    let mut oversize = header_png(10, 10);
    oversize.resize(256 * 1024 + 1, 0);
    for (bytes, mime) in [
        (svg.as_slice(), "image/svg+xml"),
        (svg.as_slice(), "image/png"),
        (png.as_slice(), "image/jpeg"),
        (b"GIF89a....".as_slice(), "image/png"),
        (oversize.as_slice(), "image/png"),
    ] {
        let (status, body) = call(
            &router,
            Method::POST,
            "/api/settings/logo",
            upload(bytes, mime, v),
            &accountant,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{mime}: {body}");
    }
    let (status, stale) = call(
        &router,
        Method::POST,
        "/api/settings/logo",
        upload(&png, "image/png", v - 1),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{stale}");
    let (status, with_logo) = call(
        &router,
        Method::POST,
        "/api/settings/logo",
        upload(&png, "image/png", v),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{with_logo}");
    let first_asset = with_logo["logo"]["asset_id"].as_str().unwrap().to_string();
    let first_sha = hex::encode(Sha256::digest(&png));
    assert_eq!(with_logo["logo"]["sha256"], first_sha);
    assert_eq!(with_logo["logo"]["mime"], "image/png");
    assert_eq!(with_logo["logo"]["width"], 1);
    assert_eq!(with_logo["logo"]["height"], 1);
    assert_eq!(with_logo["logo"]["byte_size"], png.len());
    assert_eq!(with_logo["configuration_version"].as_i64().unwrap(), v + 1);
    assert_eq!(audit_count(&pool, "settings.logo.upload").await, 1);

    // Staff GET of the current logo bytes with type, ETag and revalidation.
    let response = raw_get(&router, "/api/settings/logo", Some(&cashier), &[]).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
    assert_eq!(
        response.headers()[header::CACHE_CONTROL],
        "private, no-cache"
    );
    assert_eq!(
        response.headers()[header::X_CONTENT_TYPE_OPTIONS],
        "nosniff"
    );
    let etag = response.headers()[header::ETAG]
        .to_str()
        .unwrap()
        .to_string();
    assert_eq!(etag, format!("\"{first_sha}\""));
    assert_eq!(body_bytes(response).await, png);
    let revalidated = raw_get(
        &router,
        "/api/settings/logo",
        Some(&cashier),
        &[(header::IF_NONE_MATCH, etag.as_str())],
    )
    .await;
    assert_eq!(revalidated.status(), StatusCode::NOT_MODIFIED);
    let anonymous = raw_get(&router, "/api/settings/logo", None, &[]).await;
    assert_eq!(anonymous.status(), StatusCode::UNAUTHORIZED);

    // A new logo is a new immutable asset; the earlier one stays readable.
    let second = header_png(640, 200);
    let (status, replaced) = call(
        &router,
        Method::POST,
        "/api/settings/logo",
        upload(&second, "image/png", v + 1),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{replaced}");
    let second_asset = replaced["logo"]["asset_id"].as_str().unwrap().to_string();
    assert_ne!(second_asset, first_asset);
    assert_eq!(replaced["logo"]["width"], 640);
    let frozen = raw_get(
        &router,
        &format!("/api/business-logos/{first_asset}"),
        Some(&cashier),
        &[],
    )
    .await;
    assert_eq!(frozen.status(), StatusCode::OK);
    assert_eq!(
        frozen.headers()[header::CACHE_CONTROL],
        "private, max-age=31536000, immutable"
    );
    assert_eq!(body_bytes(frozen).await, png);
    // Same bytes again reuse the existing asset row.
    let (status, reused) = call(
        &router,
        Method::POST,
        "/api/settings/logo",
        upload(&png, "image/png", v + 2),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(reused["logo"]["asset_id"], first_asset.as_str());

    // Remove clears the pointer only.
    let (status, removed) = call(
        &router,
        Method::DELETE,
        "/api/settings/logo",
        json!({"expected_version": v + 3}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{removed}");
    assert!(removed["logo"].is_null());
    assert_eq!(audit_count(&pool, "settings.logo.remove").await, 1);
    let (status, _) = call(
        &router,
        Method::DELETE,
        "/api/settings/logo",
        json!({"expected_version": v + 4}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let none = raw_get(&router, "/api/settings/logo", Some(&owner), &[]).await;
    assert_eq!(none.status(), StatusCode::NOT_FOUND);
    for asset in [&first_asset, &second_asset] {
        let response = raw_get(
            &router,
            &format!("/api/business-logos/{asset}"),
            Some(&owner),
            &[],
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
    }
    let assets: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM business_logo_assets")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(assets, 2);
    // Assets are immutable even to ordinary SQL.
    for statement in [
        "UPDATE business_logo_assets SET mime='image/jpeg'",
        "DELETE FROM business_logo_assets",
        "TRUNCATE business_logo_assets CASCADE",
    ] {
        assert!(
            sqlx::query(statement).execute(&pool).await.is_err(),
            "{statement}"
        );
    }
    pool.close().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test live_tests_document_settings -- --ignored --test-threads=1"]
async fn live_tests_document_settings_freeze_into_issued_invoices_and_render() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    let (owner, _, _) = staff_fixture(&router, &pool).await;

    // Nothing configured: no issuer_presentation key (unchanged digest shape).
    let plain = post_sale(&router, &owner, "plain").await;
    assert!(
        plain["render_document"]
            .get("issuer_presentation")
            .is_none()
    );
    let plain_sha = plain["render_document_sha256"].clone();

    let v = version(&router, &owner).await;
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/settings/logo",
        json!({"expected_version": v, "logo_base64": PNG_1X1, "logo_mime": "image/png"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call(
        &router,
        Method::PATCH,
        "/api/settings/documents",
        json!({"expected_version": v + 1,
               "payment_details_text": "Bank: QNB\nIBAN QA00 1234",
               "receipt_footer_text": "Thank you for shopping",
               "return_policy_text": "Returns within 7 days.",
               "receipt_shows_reference_notes": true}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let issued = post_sale(&router, &owner, "frozen").await;
    let presentation = issued["render_document"]["issuer_presentation"].clone();
    assert_eq!(presentation["payment_details"], "Bank: QNB\nIBAN QA00 1234");
    assert_eq!(presentation["footer_text"], "Thank you for shopping");
    assert_eq!(presentation["return_policy"], "Returns within 7 days.");
    assert_eq!(presentation["receipt_shows_reference_notes"], true);
    let png = STANDARD.decode(PNG_1X1).unwrap();
    assert_eq!(
        presentation["logo"]["sha256"],
        hex::encode(Sha256::digest(&png))
    );
    assert_eq!(presentation["logo"]["mime"], "image/png");
    let issued_id = issued["id"].as_str().unwrap().to_string();
    let issued_sha = issued["render_document_sha256"].clone();

    // Later settings changes (new text, logo removed, flag off) never alter
    // issued invoices: sealed snapshots are not rebuilt from live settings.
    let v = version(&router, &owner).await;
    let (status, _) = call(
        &router,
        Method::PATCH,
        "/api/settings/documents",
        json!({"expected_version": v, "payment_details_text": "NEW BANK",
               "receipt_footer_text": null, "receipt_shows_reference_notes": false}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call(
        &router,
        Method::DELETE,
        "/api/settings/logo",
        json!({"expected_version": v + 1}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    for (id, sha) in [
        (issued_id.as_str(), &issued_sha),
        (plain["id"].as_str().unwrap(), &plain_sha),
    ] {
        let (_, again) = call(
            &router,
            Method::GET,
            &format!("/api/documents/{id}"),
            Value::Null,
            &owner,
        )
        .await;
        assert_eq!(&again["render_document_sha256"], sha);
    }
    let (_, again) = call(
        &router,
        Method::GET,
        &format!("/api/documents/{issued_id}"),
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(
        again["render_document"]["issuer_presentation"],
        presentation
    );
    // A new sale captures the new state (text only, no logo, no footer).
    let later = post_sale(&router, &owner, "later").await;
    assert_eq!(
        later["render_document"]["issuer_presentation"],
        json!({"payment_details": "NEW BANK", "return_policy": "Returns within 7 days."})
    );

    // Rendered facts: the frozen logo, payment details, policy and footer;
    // the frozen receipt flag shows reference/notes on the Simple receipt.
    let mut tx = pool.begin().await.unwrap();
    let document = load_render_document(&mut tx, &issued_id).await.unwrap();
    tx.commit().await.unwrap();
    let snapshot = crate::document_delivery::snapshot_adapter::from_render_document(
        "legacy-public",
        &document,
    )
    .unwrap();
    let logo = crate::document_delivery::service::frozen_logo(&pool, &snapshot)
        .await
        .unwrap()
        .expect("frozen logo still loads after removal from settings");
    let html = render_html_with_logo(
        &snapshot,
        &ArtifactSelection {
            template: Template::Simple,
            template_version: 1,
            paper: Paper::A4,
        },
        Some(&logo),
    )
    .unwrap();
    assert!(html.contains(&format!("data:image/png;base64,{PNG_1X1}")));
    assert!(html.contains("Bank: QNB\nIBAN QA00 1234"));
    assert!(html.contains("Returns within 7 days."));
    assert!(html.contains("Thank you for shopping"));
    assert!(html.contains("PO-frozen"));
    assert!(!html.contains("NEW BANK"));
    // The plain sale's Simple receipt keeps hiding its reference.
    let mut tx = pool.begin().await.unwrap();
    let plain_document = load_render_document(&mut tx, plain["id"].as_str().unwrap())
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let plain_snapshot = crate::document_delivery::snapshot_adapter::from_render_document(
        "legacy-public",
        &plain_document,
    )
    .unwrap();
    assert!(
        crate::document_delivery::service::frozen_logo(&pool, &plain_snapshot)
            .await
            .unwrap()
            .is_none()
    );
    let plain_html = render_html_with_logo(
        &plain_snapshot,
        &ArtifactSelection {
            template: Template::Simple,
            template_version: 1,
            paper: Paper::A4,
        },
        None,
    )
    .unwrap();
    assert!(!plain_html.contains("PO-plain"));
    assert!(plain_html.contains("img-src 'none'"));
    assert!(!plain_html.contains("Payment details"));
    pool.close().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test live_tests_document_settings -- --ignored --test-threads=1"]
async fn live_tests_document_settings_quote_revision_freezes_presentation_and_public_logo() {
    use crate::domain::sales_work::quote_approval::tests::{fixture, issued};
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let actor = fixture(&pool).await;
    let scope = QuoteBusinessScope {
        business_id: "legacy-public",
        pool: &pool,
    };
    let plain = issued(&scope, &actor, "plain").await;
    assert!(plain.snapshot.issuer_presentation.is_none());
    assert!(plain.render_document.issuer_presentation.is_none());
    assert!(plain.snapshot.quote_number.starts_with("QT-"));

    let version: i32 =
        sqlx::query_scalar("SELECT configuration_version FROM shop_settings WHERE id=1")
            .fetch_one(&pool)
            .await
            .unwrap();
    upload_logo(
        &pool,
        &actor,
        LogoUpload {
            expected_version: version,
            logo_base64: PNG_1X1.into(),
            logo_mime: "image/png".into(),
        },
    )
    .await
    .unwrap();
    patch_document_settings(
        &pool,
        &actor,
        DocumentSettingsPatch {
            expected_version: version + 1,
            payment_details_text: Some(Some("Pay to QNB".into())),
            receipt_footer_text: Some(Some("Thank you".into())),
            return_policy_text: Some(Some("No returns on services.".into())),
            receipt_shows_reference_notes: Some(true),
            quote_number_prefix: Some(Some("qx".into())),
            ..DocumentSettingsPatch::default()
        },
    )
    .await
    .unwrap();
    let revision = issued(&scope, &actor, "branded").await;
    assert!(revision.snapshot.quote_number.starts_with("QX-"));
    let frozen = revision.snapshot.issuer_presentation.clone().unwrap();
    assert_eq!(frozen.payment_details.as_deref(), Some("Pay to QNB"));
    assert_eq!(frozen.footer_text.as_deref(), Some("Thank you"));
    assert_eq!(
        frozen.return_policy.as_deref(),
        Some("No returns on services.")
    );
    assert!(
        !frozen.receipt_shows_reference_notes,
        "receipt flag is sales-only"
    );
    let png = STANDARD.decode(PNG_1X1).unwrap();
    let logo = frozen.logo.clone().unwrap();
    assert_eq!(logo.sha256, hex::encode(Sha256::digest(&png)));
    assert_eq!(
        revision.render_document.issuer_presentation.as_ref(),
        Some(&frozen)
    );

    // Customer link: frozen presentation in the view and the frozen logo bytes
    // through the same bearer proof, over HTTP and in the domain.
    let mut tx = pool.begin().await.unwrap();
    let link = prepare_quote_grant_tx(
        &mut tx,
        &scope,
        &actor,
        &revision.quote_id,
        &QuoteGrantRequest {
            expected_version: revision.version,
            revision_id: revision.revision_id.clone(),
            snapshot_hash: revision.snapshot_hash.clone(),
            recipient_email: "customer@example.com".into(),
            scope: QuoteGrantScope::Approve,
            expires_at: Utc::now() + Duration::minutes(30),
        },
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let token = link.secret.delivery_secret().to_string();

    // Later settings changes and logo removal do not alter the revision.
    let version: i32 =
        sqlx::query_scalar("SELECT configuration_version FROM shop_settings WHERE id=1")
            .fetch_one(&pool)
            .await
            .unwrap();
    crate::domain::document_settings::remove_logo(
        &pool,
        &actor,
        crate::domain::document_settings::LogoRemove {
            expected_version: version,
        },
    )
    .await
    .unwrap();
    patch_document_settings(
        &pool,
        &actor,
        DocumentSettingsPatch {
            expected_version: version + 1,
            payment_details_text: Some(Some("CHANGED".into())),
            ..DocumentSettingsPatch::default()
        },
    )
    .await
    .unwrap();
    let current = get_current_quote_revision(&scope, &revision.quote_id)
        .await
        .unwrap();
    assert_eq!(current.snapshot_hash, revision.snapshot_hash);
    assert_eq!(
        current.render_document_sha256,
        revision.render_document_sha256
    );
    assert_eq!(current.snapshot.issuer_presentation.as_ref(), Some(&frozen));
    let view = view_customer_quote(&scope, &revision.quote_id, &token)
        .await
        .unwrap();
    assert_eq!(view.snapshot.issuer_presentation.as_ref(), Some(&frozen));
    let bytes = customer_quote_logo(&scope, &revision.quote_id, &token)
        .await
        .unwrap();
    assert_eq!(bytes.bytes, png);
    assert!(
        customer_quote_logo(&scope, &revision.quote_id, "not-a-token")
            .await
            .is_err()
    );

    let path = format!(
        "/api/public/businesses/legacy-public/quotes/{}/logo",
        revision.quote_id
    );
    let bearer = format!("Bearer {token}");
    let response = raw_get(
        &router,
        &path,
        None,
        &[(header::AUTHORIZATION, bearer.as_str())],
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
    assert_eq!(
        response.headers()[header::CACHE_CONTROL],
        "private, no-store"
    );
    assert_eq!(response.headers()["referrer-policy"], "no-referrer");
    assert_eq!(body_bytes(response).await, png);
    let missing = raw_get(&router, &path, None, &[]).await;
    assert!(missing.status().is_client_error());
    assert_ne!(missing.status(), StatusCode::OK);
    // A revision without a frozen logo has nothing to serve.
    let plain_view = get_current_quote_revision(&scope, &plain.quote_id)
        .await
        .unwrap();
    assert!(plain_view.snapshot.issuer_presentation.is_none());
    pool.close().await;
}

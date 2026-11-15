use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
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
            serde_json::json!({"username":username,"password":password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

async fn write(
    router: axum::Router,
    method: Method,
    path: &str,
    body: serde_json::Value,
    cookies: &SessionCookies,
) -> axum::response::Response {
    send(
        router,
        json_request(method, path, body, Some(cookies), true),
    )
    .await
}

async fn printers(router: axum::Router, cookies: &SessionCookies) -> serde_json::Value {
    let response = get_authed(router, "/api/label-printers", cookies).await;
    assert_eq!(response.status(), StatusCode::OK);
    json_body(response).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn label_printers_are_shop_wide_versioned_and_catalog_gated() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "label_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "label_owner", "correct-horse-battery").await;
    let created = write(
        router.clone(),
        Method::POST,
        "/api/users",
        serde_json::json!({"username": "label_till", "password": "label-till-1", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "label_till", "label-till-1").await;

    assert_eq!(
        printers(router.clone(), &owner).await,
        serde_json::json!([])
    );

    // A 4-inch printer with a single-row roll and a three-across roll.
    let xprinter = serde_json::json!({
        "brand": " Xprinter ",
        "model": "XP-420B",
        "print_width_mm": 108,
        "rolls": [
            {"width_mm": 100, "height_mm": 50, "gap_mm": 3, "across": 1},
            {"width_mm": 32, "height_mm": 25, "gap_mm": 2.5, "across": 3}
        ],
        "idempotency_key": "printer-xp-1"
    });
    let response = write(
        router.clone(),
        Method::POST,
        "/api/label-printers",
        xprinter.clone(),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let printer = json_body(response).await;
    let id = printer["id"].as_str().unwrap().to_owned();
    assert_eq!(printer["brand"], "Xprinter");
    assert_eq!(printer["version"], 1);
    assert_eq!(printer["print_width_mm"], 108.0);
    assert_eq!(printer["rolls"][1]["gap_mm"], 2.5);
    assert_eq!(printer["rolls"][1]["across"], 3);

    // A retry with the same key returns the same printer; the same key with
    // other details is refused; no key is refused.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/label-printers",
        xprinter,
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    assert_eq!(json_body(response).await["id"], id.as_str());
    let response = write(
        router.clone(),
        Method::POST,
        "/api/label-printers",
        serde_json::json!({
            "brand": "TSC",
            "rolls": [{"width_mm": 60, "height_mm": 40, "gap_mm": 3, "across": 1}],
            "idempotency_key": "printer-xp-1"
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    assert_eq!(
        json_body(response).await["error"]["code"],
        "idempotency_mismatch"
    );
    let response = write(
        router.clone(),
        Method::POST,
        "/api/label-printers",
        serde_json::json!({"brand": "TSC", "rolls": [{"width_mm": 60, "height_mm": 40, "gap_mm": 3, "across": 1}]}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        printers(router.clone(), &owner)
            .await
            .as_array()
            .unwrap()
            .len(),
        1
    );

    // Everyone who prints labels sees the shop's printers.
    let seen = printers(router.clone(), &cashier).await;
    assert_eq!(seen.as_array().unwrap().len(), 1);
    assert_eq!(seen[0]["rolls"].as_array().unwrap().len(), 2);

    // A cashier cannot change them by default.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/label-printers",
        serde_json::json!({"brand": "Zebra", "rolls": [{"width_mm": 60, "height_mm": 40, "gap_mm": 3, "across": 1}], "idempotency_key": "printer-zebra-1"}),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);

    // Validation errors.
    for bad in [
        serde_json::json!({"brand": "  ", "rolls": [{"width_mm": 60, "height_mm": 40, "gap_mm": 3, "across": 1}], "idempotency_key": "printer-bad-1"}),
        serde_json::json!({"brand": "TSC", "rolls": [], "idempotency_key": "printer-bad-2"}),
        serde_json::json!({"brand": "TSC", "rolls": [{"width_mm": 60, "height_mm": 40, "gap_mm": 3, "across": 2}], "idempotency_key": "printer-bad-3"}),
        serde_json::json!({"brand": "TSC", "print_width_mm": 54, "rolls": [{"width_mm": 60, "height_mm": 40, "gap_mm": 3, "across": 1}], "idempotency_key": "printer-bad-4"}),
        serde_json::json!({"brand": "TSC", "rolls": [{"width_mm": 60.125, "height_mm": 40, "gap_mm": 3, "across": 1}], "idempotency_key": "printer-bad-5"}),
    ] {
        let response = write(
            router.clone(),
            Method::POST,
            "/api/label-printers",
            bad.clone(),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{bad}");
        assert_eq!(
            json_body(response).await["error"]["code"],
            "validation_failed"
        );
    }

    // Replacing changes the rolls and bumps the version.
    let path = format!("/api/label-printers/{id}");
    let response = write(
        router.clone(),
        Method::PUT,
        &path,
        serde_json::json!({
            "expected_version": 1,
            "brand": "Xprinter",
            "model": null,
            "print_width_mm": 108,
            "rolls": [{"width_mm": 50, "height_mm": 30, "gap_mm": 2, "across": 2}]
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let replaced = json_body(response).await;
    assert_eq!(replaced["version"], 2);
    assert_eq!(replaced["model"], serde_json::Value::Null);
    assert_eq!(replaced["rolls"].as_array().unwrap().len(), 1);

    // A stale version is a conflict, for change and removal alike.
    let response = write(
        router.clone(),
        Method::PUT,
        &path,
        serde_json::json!({
            "expected_version": 1,
            "brand": "Xprinter",
            "rolls": [{"width_mm": 60, "height_mm": 40, "gap_mm": 3, "across": 1}]
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    let response = write(
        router.clone(),
        Method::DELETE,
        &path,
        serde_json::json!({"expected_version": 1}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CONFLICT);

    let response = write(
        router.clone(),
        Method::DELETE,
        &path,
        serde_json::json!({"expected_version": 2}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    assert_eq!(
        printers(router.clone(), &owner).await,
        serde_json::json!([])
    );

    let audited: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE entity_type = 'label_printer' AND entity_id = $1",
    )
    .bind(&id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audited, 3);
}

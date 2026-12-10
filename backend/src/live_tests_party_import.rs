use crate::db::DatabaseState;
use crate::domain::users::{CreateUserRequest, create_user};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, json_body, json_request, send, wait_until_ready,
};
use crate::{AppState, app, bootstrap_owner};
use axum::http::{Method, StatusCode};
use serde_json::json;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn party_import_is_atomic_authorized_and_retry_safe() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    bootstrap_owner(&pool, "import_owner", "import-owner-test-password")
        .await
        .expect("owner");
    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='import_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    create_user(
        &pool,
        &owner_id,
        CreateUserRequest {
            username: "import_cashier".into(),
            password: "import-cashier-test-password".into(),
            role: "cashier".into(),
            job: None,
        },
    )
    .await
    .unwrap();
    let router = app(AppState::for_tests(DatabaseState::Configured(pool.clone())));
    wait_until_ready(&router).await;
    let owner = cookies_from(
        &send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/login",
                json!({"username":"import_owner","password":"import-owner-test-password"}),
                None,
                true,
            ),
        )
        .await,
    );
    let cashier = cookies_from(
        &send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/login",
                json!({"username":"import_cashier","password":"import-cashier-test-password"}),
                None,
                true,
            ),
        )
        .await,
    );
    let rows = json!([
        {"row_number":2,"display_name":"Import customer","is_customer":true,"is_supplier":false,"notes":"Sample"},
        {"row_number":3,"display_name":"Import supplier","is_customer":false,"is_supplier":true,"notes":""}
    ]);
    assert_eq!(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties/imports/preview",
                json!({"rows":rows}),
                Some(&cashier),
                true
            )
        )
        .await
        .status(),
        StatusCode::FORBIDDEN
    );
    let preview = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/parties/imports/preview",
            json!({"rows":rows}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(preview.status(), StatusCode::OK);
    let preview = json_body(preview).await;
    assert_eq!(preview["issues"], json!([]));
    let body = json!({"rows":rows,"preview_token":preview["preview_token"],"idempotency_key":"sample-import"});
    assert_eq!(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties/imports/commit",
                body.clone(),
                Some(&cashier),
                true
            )
        )
        .await
        .status(),
        StatusCode::FORBIDDEN
    );
    let first = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/parties/imports/commit",
            body.clone(),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(json_body(first).await["parties_created"], 2);
    let replay = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/parties/imports/commit",
            body,
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(json_body(replay).await["replayed"], true);
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM parties")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 2);
    let invalid_rows = json!([
        {"row_number":2,"display_name":"Would otherwise be valid","is_customer":true,"is_supplier":false},
        {"row_number":3,"display_name":"Import customer","is_customer":true,"is_supplier":false}
    ]);
    let invalid_preview = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties/imports/preview",
                json!({"rows":invalid_rows}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    assert_eq!(invalid_preview["issues"].as_array().unwrap().len(), 1);
    let invalid = send(router.clone(), json_request(Method::POST, "/api/parties/imports/commit", json!({"rows":invalid_rows,"preview_token":invalid_preview["preview_token"],"idempotency_key":"invalid-import"}), Some(&owner), true)).await;
    assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM parties")
            .fetch_one(&pool)
            .await
            .unwrap(),
        2
    );
    let changed = send(router.clone(), json_request(Method::POST, "/api/parties/imports/commit", json!({"rows":invalid_rows,"preview_token":invalid_preview["preview_token"],"idempotency_key":"sample-import"}), Some(&owner), true)).await;
    assert_eq!(changed.status(), StatusCode::CONFLICT);
}

use crate::db::DatabaseState;
use crate::domain::users::{CreateUserRequest, create_user};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, get_authed, json_body, json_request, send,
    wait_until_ready,
};
use crate::{AppState, app, bootstrap_owner};
use axum::http::{Method, StatusCode};
use serde_json::json;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn party_archive_retains_history_and_restore_requires_owner() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    bootstrap_owner(&pool, "lifecycle_owner", "lifecycle-owner-test-password")
        .await
        .expect("owner");
    let owner_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username='lifecycle_owner'")
            .fetch_one(&pool)
            .await
            .expect("owner id");
    create_user(
        &pool,
        &owner_id,
        CreateUserRequest {
            username: "lifecycle_cashier".into(),
            password: "lifecycle-cashier-test-password".into(),
            role: "cashier".into(),
            job: None,
        },
    )
    .await
    .expect("cashier");
    let router = app(AppState::for_tests(DatabaseState::Configured(pool.clone())));
    wait_until_ready(&router).await;
    let owner = cookies_from(
        &send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/login",
                json!({"username":"lifecycle_owner","password":"lifecycle-owner-test-password"}),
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
                json!({"username":"lifecycle_cashier","password":"lifecycle-cashier-test-password"}),
                None,
                true,
            ),
        )
        .await,
    );
    let created = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/parties",
            json!({
                "display_name":"Lifecycle customer",
                "is_customer":true,
                "is_supplier":true,
                "phone":"+974 5550 0000",
                "email":"lifecycle@example.invalid",
                "source_context":"sale"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let created = json_body(created).await;
    let party_id = created["id"].as_str().expect("party id");
    assert_eq!(created["phone"], "+97455500000");
    assert_eq!(created["email"], "lifecycle@example.invalid");
    assert_eq!(created["source_context"], "sale");

    sqlx::query("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('lifecycle-period','Lifecycle fixture','1900-01-01','2200-12-31','open')").execute(&pool).await.unwrap();
    let mut fixture = crate::test_support::fixture_transaction(&pool).await;
    for (id, doc_type, status) in [
        ("lifecycle-sale", "sale", "posted"),
        ("lifecycle-purchase", "supplier_purchase", "posted"),
        ("lifecycle-draft", "sale", "draft"),
    ] {
        sqlx::query(
            "INSERT INTO documents (id,doc_type,status,doc_number,party_id,posted_at,created_by_user_id,posted_by_user_id,period_id)
             VALUES ($1,$2,$3,$4,$5,now(),$6,$6,'lifecycle-period')",
        )
        .bind(id)
        .bind(doc_type)
        .bind(status)
        .bind(id)
        .bind(party_id)
        .bind(&owner_id)
        .execute(&mut *fixture)
        .await
        .expect("seed party document");
    }

    fixture.commit().await.unwrap();

    let activity_path = format!("/api/parties/{party_id}/activity");
    let owner_activity = json_body(get_authed(router.clone(), &activity_path, &owner).await).await;
    assert_eq!(owner_activity["rows"].as_array().expect("rows").len(), 2);
    assert_eq!(owner_activity["has_more"], false);
    let cashier_activity =
        json_body(get_authed(router.clone(), &activity_path, &cashier).await).await;
    let visible = cashier_activity["rows"].as_array().expect("cashier rows");
    assert_eq!(visible.len(), 1);
    assert_eq!(visible[0]["doc_type"], "sale");

    let archive_path = format!("/api/parties/{party_id}/archive");
    let archive_body = json!({"expected_name":"Lifecycle customer","reason":"Archived after duplicate profile review"});
    assert_eq!(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &archive_path,
                archive_body.clone(),
                Some(&cashier),
                true,
            ),
        )
        .await
        .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &archive_path,
                json!({"expected_name":"Wrong name","reason":"Archived after duplicate profile review"}),
                Some(&owner),
                true,
            ),
        )
        .await
        .status(),
        StatusCode::CONFLICT
    );
    let archived = send(
        router.clone(),
        json_request(
            Method::POST,
            &archive_path,
            archive_body,
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(archived.status(), StatusCode::OK);
    assert_eq!(json_body(archived).await["is_active"], false);
    let retained = json_body(get_authed(router.clone(), &activity_path, &owner).await).await;
    assert_eq!(retained["rows"].as_array().expect("retained rows").len(), 2);

    let restore_path = format!("/api/parties/{party_id}/restore");
    assert_eq!(
        send(
            router.clone(),
            json_request(Method::POST, &restore_path, json!({}), Some(&cashier), true),
        )
        .await
        .status(),
        StatusCode::FORBIDDEN
    );
    let restored = send(
        router.clone(),
        json_request(Method::POST, &restore_path, json!({}), Some(&owner), true),
    )
    .await;
    assert_eq!(restored.status(), StatusCode::OK);
    assert_eq!(json_body(restored).await["is_active"], true);
    let audit_actions: Vec<String> = sqlx::query_scalar(
        "SELECT action FROM audit_events WHERE entity_id=$1 AND action IN ('party.archive','party.restore') ORDER BY action",
    )
    .bind(party_id)
    .fetch_all(&pool)
    .await
    .expect("audit actions");
    assert_eq!(audit_actions, vec!["party.archive", "party.restore"]);
}

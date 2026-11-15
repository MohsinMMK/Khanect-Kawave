use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send, wait_until_ready,
};

const REGISTER: &str = "kawave.customers.views.v1";
const CHANGED_ELSEWHERE: &str = "These views changed on another device. Reload to see them.";

async fn login(router: axum::Router, username: &str, password: &str) -> SessionCookies {
    let response = send(
        router,
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username":username,"password":password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

/// Saves a set naming the version it replaces; returns the status and body.
async fn save(
    router: axum::Router,
    scope: &str,
    views: Value,
    expected_version: Option<i64>,
    cookies: &SessionCookies,
) -> (StatusCode, Value) {
    let response = send(
        router,
        json_request(
            Method::PUT,
            "/api/database-views",
            json!({
                "register": REGISTER,
                "scope": scope,
                "views": views,
                "expected_version": expected_version,
            }),
            Some(cookies),
            true,
        ),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn sets(router: axum::Router, cookies: &SessionCookies) -> Value {
    let response = get_authed(router, "/api/database-views", cookies).await;
    assert_eq!(response.status(), StatusCode::OK);
    json_body(response).await
}

async fn bootstrap_with_cashier(
    router: &axum::Router,
    pool: &sqlx::PgPool,
    owner_name: &str,
    cashier_name: &str,
) -> (SessionCookies, SessionCookies) {
    bootstrap_owner(pool, owner_name, "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), owner_name, "correct-horse-battery").await;
    let created = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            json!({"username": cashier_name, "password": "view-till-12", "role": "cashier"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), cashier_name, "view-till-12").await;
    (owner, cashier)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn views_are_each_persons_own_and_the_owner_shares_with_the_shop() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier) = bootstrap_with_cashier(&router, &pool, "view_owner", "view_till").await;

    // Nothing is kept until someone saves.
    let empty = sets(router.clone(), &cashier).await;
    assert_eq!(empty["personal"], json!({}));
    assert_eq!(empty["shared"], json!({}));
    assert_eq!(empty["can_share"], json!(false));
    assert_eq!(sets(router.clone(), &owner).await["can_share"], json!(true));

    // Each person's own views are theirs alone; the rest of a view is kept
    // as it was sent. A first save names no version and gets version 1.
    let till_views = json!([
        {"id": "all", "name": "All", "layout": "table", "hidden": ["phone"], "widths": {"name": 240}},
        {"id": "owing", "name": "Owing", "layout": "list", "filters": [{"column": "balance"}]}
    ]);
    assert_eq!(
        save(
            router.clone(),
            "personal",
            till_views.clone(),
            None,
            &cashier
        )
        .await,
        (StatusCode::OK, json!({"version": 1}))
    );
    assert_eq!(
        sets(router.clone(), &cashier).await["personal"][REGISTER],
        json!({"views": till_views, "version": 1})
    );
    assert_eq!(sets(router.clone(), &owner).await["personal"], json!({}));

    // Saving again over version 1 replaces the whole set.
    let fewer = json!([{"id": "all", "name": "Everyone", "layout": "board"}]);
    assert_eq!(
        save(router.clone(), "personal", fewer.clone(), Some(1), &cashier).await,
        (StatusCode::OK, json!({"version": 2}))
    );
    assert_eq!(
        sets(router.clone(), &cashier).await["personal"][REGISTER],
        json!({"views": fewer, "version": 2})
    );

    // Only the owner changes the views shared with the shop; everyone
    // reads them.
    let shop_views = json!([{"id": "shop-1", "name": "Big spenders", "layout": "table"}]);
    assert_eq!(
        save(router.clone(), "shared", shop_views.clone(), None, &cashier)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        save(router.clone(), "shared", shop_views.clone(), None, &owner).await,
        (StatusCode::OK, json!({"version": 1}))
    );
    let seen = sets(router.clone(), &cashier).await;
    assert_eq!(seen["shared"][REGISTER]["views"], shop_views);
    assert_eq!(seen["personal"][REGISTER]["views"], fewer);
    let renamed = json!([{"id": "shop-1", "name": "Top customers", "layout": "table"}]);
    assert_eq!(
        save(router.clone(), "shared", renamed.clone(), Some(1), &owner).await,
        (StatusCode::OK, json!({"version": 2}))
    );
    assert_eq!(
        sets(router.clone(), &owner).await["shared"][REGISTER],
        json!({"views": renamed, "version": 2})
    );
    let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM database_view_sets")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rows, 2);

    // What cannot be a view is refused and changes nothing.
    for bad in [
        json!("all"),
        json!([{"id": "all", "name": "", "layout": "table"}]),
        json!([{"id": "all", "name": "All", "layout": "calendar"}]),
    ] {
        assert_eq!(
            save(router.clone(), "personal", bad, Some(2), &cashier)
                .await
                .0,
            StatusCode::BAD_REQUEST
        );
    }
    let bad_register = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/database-views",
            json!({
                "register": "Not A Key",
                "scope": "personal",
                "views": fewer,
                "expected_version": 2,
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(bad_register.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        sets(router.clone(), &cashier).await["personal"][REGISTER],
        json!({"views": fewer, "version": 2})
    );

    // An empty list forgets the set and answers version 0.
    assert_eq!(
        save(router.clone(), "personal", json!([]), Some(2), &cashier).await,
        (StatusCode::OK, json!({"version": 0}))
    );
    assert_eq!(
        save(router.clone(), "shared", json!([]), Some(2), &owner).await,
        (StatusCode::OK, json!({"version": 0}))
    );
    let cleared = sets(router.clone(), &cashier).await;
    assert_eq!(cleared["personal"], json!({}));
    assert_eq!(cleared["shared"], json!({}));
    // Forgetting a set that is already gone, naming no version, is fine.
    assert_eq!(
        save(router.clone(), "personal", json!([]), None, &cashier).await,
        (StatusCode::OK, json!({"version": 0}))
    );

    // Signed out, nothing is read.
    let anonymous = send(
        router.clone(),
        axum::http::Request::builder()
            .method(Method::GET)
            .uri("/api/database-views")
            .body(axum::body::Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(anonymous.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn an_accountant_shares_views_until_the_owner_turns_schema_manage_off() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "schema_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "schema_owner", "correct-horse-battery").await;
    let created = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            json!({"username": "schema_books", "password": "view-books-12", "role": "accountant"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let accountant = login(router.clone(), "schema_books", "view-books-12").await;

    // An accountant has schema_manage by default, so shares views.
    assert_eq!(
        sets(router.clone(), &accountant).await["can_share"],
        json!(true)
    );
    let shop_views = json!([{"id": "shop-1", "name": "Big spenders", "layout": "table"}]);
    assert_eq!(
        save(
            router.clone(),
            "shared",
            shop_views.clone(),
            None,
            &accountant
        )
        .await,
        (StatusCode::OK, json!({"version": 1}))
    );

    // Once the owner turns it off, shared views are read only for them.
    let accountant_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'schema_books'")
            .fetch_one(&pool)
            .await
            .unwrap();
    let turned_off = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/business/staff/{accountant_id}/permissions"),
            json!({
                "overrides": {"schema_manage": false},
                "expected_permissions_version": 1,
                "current_password": "correct-horse-battery",
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(turned_off.status(), StatusCode::OK);
    let seen = sets(router.clone(), &accountant).await;
    assert_eq!(seen["can_share"], json!(false));
    assert_eq!(seen["shared"][REGISTER]["views"], shop_views);
    assert_eq!(
        save(router.clone(), "shared", json!([]), Some(1), &accountant)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    // Their own views stay theirs to change.
    assert_eq!(
        save(router.clone(), "personal", shop_views, None, &accountant)
            .await
            .0,
        StatusCode::OK
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_stale_view_save_is_refused_instead_of_overwriting_another_device() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, _cashier) =
        bootstrap_with_cashier(&router, &pool, "stale_owner", "stale_till").await;

    // The phone saves first.
    let phone = json!([{"id": "all", "name": "Phone", "layout": "list"}]);
    assert_eq!(
        save(router.clone(), "personal", phone.clone(), None, &owner).await,
        (StatusCode::OK, json!({"version": 1}))
    );

    // The laptop still thinks nothing is saved: its first save is refused.
    let laptop = json!([{"id": "all", "name": "Laptop", "layout": "table"}]);
    let (status, body) = save(router.clone(), "personal", laptop.clone(), None, &owner).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["message"], json!(CHANGED_ELSEWHERE));

    // The phone saves again (version 2); the laptop's save over version 1
    // is stale and refused.
    let phone_again = json!([{"id": "all", "name": "Phone again", "layout": "list"}]);
    assert_eq!(
        save(
            router.clone(),
            "personal",
            phone_again.clone(),
            Some(1),
            &owner
        )
        .await,
        (StatusCode::OK, json!({"version": 2}))
    );
    assert_eq!(
        save(router.clone(), "personal", laptop.clone(), Some(1), &owner)
            .await
            .0,
        StatusCode::CONFLICT
    );
    // Forgetting with a stale version is refused too.
    assert_eq!(
        save(router.clone(), "personal", json!([]), Some(1), &owner)
            .await
            .0,
        StatusCode::CONFLICT
    );
    // An empty list naming no version, while a set exists, is refused.
    assert_eq!(
        save(router.clone(), "personal", json!([]), None, &owner)
            .await
            .0,
        StatusCode::CONFLICT
    );
    // A shared save naming a version, when nothing is shared yet, is refused.
    assert_eq!(
        save(router.clone(), "shared", laptop.clone(), Some(1), &owner)
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(sets(router.clone(), &owner).await["shared"], json!({}));

    // The phone's set is untouched by every refused save.
    assert_eq!(
        sets(router.clone(), &owner).await["personal"][REGISTER],
        json!({"views": phone_again, "version": 2})
    );

    // After reloading, the laptop saves over the version it now knows.
    assert_eq!(
        save(router.clone(), "personal", laptop.clone(), Some(2), &owner).await,
        (StatusCode::OK, json!({"version": 3}))
    );
}

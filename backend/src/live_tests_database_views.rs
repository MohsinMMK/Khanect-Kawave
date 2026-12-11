use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::bootstrap_owner;
use crate::domain::database_views::VIEW_SETS_MAX_PER_OWNER;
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

/// The version a successful save answered.
fn saved_version(answer: (StatusCode, Value)) -> i64 {
    assert_eq!(answer.0, StatusCode::OK, "{}", answer.1);
    let version = answer.1["version"].as_i64().unwrap();
    assert!(version >= 1, "{}", answer.1);
    version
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
    // as it was sent. A first save names no version and gets one.
    let till_views = json!([
        {"id": "all", "name": "All", "layout": "table", "hidden": ["phone"], "widths": {"name": 240}},
        {"id": "owing", "name": "Owing", "layout": "list", "filters": [{"column": "balance"}]}
    ]);
    let first = saved_version(
        save(
            router.clone(),
            "personal",
            till_views.clone(),
            None,
            &cashier,
        )
        .await,
    );
    assert_eq!(
        sets(router.clone(), &cashier).await["personal"][REGISTER],
        json!({"views": till_views, "version": first})
    );
    assert_eq!(sets(router.clone(), &owner).await["personal"], json!({}));

    // Saving again over that version replaces the whole set; the version
    // moves on.
    let fewer = json!([{"id": "all", "name": "Everyone", "layout": "board"}]);
    let second = saved_version(
        save(
            router.clone(),
            "personal",
            fewer.clone(),
            Some(first),
            &cashier,
        )
        .await,
    );
    assert!(second > first);
    assert_eq!(
        sets(router.clone(), &cashier).await["personal"][REGISTER],
        json!({"views": fewer, "version": second})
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
    let shared_first =
        saved_version(save(router.clone(), "shared", shop_views.clone(), None, &owner).await);
    let seen = sets(router.clone(), &cashier).await;
    assert_eq!(seen["shared"][REGISTER]["views"], shop_views);
    assert_eq!(seen["personal"][REGISTER]["views"], fewer);
    let renamed = json!([{"id": "shop-1", "name": "Top customers", "layout": "table"}]);
    let shared_second = saved_version(
        save(
            router.clone(),
            "shared",
            renamed.clone(),
            Some(shared_first),
            &owner,
        )
        .await,
    );
    assert!(shared_second > shared_first);
    assert_eq!(
        sets(router.clone(), &owner).await["shared"][REGISTER],
        json!({"views": renamed, "version": shared_second})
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
            save(router.clone(), "personal", bad, Some(second), &cashier)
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
                "expected_version": second,
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(bad_register.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        sets(router.clone(), &cashier).await["personal"][REGISTER],
        json!({"views": fewer, "version": second})
    );

    // An empty list forgets the set and answers version 0.
    assert_eq!(
        save(
            router.clone(),
            "personal",
            json!([]),
            Some(second),
            &cashier
        )
        .await,
        (StatusCode::OK, json!({"version": 0}))
    );
    assert_eq!(
        save(
            router.clone(),
            "shared",
            json!([]),
            Some(shared_second),
            &owner
        )
        .await,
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
    let shared_first = saved_version(
        save(
            router.clone(),
            "shared",
            shop_views.clone(),
            None,
            &accountant,
        )
        .await,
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
        save(
            router.clone(),
            "shared",
            json!([]),
            Some(shared_first),
            &accountant
        )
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
    let first = saved_version(save(router.clone(), "personal", phone.clone(), None, &owner).await);

    // The laptop still thinks nothing is saved: its first save is refused.
    let laptop = json!([{"id": "all", "name": "Laptop", "layout": "table"}]);
    let (status, body) = save(router.clone(), "personal", laptop.clone(), None, &owner).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["message"], json!(CHANGED_ELSEWHERE));

    // The phone saves again; the laptop's save over the first version is
    // stale and refused.
    let phone_again = json!([{"id": "all", "name": "Phone again", "layout": "list"}]);
    let second = saved_version(
        save(
            router.clone(),
            "personal",
            phone_again.clone(),
            Some(first),
            &owner,
        )
        .await,
    );
    assert!(second > first);
    assert_eq!(
        save(
            router.clone(),
            "personal",
            laptop.clone(),
            Some(first),
            &owner
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    // Forgetting with a stale version is refused too.
    assert_eq!(
        save(router.clone(), "personal", json!([]), Some(first), &owner)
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
        save(
            router.clone(),
            "shared",
            laptop.clone(),
            Some(first),
            &owner
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(sets(router.clone(), &owner).await["shared"], json!({}));

    // The phone's set is untouched by every refused save.
    assert_eq!(
        sets(router.clone(), &owner).await["personal"][REGISTER],
        json!({"views": phone_again, "version": second})
    );

    // After reloading, the laptop saves over the version it now knows.
    let third = saved_version(
        save(
            router.clone(),
            "personal",
            laptop.clone(),
            Some(second),
            &owner,
        )
        .await,
    );
    assert!(third > second);

    // The laptop forgets the set and the phone saves a new one. The new
    // set's version starts past every version the forgotten set had, so a
    // tablet still holding one of them cannot overwrite it.
    assert_eq!(
        save(router.clone(), "personal", json!([]), Some(third), &owner).await,
        (StatusCode::OK, json!({"version": 0}))
    );
    let fresh = json!([{"id": "all", "name": "Fresh", "layout": "board"}]);
    let reborn = saved_version(save(router.clone(), "personal", fresh.clone(), None, &owner).await);
    assert!(reborn > third);
    for stale in [first, second, third] {
        assert_eq!(
            save(
                router.clone(),
                "personal",
                laptop.clone(),
                Some(stale),
                &owner
            )
            .await
            .0,
            StatusCode::CONFLICT
        );
    }
    assert_eq!(
        sets(router.clone(), &owner).await["personal"][REGISTER],
        json!({"views": fresh, "version": reborn})
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_person_keeps_views_on_a_bounded_number_of_lists() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier) = bootstrap_with_cashier(&router, &pool, "cap_owner", "cap_till").await;
    let cashier_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username = 'cap_till'")
        .fetch_one(&pool)
        .await
        .unwrap();

    // The cashier already keeps views on as many lists as allowed.
    sqlx::query(
        "INSERT INTO database_view_sets (id, register, user_id, views, updated_by_user_id)
         SELECT 'cap-' || n, 'kawave.cap-' || n || '.views.v1', $1,
                '[{\"id\": \"all\", \"name\": \"All\", \"layout\": \"table\"}]'::jsonb, $1
         FROM generate_series(1, $2::bigint) AS n",
    )
    .bind(&cashier_id)
    .bind(VIEW_SETS_MAX_PER_OWNER)
    .execute(&pool)
    .await
    .unwrap();

    // A new list is refused with the standard error envelope.
    let views = json!([{"id": "all", "name": "All", "layout": "table"}]);
    let (status, body) = save(router.clone(), "personal", views.clone(), None, &cashier).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], json!("validation_failed"));
    assert!(
        body["error"]["message"]
            .as_str()
            .unwrap()
            .contains(&VIEW_SETS_MAX_PER_OWNER.to_string()),
        "{body}"
    );

    // A first save over a list already kept is another device's change
    // (409), not the limit.
    let stale = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/database-views",
            json!({"register": "kawave.cap-2.views.v1", "scope": "personal", "views": views.clone(), "expected_version": null}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(stale.status(), StatusCode::CONFLICT);

    // A list already kept still saves; forgetting one makes room again.
    let kept = sets(router.clone(), &cashier).await;
    let one = "kawave.cap-1.views.v1";
    let version = kept["personal"][one]["version"].as_i64().unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/database-views",
            json!({"register": one, "scope": "personal", "views": [], "expected_version": version}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    saved_version(save(router.clone(), "personal", views.clone(), None, &cashier).await);

    // Someone else's lists do not count against them.
    saved_version(save(router.clone(), "personal", views, None, &owner).await);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn shared_purchasing_views_are_not_listed_to_a_cashier() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier) =
        bootstrap_with_cashier(&router, &pool, "buying_owner", "buying_till").await;

    let views = json!([{"id": "shop-1", "name": "This week", "layout": "table"}]);
    for register in [
        REGISTER,
        "kawave.purchases.views.v1",
        "kawave.purchase-orders.views.v1",
    ] {
        let response = send(
            router.clone(),
            json_request(
                Method::PUT,
                "/api/database-views",
                json!({"register": register, "scope": "shared", "views": views, "expected_version": null}),
                Some(&owner),
                true,
            ),
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
    }

    // The owner sees every shared set; the cashier only those of lists
    // they can open.
    let owner_sets = sets(router.clone(), &owner).await;
    assert_eq!(owner_sets["shared"].as_object().unwrap().len(), 3);
    let till_sets = sets(router.clone(), &cashier).await;
    let shared: Vec<&String> = till_sets["shared"].as_object().unwrap().keys().collect();
    assert_eq!(shared, vec![REGISTER]);

    // Nor can the cashier change the views the shop shares on a purchasing
    // list.
    let purchases_version = owner_sets["shared"]["kawave.purchases.views.v1"]["version"].clone();
    let refused = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/database-views",
            json!({"register": "kawave.purchases.views.v1", "scope": "shared", "views": [], "expected_version": purchases_version}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(refused.status(), StatusCode::FORBIDDEN);
}

const DASHBOARDS: &str = "kawave.dashboards.v1";

/// A first save of the dashboards set; returns the status.
async fn save_dashboards(
    router: axum::Router,
    scope: &str,
    views: Value,
    cookies: &SessionCookies,
) -> StatusCode {
    send(
        router,
        json_request(
            Method::PUT,
            "/api/database-views",
            json!({"register": DASHBOARDS, "scope": scope, "views": views, "expected_version": null}),
            Some(cookies),
            true,
        ),
    )
    .await
    .status()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn dashboards_keep_their_cards_and_refuse_a_card_off_the_grid() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier) = bootstrap_with_cashier(&router, &pool, "dash_owner", "dash_till").await;
    let overview = json!([{
        "id": "overview", "name": "Overview", "layout": "dashboard",
        "cards": [
            {"id": "owed", "kind": "owed_figure", "w": 3, "h": 2, "x": 0, "y": 0},
            {"id": "collected", "kind": "sales_vs_collected", "w": 8, "h": 4, "x": 0, "y": 2, "period": "12m"}
        ]
    }]);
    assert_eq!(
        save_dashboards(router.clone(), "personal", overview.clone(), &cashier).await,
        StatusCode::OK
    );
    assert_eq!(
        sets(router.clone(), &cashier).await["personal"][DASHBOARDS]["views"],
        overview
    );

    // A card past the twelfth column is refused and nothing is kept.
    let off_grid = json!([{
        "id": "money", "name": "Money", "layout": "dashboard",
        "cards": [{"id": "a", "kind": "payment_mix", "w": 6, "h": 4, "x": 8, "y": 0}]
    }]);
    assert_eq!(
        save_dashboards(router.clone(), "personal", off_grid, &owner).await,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(sets(router.clone(), &owner).await["personal"], json!({}));

    // Sharing a dashboard with the shop needs schema_manage, as views do.
    assert_eq!(
        save_dashboards(router.clone(), "shared", overview.clone(), &cashier).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        save_dashboards(router.clone(), "shared", overview, &owner).await,
        StatusCode::OK
    );
}

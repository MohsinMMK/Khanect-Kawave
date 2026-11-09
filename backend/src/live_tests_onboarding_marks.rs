use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::domain::account_settings::ONBOARDING_MARKS_MAX;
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

async fn put_mark(
    router: axum::Router,
    cookies: &SessionCookies,
    mark: &str,
) -> axum::response::Response {
    send(
        router,
        json_request(
            Method::PUT,
            &format!("/api/account/onboarding/{mark}"),
            serde_json::json!(null),
            Some(cookies),
            true,
        ),
    )
    .await
}

async fn marks(router: axum::Router, cookies: &SessionCookies) -> serde_json::Value {
    let response = get_authed(router, "/api/account/onboarding", cookies).await;
    assert_eq!(response.status(), StatusCode::OK);
    json_body(response).await["marks"].clone()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn onboarding_marks_are_per_person_idempotent_and_resettable() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "onboarding_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "onboarding_owner", "correct-horse-battery").await;
    let created = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({"username": "onboarding_till", "password": "onboarding-till-1", "role": "cashier"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "onboarding_till", "onboarding-till-1").await;

    assert_eq!(marks(router.clone(), &owner).await, serde_json::json!([]));

    // Marking is idempotent and returns the person's list.
    for mark in ["welcome", "tour.shell", "tip.sell", "welcome"] {
        let response = put_mark(router.clone(), &owner, mark).await;
        assert_eq!(response.status(), StatusCode::OK, "{mark}");
    }
    assert_eq!(
        marks(router.clone(), &owner).await,
        serde_json::json!(["welcome", "tour.shell", "tip.sell"])
    );

    // Each person has their own marks.
    assert_eq!(marks(router.clone(), &cashier).await, serde_json::json!([]));
    let response = put_mark(router.clone(), &cashier, "tip.purchase").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        json_body(response).await["marks"],
        serde_json::json!(["tip.purchase"])
    );

    for bad in ["Not%20valid", "2tour", "Tour", &"a".repeat(65)] {
        let response = put_mark(router.clone(), &owner, bad).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{bad}");
        assert_eq!(
            json_body(response).await["error"]["code"],
            "validation_failed"
        );
    }

    // Writes need a session and its CSRF token like every other change.
    let anonymous = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/account/onboarding/welcome",
            serde_json::json!(null),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(anonymous.status(), StatusCode::UNAUTHORIZED);
    let wrong_csrf = SessionCookies {
        cookie_header: owner.cookie_header.clone(),
        csrf: "not-the-csrf-token".to_string(),
    };
    for method in [Method::PUT, Method::DELETE] {
        let path = if method == Method::PUT {
            "/api/account/onboarding/tip.add-item"
        } else {
            "/api/account/onboarding"
        };
        let refused = send(
            router.clone(),
            json_request(
                method,
                path,
                serde_json::json!(null),
                Some(&wrong_csrf),
                true,
            ),
        )
        .await;
        assert_eq!(refused.status(), StatusCode::FORBIDDEN, "{path}");
        assert_eq!(json_body(refused).await["error"]["code"], "csrf_rejected");
    }

    // Show tips again forgets only this person's tips.
    let reset = send(
        router.clone(),
        json_request(
            Method::DELETE,
            "/api/account/onboarding",
            serde_json::json!(null),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(reset.status(), StatusCode::NO_CONTENT);
    assert_eq!(
        marks(router.clone(), &owner).await,
        serde_json::json!(["welcome", "tour.shell"])
    );
    assert_eq!(
        marks(router.clone(), &cashier).await,
        serde_json::json!(["tip.purchase"])
    );

    // The list is capped; a mark already recorded still answers at the cap.
    let cap = ONBOARDING_MARKS_MAX as usize;
    for number in 2..cap {
        let response = put_mark(router.clone(), &owner, &format!("step-{number}")).await;
        assert_eq!(response.status(), StatusCode::OK, "step-{number}");
    }
    assert_eq!(
        marks(router.clone(), &owner)
            .await
            .as_array()
            .unwrap()
            .len(),
        cap
    );
    let full = put_mark(router.clone(), &owner, "one-more").await;
    assert_eq!(full.status(), StatusCode::CONFLICT);
    let again = put_mark(router.clone(), &owner, "welcome").await;
    assert_eq!(again.status(), StatusCode::OK);
}

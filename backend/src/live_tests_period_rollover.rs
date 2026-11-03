use chrono::{Datelike, Days, NaiveDate};

use crate::bootstrap_owner;
use crate::domain::period::open_next_period;
use crate::test_support::{LIVE_DB, OwnedTestPostgres, pin_business_clock_near_noon};

type PeriodRow = (String, NaiveDate, NaiveDate, String, Option<String>);

async fn owner_and_today(pool: &sqlx::PgPool, username: &str) -> (String, NaiveDate) {
    bootstrap_owner(pool, username, "correct-horse-battery")
        .await
        .expect("bootstrap test owner");
    // Business today is read once below; keep it far from midnight.
    pin_business_clock_near_noon(pool).await;
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username = $1")
        .bind(username)
        .fetch_one(pool)
        .await
        .expect("owner id");
    let today: NaiveDate =
        sqlx::query_scalar("SELECT (now() AT TIME ZONE business_time_zone())::date")
            .fetch_one(pool)
            .await
            .expect("business today");
    (actor_id, today)
}

async fn insert_period(pool: &sqlx::PgPool, id: &str, starts_on: NaiveDate, ends_on: NaiveDate) {
    sqlx::query(
        "INSERT INTO accounting_periods (id, name, starts_on, ends_on, status)
         VALUES ($1, $1, $2, $3, 'open')",
    )
    .bind(id)
    .bind(starts_on)
    .bind(ends_on)
    .execute(pool)
    .await
    .expect("insert period");
}

async fn periods(pool: &sqlx::PgPool) -> Vec<PeriodRow> {
    sqlx::query_as(
        "SELECT name, starts_on, ends_on, status, created_by_user_id
         FROM accounting_periods ORDER BY starts_on",
    )
    .fetch_all(pool)
    .await
    .expect("periods")
}

/// The same day and month a year on, written out by hand rather than with the
/// month arithmetic the sweep uses. Never called with 29 February.
fn same_day_next_year(day: NaiveDate) -> NaiveDate {
    NaiveDate::from_ymd_opt(day.year() + 1, day.month(), day.day()).expect("same day next year")
}

/// Moves `day` forward, at most three days, until it is not 29 February or,
/// with `month_day_limit`, its day of the month is at most 28.
fn avoid_month_end_clamp(mut day: NaiveDate, month_day_limit: bool) -> NaiveDate {
    while (day.month(), day.day()) == (2, 29) || (month_day_limit && day.day() > 28) {
        day = day + Days::new(1);
    }
    day
}

async fn open_next_audits(pool: &sqlx::PgPool) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM audit_events WHERE action = 'period.open_next'")
        .fetch_one(pool)
        .await
        .expect("audit count")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn next_period_opens_once_near_the_end_of_the_latest() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    let (actor_id, today) = owner_and_today(&pool, "rollover_owner").await;

    // A year-long period that ends in 10 to 11 days (not a calendar year in
    // general). The next one never starts on 29 February, so its expected end
    // needs no month-end clamp.
    let next_start = avoid_month_end_clamp(today + Days::new(11), false);
    let latest_end = next_start - Days::new(1);
    let latest_start =
        NaiveDate::from_ymd_opt(next_start.year() - 1, next_start.month(), next_start.day())
            .expect("latest start");
    insert_period(&pool, "rollover-latest", latest_start, latest_end).await;

    assert_eq!(open_next_period(&pool, &actor_id).await.expect("sweep"), 1);
    let next_end = same_day_next_year(next_start) - Days::new(1);
    let rows = periods(&pool).await;
    assert_eq!(rows.len(), 2);
    let (name, starts_on, ends_on, status, created_by) = rows[1].clone();
    assert_eq!((starts_on, ends_on), (next_start, next_end));
    assert_eq!(status, "open");
    assert_eq!(created_by.as_deref(), Some(actor_id.as_str()));
    let expected_name = if (next_start.month(), next_start.day()) == (1, 1) {
        next_start.year().to_string()
    } else {
        format!(
            "{} – {}",
            next_start.format("%-d %b %Y"),
            next_end.format("%-d %b %Y")
        )
    };
    assert_eq!(name, expected_name);
    // The latest period is left exactly as it was.
    assert_eq!(
        rows[0],
        (
            "rollover-latest".to_string(),
            latest_start,
            latest_end,
            "open".to_string(),
            None
        )
    );
    assert_eq!(open_next_audits(&pool).await, 1);

    // The new period is far from its end, so a repeat run opens nothing.
    assert_eq!(
        open_next_period(&pool, &actor_id).await.expect("resweep"),
        0
    );
    assert_eq!(periods(&pool).await.len(), 2);
    assert_eq!(open_next_audits(&pool).await, 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn next_period_waits_without_periods_and_far_from_the_end() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    let (actor_id, today) = owner_and_today(&pool, "rollover_idle_owner").await;

    // No period yet: setup opens the first year, the sweep does not.
    assert_eq!(open_next_period(&pool, &actor_id).await.expect("empty"), 0);
    assert!(periods(&pool).await.is_empty());

    let far_end = today + Days::new(60);
    insert_period(&pool, "rollover-far", today - Days::new(300), far_end).await;
    assert_eq!(open_next_period(&pool, &actor_id).await.expect("far"), 0);

    // One day outside the 30-day window still waits; on the window edge it opens.
    sqlx::query("UPDATE accounting_periods SET ends_on = $1")
        .bind(today + Days::new(31))
        .execute(&pool)
        .await
        .expect("move end");
    assert_eq!(open_next_period(&pool, &actor_id).await.expect("edge"), 0);
    assert_eq!(periods(&pool).await.len(), 1);
    assert_eq!(open_next_audits(&pool).await, 0);

    sqlx::query("UPDATE accounting_periods SET ends_on = $1")
        .bind(today + Days::new(30))
        .execute(&pool)
        .await
        .expect("move end");
    assert_eq!(open_next_period(&pool, &actor_id).await.expect("window"), 1);
    assert_eq!(periods(&pool).await.len(), 2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn next_period_catches_up_consecutive_years_to_today() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    let (actor_id, today) = owner_and_today(&pool, "rollover_catchup_owner").await;

    // The shop's last period is a closed calendar year four years back.
    let first_year = today.year() - 4;
    insert_period(
        &pool,
        "rollover-old",
        NaiveDate::from_ymd_opt(first_year, 1, 1).expect("start"),
        NaiveDate::from_ymd_opt(first_year, 12, 31).expect("end"),
    )
    .await;
    sqlx::query(
        "UPDATE accounting_periods SET status = 'closed', closed_at = '2020-01-01T00:00:00Z'
         WHERE id = 'rollover-old'",
    )
    .execute(&pool)
    .await
    .expect("close old period");

    // Every year up to this one opens; next year too once today is within 30 days
    // of 31 December.
    let year_end = NaiveDate::from_ymd_opt(today.year(), 12, 31).expect("year end");
    let last_year = if today >= year_end - Days::new(30) {
        today.year() + 1
    } else {
        today.year()
    };
    let opened = open_next_period(&pool, &actor_id).await.expect("catch up");
    assert_eq!(opened, (last_year - first_year) as usize);

    let rows = periods(&pool).await;
    assert_eq!(rows.len(), (last_year - first_year + 1) as usize);
    for (offset, (name, starts_on, ends_on, status, _)) in rows.iter().enumerate() {
        let year = first_year + offset as i32;
        assert_eq!(*starts_on, NaiveDate::from_ymd_opt(year, 1, 1).unwrap());
        assert_eq!(*ends_on, NaiveDate::from_ymd_opt(year, 12, 31).unwrap());
        if offset == 0 {
            assert_eq!(name, "rollover-old");
            assert_eq!(status, "closed");
        } else {
            assert_eq!(*name, year.to_string());
            assert_eq!(status, "open");
        }
    }
    let closed_at: Option<chrono::DateTime<chrono::Utc>> =
        sqlx::query_scalar("SELECT closed_at FROM accounting_periods WHERE id = 'rollover-old'")
            .fetch_one(&pool)
            .await
            .expect("closed at");
    assert_eq!(
        closed_at.map(|value| value.to_rfc3339()),
        Some("2020-01-01T00:00:00+00:00".to_string())
    );
    assert_eq!(open_next_audits(&pool).await, opened as i64);

    // Caught up: a repeat run opens nothing.
    assert_eq!(
        open_next_period(&pool, &actor_id).await.expect("resweep"),
        0
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn next_period_follows_a_month_or_runs_twelve_months() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    let (actor_id, today) = owner_and_today(&pool, "rollover_length_owner").await;
    let reset = || async {
        sqlx::query("DELETE FROM accounting_periods")
            .execute(&pool)
            .await
            .expect("clear periods");
    };

    // The stub "Open the books" makes (15 Mar to 31 Dec last year) is followed
    // by this calendar year, and next year too once 31 Dec is 30 days away.
    let year = today.year();
    insert_period(
        &pool,
        "rollover-stub",
        NaiveDate::from_ymd_opt(year - 1, 3, 15).expect("stub start"),
        NaiveDate::from_ymd_opt(year - 1, 12, 31).expect("stub end"),
    )
    .await;
    let through = if today >= NaiveDate::from_ymd_opt(year, 12, 1).expect("1 Dec") {
        year + 1
    } else {
        year
    };
    let opened = open_next_period(&pool, &actor_id)
        .await
        .expect("after stub");
    assert_eq!(opened, (through - year + 1) as usize);
    let rows = periods(&pool).await;
    for (offset, (name, starts_on, ends_on, status, _)) in rows[1..].iter().enumerate() {
        let full_year = year + offset as i32;
        assert_eq!(*name, full_year.to_string());
        assert_eq!(
            *starts_on,
            NaiveDate::from_ymd_opt(full_year, 1, 1).unwrap()
        );
        assert_eq!(
            *ends_on,
            NaiveDate::from_ymd_opt(full_year, 12, 31).unwrap()
        );
        assert_eq!(status, "open");
    }

    // One calendar month (same day of the month, one month on) is followed by
    // the next month only; that month ends well outside the 30-day window.
    reset().await;
    let month_start = avoid_month_end_clamp(today + Days::new(21), true);
    let (prior_year, prior_month) = if month_start.month() == 1 {
        (month_start.year() - 1, 12)
    } else {
        (month_start.year(), month_start.month() - 1)
    };
    let (next_year, next_month) = if month_start.month() == 12 {
        (month_start.year() + 1, 1)
    } else {
        (month_start.year(), month_start.month() + 1)
    };
    let latest_start = NaiveDate::from_ymd_opt(prior_year, prior_month, month_start.day())
        .expect("latest month start");
    insert_period(
        &pool,
        "rollover-month",
        latest_start,
        month_start - Days::new(1),
    )
    .await;
    assert_eq!(open_next_period(&pool, &actor_id).await.expect("month"), 1);
    let next_end = NaiveDate::from_ymd_opt(next_year, next_month, month_start.day())
        .expect("next month")
        - Days::new(1);
    let rows = periods(&pool).await;
    assert_eq!(rows.len(), 2);
    assert_eq!((rows[1].1, rows[1].2), (month_start, next_end));
    assert_eq!(
        rows[1].0,
        format!(
            "{} – {}",
            month_start.format("%-d %b %Y"),
            next_end.format("%-d %b %Y")
        )
    );

    // A one-day manual period does not repeat as one-day periods: the next
    // runs twelve months from the day after it.
    reset().await;
    let day = avoid_month_end_clamp(today + Days::new(3), false) - Days::new(1);
    insert_period(&pool, "rollover-day", day, day).await;
    assert_eq!(open_next_period(&pool, &actor_id).await.expect("day"), 1);
    let next_start = day + Days::new(1);
    let rows = periods(&pool).await;
    assert_eq!(rows.len(), 2);
    assert_eq!(
        (rows[1].1, rows[1].2),
        (next_start, same_day_next_year(next_start) - Days::new(1))
    );
    assert_eq!(
        open_next_period(&pool, &actor_id).await.expect("resweep"),
        0
    );
}

use std::env;
use std::net::SocketAddr;

use khanect_api::document_runtime::DocumentRuntime;
use khanect_api::{
    AppState, DatabaseState, app_with_document_runtime, connect_database, load_dotenv, migrate,
    parse_bind_addr, seed,
};
use tokio::net::TcpListener;
use tokio::sync::watch;
use tracing_subscriber::EnvFilter;

fn main() {
    if let Err(error) = load_dotenv() {
        eprintln!("{error}");
        std::process::exit(1);
    }

    run();
}

#[tokio::main]
async fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env())
        .init();

    let database = connect_database(env::var("DATABASE_URL").ok().as_deref());
    // Control plane first on a temporary pool (closed before state pools
    // open), then legacy business migrations + seeds on the legacy pool.
    if let DatabaseState::Configured(pool) = &database {
        if let Ok(url) = env::var("DATABASE_URL")
            && let Err(error) = khanect_api::ensure_control_schema(&url).await
        {
            tracing::error!("control-plane migration failed");
            let _ = error;
            eprintln!("control-plane migration failed");
            std::process::exit(1);
        }
        if let Err(error) = migrate(pool).await {
            tracing::error!("database migration failed");
            let _ = error;
            eprintln!("database migration failed");
            std::process::exit(1);
        }
        if let Err(error) = seed(pool).await {
            tracing::error!("database seed failed");
            let _ = error;
            eprintln!("database seed failed");
            std::process::exit(1);
        }
    }

    // R2=A: periodic expiry sweep. Expiry frees ATP at the instant even if
    // cleanup is delayed; this job only marks expired holds with audit
    // facts. Per-inventory-access sweeps cover correctness between runs.
    // Lane A: every active business sweeps through the tenant registry, not
    // a global default. Legacy public pool first, then each ready managed
    // business through its own pinned tenant pool (bounded cache).
    let state = AppState::from_env(database);
    // Log the effective client-IP source once, so a mistyped proxy flag (for
    // example `True`, which reads as off) is visible in the startup log.
    if !khanect_api::trust_loopback_proxy_value_recognised(
        env::var("KHANECT_TRUST_LOOPBACK_PROXY").ok().as_deref(),
    ) {
        tracing::warn!(
            "KHANECT_TRUST_LOOPBACK_PROXY is not 1, true, TRUE or yes (on) or 0, false, FALSE or no (off); treating it as off"
        );
    }
    tracing::info!(
        trust_loopback_proxy = state.trust_loopback_proxy,
        "client IP for throttles: {}",
        if state.trust_loopback_proxy {
            "right-most X-Forwarded-For entry when the TCP peer is loopback"
        } else {
            "TCP peer"
        }
    );
    if let Some(error) = &state.lifecycle.google_error {
        tracing::warn!("Google sign-in is off: {error}");
    } else if state.lifecycle.google.is_some() {
        tracing::info!("Google sign-in is on");
    }
    if let Some(error) = &state.lifecycle.access_approver_error {
        tracing::warn!("new-shop emails are off: {error}");
    } else if state.lifecycle.approver_mail().is_none() {
        tracing::info!("new-shop emails are off; approve waiting shops with khanect-shop-access");
    }
    if let Some(error) = &state.lifecycle.console_key_error {
        tracing::warn!("the Console is off: {error}");
    } else if state.lifecycle.console_key.is_some() {
        tracing::info!("the Console is on; add operators with khanect-console");
    } else {
        tracing::info!("the Console is off; set KHANECT_CONSOLE_TOTP_KEY to turn it on");
    }
    state.seal_two_factor_secrets().await;
    state.log_product_lookups();
    state.start_ai().await;
    // Validate once, before starting background jobs. Absent delivery flags
    // leave external transport disabled; renderer-only local exports still
    // receive the explicitly configured dependency.
    let document_runtime = match DocumentRuntime::from_env(&state) {
        Ok(runtime) => runtime,
        Err(_) => {
            tracing::error!("document runtime configuration invalid");
            eprintln!("document runtime configuration invalid");
            std::process::exit(1);
        }
    };
    let application = app_with_document_runtime(state.clone(), &document_runtime);
    // C2: bounded lifecycle recovery worker (activation/provisioning
    // retry + sealed-mail drain). Wired here, never started by tests.
    // Log-and-continue ticks; shutdown with the server.
    if let khanect_api::DatabaseState::Configured(_) = &state.control {
        let worker_state = state.clone();
        tokio::spawn(async move {
            khanect_api::lifecycle::run_recovery_worker(worker_state).await;
        });
        // AI questions nobody answers any more, and AI emails to owners. On
        // its own timer, so a long shop sweep never delays it.
        let ai_state = state.clone();
        tokio::spawn(async move {
            let mut timer = tokio::time::interval(std::time::Duration::from_secs(60));
            timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                timer.tick().await;
                ai_state.sweep_ai().await;
            }
        });
        // Settings › Communication emails to staff; idle while mail is off.
        let notify_state = state.clone();
        tokio::spawn(async move {
            khanect_api::email::staff_notifications::run_worker(notify_state).await;
        });
    }
    if let khanect_api::DatabaseState::Configured(pool) = &state.database {
        let sweep_state = state.clone();
        let pool = pool.clone();
        tokio::spawn(async move {
            let mut timer = tokio::time::interval(std::time::Duration::from_secs(60));
            timer.tick().await;
            loop {
                timer.tick().await;
                let actor: Option<String> = sqlx::query_scalar(
                    "SELECT id FROM users WHERE role = 'owner' AND is_active ORDER BY created_at LIMIT 1",
                )
                .fetch_optional(&pool)
                .await
                .ok()
                .flatten();
                if let Some(actor) = actor {
                    let _ = khanect_api::reservations::sweep_expired(&pool, &actor).await;
                    // Next accounting period opens 30 days before the latest one ends.
                    if let Err(error) = khanect_api::open_next_period(&pool, &actor).await {
                        tracing::warn!("next period sweep failed: {error:?}");
                    }
                }
                // Warranties past their end date (shop time zone) read 'expired'.
                if let Err(error) = khanect_api::expire_ended_warranties(&pool).await {
                    tracing::warn!("warranty expiry sweep failed: {error:?}");
                }
                // Expired login and public-route throttle rows: the legacy table here,
                // the control-plane table below. Bounded batches per tick.
                if let Err(error) = khanect_api::sweep_expired_login_throttle(&pool).await {
                    tracing::warn!("login throttle sweep failed: {error:?}");
                }
                // Sign-ins that ended more than SESSION_RETENTION_DAYS ago.
                if let Err(error) = khanect_api::sweep_ended_legacy_sessions(&pool).await {
                    tracing::warn!("session retention sweep failed: {error:?}");
                }
                // Managed businesses, one at a time (fail-closed per
                // business; one bad entry never blocks the rest). The sweep
                // never builds or evicts a cached shop pool (BE-12).
                if let khanect_api::DatabaseState::Configured(control) = &sweep_state.control {
                    if let Err(error) = khanect_api::sweep_expired_login_throttle(control).await {
                        tracing::warn!("control login throttle sweep failed: {error:?}");
                    }
                    // Elapsed signup/resend/forgot cooldowns, bounded batches per tick.
                    if let Err(error) = khanect_api::sweep_expired_cooldowns(control).await {
                        tracing::warn!("request cooldown sweep failed: {error:?}");
                    }
                    if let Err(error) = khanect_api::sweep_ended_control_sessions(control).await {
                        tracing::warn!("control session retention sweep failed: {error:?}");
                    }
                    let ready: Vec<(String, String)> = sqlx::query_as(
                        "SELECT business_id, schema_name FROM kawave_control.businesses WHERE status = 'ready'",
                    )
                    .fetch_all(control)
                    .await
                    .unwrap_or_default();
                    if let Some(base) = sweep_state.connect_options.clone() {
                        for (business_id, schema) in ready {
                            if khanect_api::tenancy::validate_tenant_schema(&schema).is_err() {
                                continue;
                            }
                            // A cached shop is swept through a lease on its
                            // pool (eviction cannot close it mid-sweep); a
                            // cold shop through a one-off connection that
                            // never enters or evicts the shop cache.
                            let sweep = match khanect_api::tenancy::SweepPool::open(
                                &sweep_state.tenants,
                                &base,
                                &business_id,
                                &schema,
                            )
                            .await
                            {
                                Ok(sweep) => sweep,
                                Err(_) => continue,
                            };
                            let shop_pool = sweep.pool();
                            let actor: Option<String> = sqlx::query_scalar(
                                "SELECT id FROM users WHERE role = 'owner' AND is_active ORDER BY created_at LIMIT 1",
                            )
                            .fetch_optional(shop_pool)
                            .await
                            .ok()
                            .flatten();
                            if let Some(actor) = actor {
                                let _ = khanect_api::reservations::sweep_expired(shop_pool, &actor)
                                    .await;
                                if let Err(error) =
                                    khanect_api::open_next_period(shop_pool, &actor).await
                                {
                                    tracing::warn!(
                                        "next period sweep failed for {business_id}: {error:?}"
                                    );
                                }
                            }
                            if let Err(error) =
                                khanect_api::expire_ended_warranties(shop_pool).await
                            {
                                tracing::warn!(
                                    "warranty expiry sweep failed for {business_id}: {error:?}"
                                );
                            }
                            sweep.finish().await;
                        }
                    }
                }
            }
        });
    }

    let addr = match parse_bind_addr(env::var("BIND_ADDR").ok().as_deref()) {
        Ok(addr) => addr,
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    };
    let listener = TcpListener::bind(addr)
        .await
        .unwrap_or_else(|error| panic!("failed to bind {addr}: {error}"));

    // Start one worker only after the listener is bound. The same runtime
    // supplies the HTTP renderer and worker configuration; router middleware
    // remains owned by app_with_document_runtime.
    let (document_shutdown, shutdown_receiver) = watch::channel(false);
    let ending = state.clone();
    let document_worker = document_runtime.worker_enabled().then(|| {
        tokio::spawn(document_runtime.run_worker_until_shutdown(state, shutdown_receiver))
    });
    tracing::info!("khanect-api listening on {addr}");
    let server = axum::serve(
        listener,
        application.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal(document_shutdown.clone(), ending))
    .await;
    // Also stop the worker when serving fails without a shutdown signal. It
    // stops before claiming another unit, allowing an active bounded dispatch
    // to record its result rather than interrupting a provider acceptance.
    let _ = document_shutdown.send(true);
    if let Some(mut worker) = document_worker {
        match tokio::time::timeout(std::time::Duration::from_secs(90), &mut worker).await {
            Ok(Ok(())) => {}
            Ok(Err(_)) => tracing::warn!("document worker stopped unexpectedly"),
            Err(_) => {
                tracing::warn!("document worker shutdown deadline exceeded");
                worker.abort();
                let _ = worker.await;
                // A committed dispatch marker remains for uncertain recovery;
                // cancellation never authorizes an automatic resend.
            }
        }
    }
    server.expect("server error");
}

/// Resolves on Ctrl-C (SIGINT) or, on Unix, SIGTERM (what systemd sends on
/// restart and stop), then tells the document worker to drain and ends live streams. If a handler
/// cannot be installed the process keeps running instead of shutting down.
async fn shutdown_signal(document_shutdown: watch::Sender<bool>, state: AppState) {
    let ctrl_c = async {
        if tokio::signal::ctrl_c().await.is_err() {
            tracing::error!("failed to install Ctrl-C handler");
            std::future::pending::<()>().await;
        }
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut stream) => {
                stream.recv().await;
            }
            Err(_) => {
                tracing::error!("failed to install SIGTERM handler");
                std::future::pending::<()>().await;
            }
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
    let _ = document_shutdown.send(true);
    state.end_live_streams();
}

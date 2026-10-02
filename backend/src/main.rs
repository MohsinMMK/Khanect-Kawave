use std::env;
use std::net::SocketAddr;

use khanect_api::{
    AppState, DatabaseState, app, connect_database, load_dotenv, migrate, parse_bind_addr, seed,
};
use tokio::net::TcpListener;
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
    if let DatabaseState::Configured(pool) = &database {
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
    if let khanect_api::DatabaseState::Configured(pool) = &database {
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

    tracing::info!("khanect-api listening on {addr}");
    axum::serve(
        listener,
        app(AppState::from_env(database)).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await
    .expect("server error");
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}

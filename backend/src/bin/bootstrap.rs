use std::env;
use std::io::{self, Write};

use khanect_api::{
    DatabaseState, bootstrap_owner, connect_database, ensure_control_schema, load_dotenv, migrate,
    seed,
};

fn main() {
    if let Err(error) = load_dotenv() {
        eprintln!("{error}");
        std::process::exit(1);
    }

    run();
}

#[tokio::main]
async fn run() {
    let username = required_env("KHANECT_BOOTSTRAP_USERNAME");
    let password = required_env("KHANECT_BOOTSTRAP_PASSWORD");

    let database = connect_database(env::var("DATABASE_URL").ok().as_deref());
    let DatabaseState::Configured(pool) = database else {
        eprintln!("DATABASE_URL is missing or unusable");
        std::process::exit(1);
    };

    // Control plane on a temporary pool (closed before state use), then the
    // legacy business path. First-owner CLI/domain rules unchanged.
    if let Ok(url) = env::var("DATABASE_URL")
        && ensure_control_schema(&url).await.is_err()
    {
        eprintln!("control-plane migration failed");
        std::process::exit(1);
    }

    if migrate(&pool).await.is_err() {
        eprintln!("database migration failed");
        std::process::exit(1);
    }
    if seed(&pool).await.is_err() {
        eprintln!("database seed failed");
        std::process::exit(1);
    }

    match bootstrap_owner(&pool, &username, &password).await {
        Ok(created_username) => {
            let _ = writeln!(io::stdout(), "created owner {created_username}");
        }
        Err(message) => {
            eprintln!("{message}");
            std::process::exit(1);
        }
    };
}

fn required_env(key: &str) -> String {
    match env::var(key) {
        Ok(value) if !value.is_empty() => value,
        _ => {
            eprintln!("{key} is required");
            std::process::exit(1);
        }
    }
}

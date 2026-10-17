//! Operator command for shop access (`docs/operations.md`, Shop access).
//! Lists shops waiting for approval and approves one by business id.
//! Reads only `DATABASE_URL` from the environment; never loads `.env`,
//! never runs migrations and never prints a code, link or other secret.
use khanect_api::shop_access::{approve_by_command, list_pending};

const USAGE: &str = "khanect-shop-access list\nkhanect-shop-access approve BUSINESS_ID\nSet DATABASE_URL in the environment (the API's environment file). No dotenv and no migrations.";

enum Command {
    List,
    Approve(String),
}

fn parse(arguments: &[String]) -> Result<Command, &'static str> {
    match arguments {
        [command] if command == "list" => Ok(Command::List),
        [command, business_id] if command == "approve" => {
            let business_id = business_id.trim();
            let valid = !business_id.is_empty()
                && business_id.len() <= 128
                && business_id
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '-');
            if valid {
                Ok(Command::Approve(business_id.to_string()))
            } else {
                Err("invalid business id")
            }
        }
        _ => Err("unknown command"),
    }
}

/// One line per shop, tab separated, without control characters.
fn plain(value: &str) -> String {
    value
        .chars()
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect()
}

#[tokio::main]
async fn main() {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    if arguments == ["--help"] {
        println!("{USAGE}");
        return;
    }
    let command = match parse(&arguments) {
        Ok(command) => command,
        Err(error) => {
            eprintln!("{error}\n{USAGE}");
            std::process::exit(2);
        }
    };
    let Some(url) = std::env::var("DATABASE_URL")
        .ok()
        .filter(|url| !url.trim().is_empty())
    else {
        eprintln!("DATABASE_URL is missing");
        std::process::exit(2);
    };
    let pool = match sqlx::postgres::PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(std::time::Duration::from_secs(10))
        .connect(&url)
        .await
    {
        Ok(pool) => pool,
        Err(_) => {
            eprintln!("could not connect to the database");
            std::process::exit(1);
        }
    };
    match command {
        Command::List => match list_pending(&pool).await {
            Ok(shops) if shops.is_empty() => println!("No shops are waiting."),
            Ok(shops) => {
                println!("business_id\trequested_at\temailed\towner_email\tshop");
                for shop in shops {
                    let requested = shop
                        .requested_at
                        .map(|at| at.format("%Y-%m-%d %H:%M UTC").to_string())
                        .unwrap_or_else(|| "still in setup".to_string());
                    println!(
                        "{}\t{}\t{}\t{}\t{}",
                        shop.business_id,
                        requested,
                        if shop.emailed { "yes" } else { "no" },
                        plain(&shop.owner_email),
                        plain(&shop.shop_name)
                    );
                }
            }
            Err(error) => {
                eprintln!("could not list waiting shops ({})", error.code);
                std::process::exit(1);
            }
        },
        Command::Approve(business_id) => match approve_by_command(&pool, &business_id).await {
            Ok(true) => println!("Approved {business_id}."),
            Ok(false) => {
                eprintln!(
                    "{business_id} is not waiting (already approved, or no shop has this id)."
                );
                std::process::exit(1);
            }
            Err(error) => {
                eprintln!("could not approve {business_id} ({})", error.code);
                std::process::exit(1);
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn commands_parse_strictly() {
        assert!(matches!(parse(&args(&["list"])), Ok(Command::List)));
        assert!(
            matches!(parse(&args(&["approve", "0b4c-11ef"])), Ok(Command::Approve(id)) if id == "0b4c-11ef")
        );
        assert!(parse(&args(&[])).is_err());
        assert!(parse(&args(&["approve"])).is_err());
        assert!(parse(&args(&["approve", "a;b"])).is_err());
        assert!(parse(&args(&["list", "extra"])).is_err());
        assert!(parse(&args(&["delete", "x"])).is_err());
    }

    #[test]
    fn output_has_no_control_characters() {
        assert_eq!(plain("Shop\tName\n"), "Shop Name ");
    }
}

//! Server command for Console accounts (`docs/operations.md`, Console
//! accounts). Makes, lists, resets, turns off and turns on operators.
//! Reads only `DATABASE_URL` from the environment; never loads `.env`,
//! never runs migrations and never sees or prints a password, code, token
//! or link: the API's lifecycle worker mails setup links.
use khanect_api::console_operators::{create, disable, enable, list, reset_two_factor};

const USAGE: &str = "khanect-console create EMAIL --name NAME\nkhanect-console list\nkhanect-console reset-two-factor EMAIL\nkhanect-console disable EMAIL\nkhanect-console enable EMAIL\nSet DATABASE_URL in the environment (the API's environment file). No dotenv and no migrations.";

#[derive(Debug, PartialEq, Eq)]
enum Command {
    Create { email: String, name: String },
    List,
    ResetTwoFactor(String),
    Disable(String),
    Enable(String),
}

fn parse(arguments: &[String]) -> Result<Command, &'static str> {
    let email = |raw: &str| {
        let raw = raw.trim();
        if raw.is_empty() || raw.len() > 254 || raw.starts_with('-') {
            Err("invalid email")
        } else {
            Ok(raw.to_string())
        }
    };
    match arguments {
        [command] if command == "list" => Ok(Command::List),
        [command, address, flag, name] if command == "create" && flag == "--name" => {
            let name = name.trim();
            if name.is_empty() {
                return Err("enter a name");
            }
            Ok(Command::Create {
                email: email(address)?,
                name: name.to_string(),
            })
        }
        [command, address] if command == "reset-two-factor" => {
            Ok(Command::ResetTwoFactor(email(address)?))
        }
        [command, address] if command == "disable" => Ok(Command::Disable(email(address)?)),
        [command, address] if command == "enable" => Ok(Command::Enable(email(address)?)),
        _ => Err("unknown command"),
    }
}

/// One value per column, without control characters.
fn plain(value: &str) -> String {
    value
        .chars()
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect()
}

/// A refusal in plain words; anything else by its code only. A macro
/// because the library's error type is reachable but not nameable here.
macro_rules! fail {
    ($what:expr, $error:expr) => {{
        let error = $error;
        if error.status.is_client_error() {
            eprintln!("{}", plain(&error.message));
        } else {
            eprintln!("could not {} ({})", $what, error.code);
        }
        std::process::exit(1)
    }};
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
        Command::Create { email, name } => match create(&pool, &email, &name).await {
            Ok(()) => println!(
                "Made a pending Console account for {}. The setup email goes out within a minute while the API runs with Console email on.",
                plain(&email)
            ),
            Err(error) => fail!("make the account", error),
        },
        Command::List => match list(&pool).await {
            Ok(rows) if rows.is_empty() => println!("No Console accounts."),
            Ok(rows) => {
                println!(
                    "email\tname\trole\tstatus\tauthenticator\tsetup_mail\tcreated\tlast_sign_in"
                );
                for row in rows {
                    println!(
                        "{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}",
                        plain(&row.email),
                        plain(&row.display_name),
                        row.role,
                        row.status,
                        if row.has_authenticator { "on" } else { "off" },
                        if row.setup_mail_due { "due" } else { "-" },
                        row.created_at.format("%Y-%m-%d %H:%M UTC"),
                        row.last_sign_in_at
                            .map(|at| at.format("%Y-%m-%d %H:%M UTC").to_string())
                            .unwrap_or_else(|| "never".to_string()),
                    );
                }
            }
            Err(error) => fail!("list Console accounts", error),
        },
        Command::ResetTwoFactor(email) => match reset_two_factor(&pool, &email).await {
            Ok(()) => println!(
                "Removed the authenticator of {} and signed it out everywhere. A new setup email is due.",
                plain(&email)
            ),
            Err(error) => fail!("reset the authenticator", error),
        },
        Command::Disable(email) => match disable(&pool, &email).await {
            Ok(true) => println!("Turned off {} and signed it out everywhere.", plain(&email)),
            Ok(false) => println!("{} is already off.", plain(&email)),
            Err(error) => fail!("turn the account off", error),
        },
        Command::Enable(email) => match enable(&pool, &email).await {
            Ok(Some(status)) if status == "active" => {
                println!("Turned on {}.", plain(&email))
            }
            Ok(Some(_)) => println!(
                "Turned on {}. It is pending until setup is finished; a setup email is due.",
                plain(&email)
            ),
            Ok(None) => println!("{} is already on.", plain(&email)),
            Err(error) => fail!("turn the account on", error),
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
        assert_eq!(parse(&args(&["list"])), Ok(Command::List));
        assert_eq!(
            parse(&args(&[
                "create",
                "ops@example.qa",
                "--name",
                "Mohsin Khan"
            ])),
            Ok(Command::Create {
                email: "ops@example.qa".to_string(),
                name: "Mohsin Khan".to_string(),
            })
        );
        assert_eq!(
            parse(&args(&["reset-two-factor", "ops@example.qa"])),
            Ok(Command::ResetTwoFactor("ops@example.qa".to_string()))
        );
        assert_eq!(
            parse(&args(&["disable", "ops@example.qa"])),
            Ok(Command::Disable("ops@example.qa".to_string()))
        );
        assert_eq!(
            parse(&args(&["enable", "ops@example.qa"])),
            Ok(Command::Enable("ops@example.qa".to_string()))
        );
        assert!(parse(&args(&[])).is_err());
        assert!(parse(&args(&["create", "ops@example.qa"])).is_err());
        assert!(parse(&args(&["create", "ops@example.qa", "--name", "  "])).is_err());
        assert!(parse(&args(&["create", "ops@example.qa", "Mohsin"])).is_err());
        assert!(parse(&args(&["disable", "--name"])).is_err());
        assert!(parse(&args(&["list", "extra"])).is_err());
        assert!(parse(&args(&["delete", "ops@example.qa"])).is_err());
    }

    #[test]
    fn output_has_no_control_characters() {
        assert_eq!(plain("Ops\tName\n"), "Ops Name ");
    }
}

//! Local operator CLI; deliberately never loads .env or ordinary DATABASE_URL.
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use khanect_api::local_business_upgrade::{
    LocalTarget, PRODUCTION_DATABASE_PORT, UpgradeMode, VerifiedBackup, run,
};

const USAGE: &str = "khanect-migrate-business [--production] --business-id UUID --expected-database NAME --expected-port PORT --expected-latest-version VERSION [--dry-run | --apply --app-paused --backup-file PRIVATE_CUSTOM_DUMP --backup-sha256 SHA256]\nSet KHANECT_LOCAL_MIGRATION_DATABASE_URL explicitly to the owned loopback database. No dotenv, credentials in arguments, schema selector, bootstrap or seeding. Dry-run is the default.\n--production targets the production database on loopback port 55432 and requires --expected-port 55432; without it that port is refused.";
struct Arguments {
    business_id: String,
    database: String,
    port: u16,
    latest_version: i64,
    production: bool,
    apply: bool,
    app_paused: bool,
    backup: Option<PathBuf>,
    backup_sha256: Option<String>,
}
fn parse(arguments: impl IntoIterator<Item = String>) -> Result<Arguments, &'static str> {
    let mut arguments = arguments.into_iter();
    let mut values = BTreeMap::new();
    let mut flags = BTreeSet::new();
    while let Some(name) = arguments.next() {
        match name.as_str() {
            "--dry-run" | "--apply" | "--app-paused" | "--production" => {
                if !flags.insert(name) {
                    return Err("duplicate migration argument");
                }
            }
            "--business-id"
            | "--expected-database"
            | "--expected-port"
            | "--expected-latest-version"
            | "--backup-file"
            | "--backup-sha256" => {
                let value = arguments.next().ok_or("missing migration argument")?;
                if value.starts_with("--") || values.insert(name, value).is_some() {
                    return Err("invalid migration argument");
                }
            }
            _ => return Err("unknown migration argument"),
        }
    }
    let required = |name| {
        values
            .get(name)
            .cloned()
            .ok_or("missing migration argument")
    };
    let apply = flags.contains("--apply");
    let app_paused = flags.contains("--app-paused");
    let backup = values.get("--backup-file").map(PathBuf::from);
    let backup_sha256 = values.get("--backup-sha256").cloned();
    if flags.contains("--dry-run") && apply
        || apply && (!app_paused || backup.is_none() || backup_sha256.is_none())
        || !apply && (app_paused || backup.is_some() || backup_sha256.is_some())
    {
        return Err("apply requires a paused app and verified backup; dry-run never applies");
    }
    let production = flags.contains("--production");
    let port: u16 = required("--expected-port")?
        .parse()
        .map_err(|_| "invalid expected port")?;
    if production != (port == PRODUCTION_DATABASE_PORT) {
        return Err("--production and --expected-port 55432 must be given together");
    }
    Ok(Arguments {
        business_id: required("--business-id")?,
        database: required("--expected-database")?,
        port,
        latest_version: required("--expected-latest-version")?
            .parse()
            .map_err(|_| "invalid expected version")?,
        production,
        apply,
        app_paused,
        backup,
        backup_sha256,
    })
}
#[tokio::main]
async fn main() {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    if arguments == ["--help"] {
        println!("{USAGE}");
        return;
    }
    let args = match parse(arguments) {
        Ok(args) => args,
        Err(error) => {
            eprintln!("{error}\n{USAGE}");
            std::process::exit(2);
        }
    };
    let outcome = async {
        let url = std::env::var("KHANECT_LOCAL_MIGRATION_DATABASE_URL")
            .map_err(|_| khanect_api::local_business_upgrade::UpgradeError::TargetRejected)?;
        let target = if args.production {
            LocalTarget::production(&url, &args.database, args.port, args.latest_version)?
        } else {
            LocalTarget::new(&url, &args.database, args.port, args.latest_version)?
        };
        let mode = if args.apply {
            let backup = VerifiedBackup::from_file(
                args.backup.as_deref().expect("validated apply arguments"),
                args.backup_sha256
                    .as_deref()
                    .expect("validated apply arguments"),
            )?;
            UpgradeMode::Apply {
                backup,
                app_paused: args.app_paused,
            }
        } else {
            UpgradeMode::DryRun
        };
        run(&target, &args.business_id, mode).await
    }
    .await;
    match outcome {
        Ok(report) => println!(
            "{}",
            serde_json::to_string(&report).expect("serializable migration metadata")
        ),
        Err(error) => {
            // Only the typed redacted error reaches output; never a SQLx error,
            // URL, supplied argument, dump path, password or connection options.
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn required() -> Vec<String> {
        [
            "--business-id",
            "00000000-0000-4000-8000-000000000001",
            "--expected-database",
            "owned_fixture",
            "--expected-port",
            "55999",
            "--expected-latest-version",
            "71",
        ]
        .into_iter()
        .map(str::to_owned)
        .collect()
    }
    #[test]
    fn dry_run_is_default_and_arbitrary_schema_or_incomplete_apply_is_rejected() {
        assert!(!parse(required()).unwrap().apply);
        for extra in [
            vec!["--schema", "public"],
            vec!["--apply"],
            vec!["--apply", "--dry-run"],
            vec!["--expected-port", "5433"],
        ] {
            let mut args = required();
            args.extend(extra.into_iter().map(str::to_owned));
            assert!(parse(args).is_err());
        }
        let mut args = required();
        args.extend(
            [
                "--apply",
                "--app-paused",
                "--backup-file",
                "/tmp/private-backup.dump",
                "--backup-sha256",
                "digest",
            ]
            .into_iter()
            .map(str::to_owned),
        );
        assert!(parse(args).unwrap().apply);
    }
    fn production(port: &str) -> Vec<String> {
        let mut args = required();
        args[5] = port.to_owned();
        args.push("--production".to_owned());
        args
    }
    fn with_apply(mut args: Vec<String>) -> Vec<String> {
        args.extend(
            [
                "--apply",
                "--app-paused",
                "--backup-file",
                "/tmp/private-backup.dump",
                "--backup-sha256",
                "digest",
            ]
            .into_iter()
            .map(str::to_owned),
        );
        args
    }
    #[test]
    fn production_mode_is_opt_in_and_bound_to_the_production_port() {
        let dry = parse(production("55432")).unwrap();
        assert!(dry.production && !dry.apply && dry.port == 55432);
        let apply = parse(with_apply(production("55432"))).unwrap();
        assert!(apply.production && apply.apply && apply.app_paused);
        // The production port without the opt-in, and the opt-in on any other
        // port (development, relay or owned), are usage errors.
        let mut unflagged = required();
        unflagged[5] = "55432".to_owned();
        assert!(parse(unflagged.clone()).is_err());
        assert!(parse(with_apply(unflagged)).is_err());
        for port in ["5433", "55200", "55201", "55220", "55490", "55999"] {
            assert!(parse(production(port)).is_err());
            assert!(parse(with_apply(production(port))).is_err());
        }
        let mut duplicate = production("55432");
        duplicate.push("--production".to_owned());
        assert!(parse(duplicate).is_err());
        // Production apply keeps the pause and backup requirements.
        for missing in ["--app-paused", "--backup-file", "--backup-sha256"] {
            let mut args = with_apply(production("55432"));
            let index = args.iter().position(|arg| arg == missing).unwrap();
            let count = if missing == "--app-paused" { 1 } else { 2 };
            args.drain(index..index + count);
            assert!(parse(args).is_err());
        }
    }
}

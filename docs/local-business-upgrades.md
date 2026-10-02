# Explicit local managed-business schema upgrades

This operator CLI upgrades one **already-ready** managed business from the trusted control registry. API startup upgrades legacy `public`; leasing/provisioning an already-ready managed business does not apply its newly pending migrations. Restart/readiness alone is therefore insufficient evidence for Person/Company migration0071.

Source target for this rollout: `7172e2376b83226ae4c83745c6acb2b286f55733` plus the accepted S1 tooling patch. Do not bundle unaccepted migration0072 or use a binary rebuilt from another branch. This tool is separate from the API startup: it never scans all businesses, creates a schema, seeds records, changes business readiness, boots an owner, or applies control/public migrations. There is no schema argument. Canonical UUID → exact internally derived schema must match a ready control row.

## Required checks before touching the durable runtime

The coordinator must first compile/review/test the exact tool on disposable databases. Then the QA owner saves and closes forms and explicitly agrees to the pause. Stop only the existing app supervisor using its approved `start-dev.py stop` procedure; retain the database/container/volume, private environment, accounts, outbox key and captured mail. No protected database, unknown remote, main environment, or concurrent manual QA target may be substituted.

Capture a **complete, private custom-format PostgreSQL backup after the pause**, including control, public and every managed schema. Keep the original source/API binary/snapshot hashes and record the new tool/source hash separately. The durable volume remains `kawave-mobitron-local-pgdata`; nothing is dropped, recreated or seeded. The coordinator loads the approved database URL privately into `KHANECT_LOCAL_MIGRATION_DATABASE_URL`; the tool does not read `DATABASE_URL`, discover dotenv files, or accept credentials in command arguments.

Use a compatible PostgreSQL18 client. Illustrative commands below require the coordinator's privately supplied environment and approved private paths; they are not authorization to execute against Mobitron now. `PGDATABASE` passes credentials through the environment rather than command arguments. Apply is forbidden until the complete backup is readable and the coordinator accepts the paused-target operation.

```sh
umask 077
PGDATABASE="$KHANECT_LOCAL_MIGRATION_DATABASE_URL" pg_dump --format=custom --file "$BACKUP_FILE"
pg_restore --list "$BACKUP_FILE" > "$PRIVATE_BACKUP_LIST"
shasum -a 256 "$BACKUP_FILE"
```

The CLI verifies a regular nonsymlink private file, custom-dump header and exact SHA-256. This proves file identity/format gating, **not completeness, target provenance or successful restore**; backup inspection/restore evidence remains the coordinator's responsibility. No dump contents, connection options, URL, provider credentials or supplied arguments enter tool error output.

## Dry-run, then explicitly accepted apply

Compile from the accepted exact source, freeze/copy the resulting CLI to an owned versioned location, and record SHA-256. The shared Cargo target may contain later migrations; never copy it blindly. New binary name: `khanect-migrate-business`.

```sh
cargo build --locked --bin khanect-migrate-business
```

Invoke the frozen binary with confirmed nonsecret identity/database/forwarded port/version values. For Person/Company, `LATEST_VERSION=71`. Literal loopback IP, an explicit matching URL port/database, no socket/search-path override and the exact bundled latest version are required. Protected ports5433,55200,55201,55220 and55432 are rejected. Four cached pools are not a migration target selector or a commercial tenant cap.

```sh
"$FROZEN_MIGRATION_CLI" \
  --business-id "$BUSINESS_ID" \
  --expected-database "$DATABASE_NAME" \
  --expected-port "$OWNED_DB_PORT" \
  --expected-latest-version "$LATEST_VERSION" \
  --dry-run
```

Default mode is dry-run; missing/duplicate/unknown flags fail closed. Read the JSON `versions_before`, `pending_versions`, `versions_after`, `legacy_public_versions`, `legacy_public_pending_versions`, `control_versions`, business ID/schema and bundled latest version. Dry-run checks canonical binding/current_schema and an intact contiguous checksum-verified tenant ledger, and applies no migration/seed/data write. It temporarily takes the same physical per-business provision advisory lock and a shared registry row lock to keep its observation stable. Unknown, suspended, mismapped or legacy targets are rejected. Missing/dirty/unknown-version/changed-checksum ledgers are rejected rather than manipulated.

Only after coordinator acceptance of the backup, exact CLI binary, dry-run and saved-form pause:

```sh
"$FROZEN_MIGRATION_CLI" \
  --business-id "$BUSINESS_ID" \
  --expected-database "$DATABASE_NAME" \
  --expected-port "$OWNED_DB_PORT" \
  --expected-latest-version "$LATEST_VERSION" \
  --apply --app-paused \
  --backup-file "$BACKUP_FILE" \
  --backup-sha256 "$BACKUP_SHA256"
```

The command retains the physical provision lock, rechecks/locks the trusted ready mapping, pins the dedicated connection at connect time, and calls the existing SQLx business migrator. SQLx retains its database advisory lock, checksums/version ledger and transaction per migration. Pending nontransactional migrations are rejected. Each migration commits separately: a later failure can leave earlier valid migrations applied. The entire command is bounded to120seconds; per-statement/DDL-lock waits are bounded. Error/cancellation closes dedicated sessions and releases their locks. No locked session returns to a shared pool. No rollback/drop/skip/ignore-missing behavior is offered.

Success verifies the target ledger has every compiled version/checksum and reports exact after versions; control/public ledgers must remain unchanged by this command. Run dry-run again to confirm no pending target versions. For migration0071, verify the target `parties.entity_type` column and named person/company constraint using the coordinator's read-only acceptance check. Verify successful0071 in **both** public and Mobitron tenant ledgers before enabling forms; public upgrades remain the separately controlled normal startup path. Tool success does not claim whole application/finance/browser acceptance.

There is no down migration. An old binary lacking an applied version can fail SQLx VersionMissing, so do not promise immediate old-API rollback. Prefer forward repair or retaining the new migration-aware API with an accepted frontend rollback. Restoring the pre-update database is a separate, explicitly approved data-loss decision if anything was saved after that backup. Never delete migration metadata/drop columns to evade the gate.

## Exact tests and remaining evidence

No durable Mobitron operation was performed by S1 while authoring. The following pure guards and owned disposable regression are authored; coordinator-scheduled execution and independent review are required:

```sh
cargo fmt --all -- --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked local_business_upgrade
cargo test --locked --bin khanect-migrate-business
cargo test --locked already_ready_tenant_upgrade_is_dry_then_targeted_and_preserves_other_schemas -- --ignored --test-threads=1
```

The disposable test constructs two already-ready businesses at the previous compiled migration, demonstrates the old provision path leaves them unchanged, checks dry-run/no record writes, upgrades only one, verifies checksummed ledgers and unchanged control/public/other-business records, rejects unknown/suspended targets, and for exact71 checks only the selected tenant gains `entity_type`. Synthetic private dump bytes exercise the verifier; they are not a real backup/restore acceptance claim.

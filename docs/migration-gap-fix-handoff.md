# S1 known migration gap correction

A contact-only release can legitimately apply1–71+74 before historical migrations72/73. The guarded local CLI now validates applied rows by known version and identical checksum instead of positional prefix, reporting72/73 as pending for the unchanged SQLx business migrator.

Base: `35fcf0d7802b96bfe17c5ddff1fcdbd3cffba487`. Worktree/branch: `/Users/mohsinkhan/Documents/Codex/kawave-upgrade-worktrees/migration-gap-fix`, `codex/kawave-upgrade/migration-gap-fix`. Only the existing CLI module/tests and narrow documentation changed; migration/control files, SQLx behavior, locks, target/schema/backup/pause restrictions and actual runtime remain unchanged. The older identity worktree remains clean at a43a395. No new environment variable/dependency is introduced; existing explicit target configuration still applies.

## Authored evidence and requested exact validation

Non-compiling `rustfmt --edition 2024 --config skip_children=true backend/src/local_business_upgrade.rs` and `git diff --check` passed. No unit/DB/build/normal check was executed by S1; coordinator is sole heavy RunOwner and will bind actual results to the committed HEAD. Prior base35fc aggregate evidence does not cover this correction.

```sh
./scripts/verify-local.sh
cd backend
cargo test --locked local_business_upgrade
cargo test --locked --bin khanect-migrate-business
cargo test --locked local_business_upgrade -- --ignored --test-threads=1
```

The existing target/backup/dirty/checksum guards remain. Pure regression `known_gaps_are_pending_after_a_later_checksum_verified_migration` accepts known holes; ledger regression rejects unknown versions, changed checksums, dirty/duplicate/out-of-order rows.

Owned ignored cases (three including the retained already-ready upgrade fixture):

- `already_ready_tenant_upgrade_is_dry_then_targeted_and_preserves_other_schemas` retains normal-prefix compatibility and isolation.
- `known_71_74_gap_retries_pending_72_73_without_rewriting_history` builds real1–71+74 ledgers through SQLx with contact data, checks dry-run preservation, forces72 transactional failure then72 success/73 failure, proves reinspection/retry applies only missing versions and leaves original full ledger rows/contact data/control/public/other business unchanged. Only disposable empty collision fixtures/column names are repaired; no applied ledger or business history is rewritten/deleted.
- `invalid_applied_version_or_checksum_rejects_without_database_mutation` builds genuinely SQLx-applied alternate sources and proves unknown/checksum-invalid ledgers reject both modes without any ledger/record/date-table mutation.

Pending: scheduled exact checks, fresh independent review and coordinator acceptance before any migration/runtime action. Current de3fc21 Mobitron/74 volume/source/data was never read or modified by this authoring task. App/form pause and complete private backup/restore gates remain mandatory for any later apply. SQLx per-migration transaction behavior permits a successful72 to remain when73 fails; this is reported/retried, never erased to imitate whole-batch rollback.

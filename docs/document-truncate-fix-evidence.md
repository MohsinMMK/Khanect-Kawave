# S2 line TRUNCATE review correction

Coordinator review of `8965aa0078796e39f740abaf15c60756cee31e35` found that the
row-level document-line seal did not guard statement-level TRUNCATE. Reserved
migration `0052_document_lines_no_truncate.sql` adds the missing explicit guard
using the existing immutable-ledger rejection function. Historical migrations
0049–0051 are unchanged. This correction does not alter posting/return semantics.

The extended owned-database regression grants the ordinary test role TRUNCATE on
document_lines and its referencing fulfillment_record_lines table, and includes
both tables in the statement. It requires exact SQLSTATE P0001 and the intended
immutability message, followed by unchanged issued-line count. A positive control
disables only the new trigger inside the owned rollback transaction: that exact
ordinary-role statement must then succeed and empty the table. Rollback must
restore both line rows and enabled trigger. FK/privilege rejection therefore
cannot be mistaken for evidence that the guard works.

The original normal/scoped pass evidence is preserved in
[document-implementation-evidence.md](document-implementation-evidence.md) and
its original [source manifest](document-source-manifest.json). Changed source
hashes are in [document-truncate-fix-source-manifest.json](document-truncate-fix-source-manifest.json).

## Validation status

Source authored and `cargo fmt --manifest-path backend/Cargo.toml --all` plus
`git diff --check` passed. Heavy checks have not run for this correction: S1
owns the test slot, and S2 is queued next for the short affected check. No new
container, shared-file/other-lane edit, environment variable or dependency.

Planned exact affected commands, through the coordinator's granted runner:

```sh
cargo fmt --manifest-path backend/Cargo.toml --all -- --check
cargo clippy --offline --manifest-path backend/Cargo.toml --all-targets -- -D warnings
cargo test --offline --manifest-path backend/Cargo.toml document_snapshot -- --include-ignored --test-threads=1 --nocapture
```

The original required normal verification passed; the correction's DB guard is
not accepted until these affected checks run. Combined foundation/security/stock,
S4 issuance, independent review and browser/PDF/delivery gates remain unchanged.

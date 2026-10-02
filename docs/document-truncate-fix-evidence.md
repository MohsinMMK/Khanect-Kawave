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

## Validation results

The short affected run passed on clean exact combined HEAD
`57227930f94b60d4ab655ae43c5eb7852a0ca3a4` (S1 validated foundation `400c008`
plus S2 `8965aa` and correction `1c9bde2`). Grant ID:
`documents-truncate-fix-combined-foundation-02`. S3's parent-identified compiler
PID 73832 was absent before admission. The slot runner recorded the exact HEAD.

Run from the documents worktree:

```sh
python3 /Users/mohsinkhan/Documents/Codex/2026-10-01/task/kawave-baseline-evidence/heavy_slot.py documents -- bash /tmp/kawave-s2-staging/validate-final.sh
```

The temporary script contained exactly:

```sh
set -euo pipefail
cargo fmt --manifest-path backend/Cargo.toml --all -- --check
cargo clippy --offline --manifest-path backend/Cargo.toml --all-targets -- -D warnings
cargo test --offline --manifest-path backend/Cargo.toml document_snapshot -- --include-ignored --test-threads=1 --nocapture
```

Runner exited 0. Formatting and Clippy passed with the zero-warning gate. All
five affected tests passed (three unit and two owned disposable DB tests),
including the ordinary-role TRUNCATE rejection, positive control and row/trigger
restoration. No failed check remains for this correction. Both owned containers
were cleaned up; slot released immediately after completion. No new S2 environment
variable or dependency.

Original normal verification remains preserved in the earlier evidence; the
short correction slot did not rerun all frontend/build/unrelated ignored DB
checks. Aggregate stock, S4 issuance, managed-business artifact access,
independent review and browser/PDF/delivery release gates remain separate.

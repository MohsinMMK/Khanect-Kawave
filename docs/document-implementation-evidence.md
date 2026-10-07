# S2 document identity, numbering and audit evidence

2 October 2026. Isolated branch `codex/kawave-upgrade/documents`, based on
`20d1fe1c284214a435875c5f7eeef5293a59d8d5`. This is preliminary lane evidence,
before S1 foundation and the other lanes are integrated. Source hashes are in
[document-source-manifest.json](document-source-manifest.json); the public DTO,
checksum fixture and consumer boundaries are in [document-contract.md](specs/document-contract.md).

New documents freeze issuer/customer and public financial facts at the existing
posting boundary, allocate locked business-schema/type number series, and append
immutable audit/event work in the same transaction. Existing financial engines,
discount entitlements, stock and AR/AP posting are retained; legacy documents are
never renumbered, reposted or assigned fabricated original identity.

## Exact commands and observed results

Run from `/Users/mohsinkhan/Documents/Codex/kawave-upgrade-worktrees/documents`:

```sh
cargo test --offline --manifest-path backend/Cargo.toml document_snapshot -- --test-threads=1
cargo clippy --offline --manifest-path backend/Cargo.toml --all-targets -- -D warnings
CARGO_BUILD_JOBS=1 cargo test --offline --manifest-path backend/Cargo.toml document_snapshot -- --ignored --test-threads=1 --nocapture
python3 /Users/mohsinkhan/Documents/Codex/2026-10-01/task/kawave-baseline-evidence/heavy_slot.py documents -- ./scripts/verify-local.sh
```

Initial unit command passed (1 unit, 2 DB ignored). Clippy passed. Initial DB suite
passed both tests (4.80 seconds). The DB invocation was admitted by coordinator
slot grant but started directly immediately before the runner path was discovered;
subsequent heavy commands used the runner. No simultaneous DB suite was started.

The required normal verification exited 0: Rust formatting/Clippy and 137 tests
passed (123 ignored), frontend types/lint/design/format passed, 439 tests across
71 files passed, production build passed, and 12 Python script tests passed.
Frontend emitted existing jsdom `scrollTo`/navigation implementation notices;
they did not fail tests. No frontend source was edited.

After the approved S4 allowance-credit predicate follow-up, final affected checks
ran through the same runner:

```sh
python3 /Users/mohsinkhan/Documents/Codex/2026-10-01/task/kawave-baseline-evidence/heavy_slot.py documents -- bash /tmp/kawave-s2-staging/validate-final.sh
```

The temporary runner script contained exactly:

```sh
set -euo pipefail
cargo fmt --manifest-path backend/Cargo.toml --all -- --check
cargo clippy --offline --manifest-path backend/Cargo.toml --all-targets -- -D warnings
cargo test --offline --manifest-path backend/Cargo.toml document_snapshot -- --include-ignored --test-threads=1 --nocapture
```

Final checks exited 0: 5/5 S2 tests passed, including the two disposable DB
regressions (4.69 seconds). Deterministic fixture SHA-256:
`dc3e959b2f02d7e7dbe60cbdde11641d576e61602ecfd0932c4792ebc699f801`.

## What the tests establish

- Twelve concurrent allocators produce unique numbers under the same type lock;
  conflicting pre-existing reserved numbers are skipped without renumbering;
  rollback restores sequence state, other types and a separately pinned schema
  have independent sequences, and existing CR/CDA, SP/SAA and adjustment aliases
  stay compatible. IDs sharing their first eight characters no longer collide.
- Six identical concurrent sales return one document/number, one journal and one
  event. Original receivable is QAR 0.02 exactly once; changed command hash returns
  `idempotency_mismatch` before further effects.
- QAR 0.03 gross less 0.01 discount produces 0.02 total and frozen line net. A
  service return preserves exact discount/net and original service identity.
  Return original_on_account is signed -0.02, separately from residual AR.
- Customer name/contact/archive, service name and issuer/tax configuration changes
  do not change historical render facts or checksum. Register display/search uses
  original party name. Legacy GET stays version 0/legacy_unknown and never writes
  snapshots; staff current-profile fallback is explicitly labelled.
- A forced deferred outbox failure rolls back journal/document/AR/idempotency and
  sequence advance; a retry allocates the original next number.
- Public facts exclude costs, staff memo and journals. Unknown legacy per-line net
  remains null. Checksum fixture is stable and changes with identity.
- Ordinary SQL role with explicit mutation privileges still cannot update/delete/
  truncate audit, update/delete/append sealed document lines, or mutate a render
  snapshot. An audit actor snapshot retains actor ID/name after user removal.
- Unit evidence admits signed AR for sale_credit_note only with `on_account`
  evidence, preserving zero for liability disposition without that evidence.

## Remaining gates and boundaries

No failed check remains on the S2 baseline lane. `verify-local.sh full`, dependency
audits and the 123 unrelated ignored DB tests were not run in this scoped slot.
The final S4 allowance type cannot be issued on baseline until S4's DB constraint
migration is integrated; S4 owns actual credit-cap/disposition integration tests.
S1 managed-business authorization, cross-business artifacts and current revocation
must be validated on the exact combined HEAD. The secondary pinned-schema test
proves numbering namespace independence, not membership authorization.

No direct stock-bearing replay scenario was added here; the service-sale race
proves ledger/AR replay, while existing unit golden costing/discount/return checks
passed. Aggregate stock/financial DB acceptance, independent review, browser/PDF
acceptance and real authorized delivery remain coordinator/lane release gates.
Accountant-journal and warranty paths received approved narrow allocator/capture
calls; they compiled/linted, but their dedicated DB workflows were not run here.

The renderer's commercial totals cover sale/return/purchase and receipt/payment/
deposit/advance families. Other journal/inventory/warranty records are not invoice
artifacts and require a document-kind guard/specialized projection from S5/S1.
S5 was notified that supplier document kinds are supplier_purchase/customer_purchase,
not `purchase`; supplier AP must remain separate from customer AR.

Audit protection is ordinary-role SQL immutability, not cryptographic tamper
evidence: table owners/superusers/privileged migrations can disable guards.
Actor snapshots do not authorize deleting users referenced by other ledger FKs.
The outbox is internal durable work, not automatic email authorization or delivery.
Issuer profile currently supplies only shop_name; other issuer fields stay null.

Both owned disposable containers were cleaned up. Docker inventory afterward
contained only the untouched incumbent signup/sandbox containers. Protected 5433,
5173/8080, backend/.env, incumbent 55200/55201, main, remotes, production and real
mailboxes were untouched. No new environment variables or dependencies.

Implementation is independent Kawave code, with behavior requirements informed by
the supplied pinned Meteroid finalize/snapshot references and Midday numbering/
audit counterexamples. No AGPL implementation code was copied.

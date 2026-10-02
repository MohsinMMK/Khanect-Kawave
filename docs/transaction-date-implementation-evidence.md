# Transaction date implementation evidence

## Foundation milestone

Approved base `9bedf9c9b8c3ba0589e6b0bd7398126bd7f7ed93` merged without reset at `72d752887666b5546030ea11b1887607aa584b64`. Shared conflict resolution retains the exact frozen-base source; S4 credit evidence documents retain their prior contents. Main, other worktrees, protected databases and runtime records were untouched.

Authored reserved migration0072, schema-local economic cursor/context, immutable date facts and dated audit, early admission in 24 enumerated production roots, both ledger paths/stock-only backstops, nested/subledger context validation, period date bounds, strict economic request/date parsing, and current-business date readiness. Every historical HTTP request is rejected in the foundation-only stage until supported root/tender/policy validation is added. Five pure and four isolated-DB regressions are authored.

Executed successfully: `cargo fmt --all --manifest-path backend/Cargo.toml`, `git diff --check`, `python3 /tmp/s4-date-static-check.py` (24 root presence/ordering checks, nine shared require-context checks, no existing financial-row rewrite, source ownership checks). Static evidence `/tmp/kawave-s4-date-foundation-static.json` contains file hashes. These checks do not prove compilation, migration execution or runtime concurrency.

NOT RUN YET: Cargo pure/DB tests, Clippy, normal/full verification and independent source review. Shared heavy slot remains frontend/combined validation; S4 must receive coordinator admission before compilation/tests. Migration/backstops and authored tests are therefore unverified, not ready for runtime rollout or sample-entry acceptance. No new environment variables.

Requested focused scheduled commands from backend/:

```sh
cargo test transaction_date::tests -- --skip foundation_ --nocapture
cargo test transaction_date::tests::foundation_ -- --ignored --test-threads=1 --nocapture
cargo clippy --all-targets -- -D warnings
```

Run required `./scripts/verify-local.sh` from root under coordinator scheduling after the implementation is complete. Full disposable-DB/compatibility suites and independent combined source/browser review remain release gates. Existing SQL-fixture tests that pretend to create legacy posted economic rows after all migrations may need their owning lane to construct pre0072 fixtures instead; never weaken the new production root-admission backstop to accommodate an undated runtime writer.

## Pending supported-history milestone

Supported HTTP envelope/tender/configuration gates, bank-only dated money/source allocations, frozen due dates, effective report/read DTOs, S2 snapshot projection and S5/S6 rendering/UI integration are still pending. Source authoring continues within assigned ownership; no 160-history records have been entered.

## First scheduled foundation run and fixes

Exact clean5f62df494cecd234101985fd8d33b35f650530a2 tested in coordinator-owned historical-check via grant s4-date-foundation-18. Format passed; pure-test compilation exited101 with E0433 in nested payments::credits module and E0425 for stocktake guard before transaction declaration. No tests executed; DB and Clippy were not reached. Manifest `/tmp/kawave-s4-date-foundation-5f62df4/manifest.json` confirms exact source remained stable. Runner ended and shared heavy lock was absent; no DB containers were launched.

Fixed owned source: credit admission uses `crate::domain::transaction_date`; stocktake admission now follows actual idempotency replay and transaction declaration, before location/session/cost reads. Parent also assigned narrow date-only http/business.rs edits for milestone2. Format/static checks follow; compilation/DB/Clippy need a new scheduled exact-commit run. This failure is not an aggregate pass or release approval.

## Corrected foundation run

Coordinator grant21 ran exact clean383aa08 in historical-check. Formatting and five pure tests passed. Four DB tests failed at migration0072 before fixture assertions: PostgreSQL rejected unquoted `day` as the initialization alias. Clippy was not reached. `/tmp/kawave-s4-date-foundation-383aa08/manifest.json` proves source stability and terminal101; the coordinator released the slot and cleaned all owned containers. The owned migration now uses `economic_day`, pending a new pinned run.

## Supported history source milestone

Authored seven strict HTTP envelopes and corresponding dated domain wrappers while retaining native structs and omitted-field hashes; schema-local admission records server Qatar today to classify historical commands even across midnight. Bank-first historical sale/supplier-purchase/opening/receipt/payment/deposit/advance roots validate current authority, reason, period, chronology and policy under existing locks. Nested financial/stock/allocation effects inherit one date/sequence. New terms use effective date plus frozen terms. Live document/report projections and financial filters/order/cursors use effective dates; actual recorded timestamps remain intact. S2 owns frozen render fields/migration0073; S5/S6 own rendering/UI and their verification.

Seven pure tests and nine disposable-DB tests are now authored in transaction_date_tests.rs. New DB regressions cover real bank opening, pack rounding/final depletion (3.33+6.67), later intake preserving prior COGS, June P&L and paged sales reports, old native hash replay after upgrade/later cursor/closed period, immutable legacy snapshot/due facts, Qatar midnight fallback, partial receipt, deposit/advance children, separate supplier AP/customer AR, policy/role exclusions without partial effects, authenticated strict HTTP errors/readiness and cashier redaction. These new tests are unexecuted. Source authoring is not release approval. No runtime records were entered and no environment variables added.

Pending coordinator-granted exact-commit commands:

```sh
cargo fmt --all -- --check
cargo test --locked transaction_date::tests -- --nocapture
cargo test --locked transaction_date::tests -- --ignored --test-threads=1 --nocapture
cargo clippy --locked --all-targets -- -D warnings
./scripts/verify-local.sh
```

Aggregate DB/browser/tenant/snapshot-render compatibility, independent source review and runtime rollout remain coordinator release gates. Existing pre0072 SQL fixtures must be modeled before the migration rather than weakening runtime admission. No protected runtime/production changes or historical sample entry have occurred.


## Aggregate source-review corrections

Aggregatea253bfc stopped in normal verification at compilation/Clippy before unit/frontend/DB/PDF/build phases. Scoped S4 corrections retain six omitted-date compatibility entry points with per-function non-test dead-code annotations, remove unnecessary due-cursor as_deref, and fix independent HIST-P2-002. Stock-age anchor validation now resolves the current scoped device with the same latest qualifying lateral inbound result as the report, permits verified absent inbound/null cursors, and rejects missing/out-of-scope devices or changed actual anchors. An owned DB regression traverses a dated row followed by three null-inbound rows and tests genuinely missing, no-longer-current, forged-null and superseded-inbound anchors. Source formatting/diff checks are separate; this new regression awaits the coordinator's next pinned aggregate run and independent rereview. Runtime6e/71 unchanged.

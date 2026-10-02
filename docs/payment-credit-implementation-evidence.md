# S4 payment/credit validation evidence

The payments branch extends existing receipts, allocations, deposits, advances,
returns and journals with original-linked monetary allowances. It preserves
stock/cost posting, separate customer AR/supplier AP and recorded refund evidence;
credit issuance never proves cash refunded or a provider charged.

## Exact tested source

All final runs below tested clean HEAD
`75ff03c04b9bf40b6a9248f3d5f40d2926200424`, on
`codex/kawave-upgrade/payments` at
`/Users/mohsinkhan/Documents/Codex/kawave-upgrade-worktrees/payments`.
The subsequent evidence-only commit changes documentation/manifest metadata,
not tested Rust or SQL. Coordinator-imported mounted dependency checkpoint is
`931c09e4a02ad39650193b6bfb5c20166f348eeb`: accepted S1 foundation/feature,
S2 snapshot/0052 guard and S1-authored credit/balance adapters.
Original baseline is `20d1fe1c284214a435875c5f7eeef5293a59d8d5`.

S4-owned migrations 0057/0058 are used; 0059–0060 remain unused. No new application
environment variable/dependency, account snapshot, main edit, frontend edit,
production action or provider experiment. Owned source hashes are in
`payment-credit-source-manifest.json`.

## Observed commands and results

The coordinator's `heavy_slot.py payments -- COMMAND` serialized every heavy
run with target `/tmp/kawave-payments-check-target`, build jobs 2 and DB test
threads 1. Per-phase JSON records include exact HEAD, command, exit code, asserted
case count and empty dirty status both before and after execution.

| Command from repository root | Observed result |
| --- | --- |
| `cargo test --locked --manifest-path backend/Cargo.toml live_tests_payments_upgrade -- --list` | Exit 0; exact eleven nested case names asserted |
| `cargo test --locked --manifest-path backend/Cargo.toml domain::payments::credits::tests` | Exit 0; 3 passed |
| `cargo test --locked --manifest-path backend/Cargo.toml accepted_terms_tests` | Exit 0; 1 passed |
| `cargo test --locked --manifest-path backend/Cargo.toml live_tests_payments_upgrade -- --ignored --test-threads=1` | Exit 0; 11 passed, 0 failed, 0 ignored; 34.12 s |
| `cargo test --locked --manifest-path backend/Cargo.toml document_snapshot -- --include-ignored --test-threads=1` | Exit 0; 5 passed, including 2 owned DB cases; 4.58 s |
| `cargo test --locked --manifest-path backend/Cargo.toml -- --test-threads=1` | Exit 0; 203 passed, 204 ignored; 10.14 s |
| `./scripts/verify-local.sh` | Exit 101: fmt passed, Clippy stopped on three missing-production-consumer errors below |
| `git diff --check` | Passed |

The four S4 pure tests and three S2 snapshot pure tests are included in the 203
unit total; counts must not be added as if they were distinct extra cases.
Ignored tests in the default unit run are not DB acceptance.
Logs and per-phase metadata:
`/tmp/kawave-s4-validation-75ff03c04b9b/{list,pure,terms,db,snapshot,unit,normal}.{log,json}`.
The earlier `ad7e29a002952ee4c9577cd999ac0c363dd544c9` DB run executed 11 cases
and passed 10; the remaining fixture supplied a promotion-replacement reason for
an ordinary discount. Commit 75ff03c corrected only that fixture/manifest, then
the complete eleven-case suite passed. Earlier results remain in
`/tmp/kawave-s4-validation-ad7e29a00295`; they are not presented as the final pass.

## Exact owned DB coverage

Runtime prefix is `domain::subledger::live_tests_payments_upgrade::`.
Registration is already nested through the owned subledger module; a root-level
registration would duplicate cases and break their `super` references.

1. `accepted_terms_override_current_policy_preserve_unknown_and_credit_provenance`
2. `allowance_and_returns_preserve_original_rounding_and_stock`
3. `concurrent_credit_issues_and_payment_race_use_the_same_original_lock`
4. `credit_draft_issue_replay_cancel_and_return_share_exact_entitlement`
5. `deposits_advances_and_dual_party_ar_ap_reconcile_independently`
6. `money_waits_for_party_before_locking_posting_period`
7. `opposite_batch_order_serializes_across_posting_periods`
8. `paid_credit_creates_liability_and_separate_refund_evidence`
9. `return_vs_receipt_and_ambiguous_original_roll_back`
10. `reversal_vs_receipt_cannot_erase_an_allocation`
11. `split_receipts_and_two_allocations_racing_preserve_residual`

These verify current residual caps and exact allocation drillthrough, split
bank/card recorded tenders, competing allocations/credits/payments/returns,
ambiguous-original rollback, reversed-document dependencies, draft/issue/cancel
version and replay guards, customer credit liability plus a separate refund,
deposits/advances with a dual-role party, balanced journals and preserved stock
quantity/value. The QAR 1.01 rounding fixture issues a 0.34 allowance, then
returns 0.22 and the exact final 0.45; all original quantity/value returns.
Stored S2 credit render facts retain positive allowance with zero quantity/price,
correct signed AR versus liability-zero-AR, no public cost field, no tax and
immutability after the later refund.

The party/period regression observes a blocked party and uses period NOWAIT
before releasing it. S4 guards party references before period/tender locks;
reversals include journal parties even when the original header has no party.
Accepted terms tests distinguish accepted 7 days, accepted unknown and current
60 days, derive due dates from actual posting UTC date, change current terms to
90 days and verify a subsequent credit inherits original accepted provenance.
S3's end-to-end accepted revision/fulfillment linkage remains a separate gate.

## Blocker and required continuation

Required normal verification failed at Clippy because production currently has
no caller for `AcceptedQuoteTerms`, `AcceptedQuoteTerms::new` and
`insert_entry_with_accepted_terms`. All three diagnostics are dead-code errors;
no allowance or blanket lint exemption was introduced. Backend default unit,
frontend and Python stages were not reached by that script. The Rust unit stage
was independently run as recorded above; frontend/Python checks were not run by
S4. Normal verification is **not passed**.

S2 must consume the already implemented explicit interface after server-loading
S3's accepted commercial facts on the internal fulfillment path:

```rust
let accepted_terms = subledger::AcceptedQuoteTerms::new(
    accepted.render_document.terms.payment_terms_days,
)?;
subledger::insert_entry_with_accepted_terms(
    tx, party_id, "receivable", document_id, journal_id,
    positive_on_account_amount, accepted_terms,
).await?;
```

An accepted None stays NULL due/days with source `accepted_quote_revision`;
no accepted revision continues through unchanged `insert_entry`.
Migration 0058 and this interface are S4-owned; S2 owns the sale consumer,
accepted issuer/customer header and offered-text/customer-reference snapshot.
See `payment-credit-contract.md` for the exact narrow contract.
After controlled import, rerun normal verification and affected combined quote,
payment and snapshot tests on the new exact HEAD.

S1-authored mounted adapters compiled, but managed two-business HTTP/capability,
CSRF, cashier denial, public-projection and browser assertions remain integration
gates. Independent review, aggregate migrations/restore/tenant/financial/browser,
load/recovery, real delivery and publication remain coordinator-owned.
No independent final review or production acceptance is claimed.

## Cleanup and ownership

All runners completed. The heavy-work lock is absent and read-only process
inventory found no Cargo/rustc/Clippy process. Docker inventory contains only the
unchanged incumbent `khanect-signup-preview-20261001` on 55201 and
`khanect-sandbox-codex-20261001-2209` on 55200; no owned test container remains.
Protected 5433, services 5173/8080 and backend/.env were untouched.
S4 has no more heavy runs planned until the missing S2 consumer is imported.

Automatic approval review previously rejected S4 adding an HTTP handler because
S1 owns that surface. No rejected HTTP edit landed or was bypassed; coordinator
later imported S1-authored adapters. Parent-message attempts returned
`An earlier turn submission is not yet confirmed`; this evidence and final
handoff report the concrete S2 interface, blocker and slot release.

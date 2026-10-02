# S4 implementation milestone: validation pending

The isolated payments branch implements original-linked monetary allowances and
serializes existing allocation/reversal/return balance mutations. It preserves
the existing journal, receipts, deposits, advances, supplier AP, stock and refund
services; issuance never claims provider charging or money refunded.

## Exact source and completed checks

Worktree `/Users/mohsinkhan/Documents/Codex/kawave-upgrade-worktrees/payments`,
branch `codex/kawave-upgrade/payments`, baseline
`20d1fe1c284214a435875c5f7eeef5293a59d8d5`. Source hashes are in
`payment-credit-source-manifest.json`; no account snapshots, main files, frontend
or another lane's files were edited. Reserved migrations 0057/0058 are used; 0059–0060
remain unused. No new dependencies or environment variables.

Passed after the final Rust/source edits:

```sh
cargo fmt --manifest-path backend/Cargo.toml --all -- --check
git diff --check
```

Rustfmt parsed all Rust source. This is not compilation or financial acceptance.
No Cargo compile/clippy/unit/DB suite, browser, deployment or protected database
operation was run in this lane. Eleven ignored disposable DB regressions and four
pure tests are implemented; all remain unexecuted pending the coordinator's slot.

## Required continuation

Static follow-up after checkpoint `da8279245700e5ded777935e5488bc110ce35448`
found a party/period inversion: sale's party FOR UPDATE precedes period locking,
while a late document INSERT party FK could wait after acquiring the period.
S4 now takes shared party guards before balance/tender/period locks. Reversal
includes every original journal party, even when its document header has none.
The tenth DB regression observes a blocked party, then probes the period with
NOWAIT before releasing it. S2 stored-render assertions also check positive
allowance with zero quantity/price, negative AR versus zero AR for liability,
and unchanged issue facts after a separate refund. These tests remain pending.

Import accepted S1 foundation and S2 document snapshot commits through the
coordinator. S2 compatibility commit is
`8965aa0078796e39f740abaf15c60756cee31e35`; its subsequent reserved 0052
document-line truncate review fix also needs the coordinator's acceptance.
Run normal `./scripts/verify-local.sh`, then scoped
`cargo test live_tests_payments_upgrade -- --ignored --test-threads=1` and S2
combined snapshot/credit issuance evidence using the lane-owned disposable DB
runner. Source/HEAD must match the exact granted slot. Do not reuse protected
port 5433 or shared writable Cargo targets.

S1 needs to mount the exact services/routes and authorization specified in
`payment-credit-contract.md`. Domain credit capability checks exist; HTTP
tenant/capability/CSRF and cross-business/cashier denial assertions remain
integration requirements. S6 needs the domain/live balance contract and S2 safe
render snapshot, never this internal staff credit DTO for public export.

Automatic approval review rejected a proposed new S4 HTTP handler because S1
owns HTTP/module mounting. The entire attempted patch was rejected; no HTTP
file landed. Authorized domain, migration and contract work continued; no
workaround or cross-owner edit was made.

Parent-thread message attempts failed with `An earlier turn submission is not
yet confirmed`; this saved milestone and final handoff provide the concrete
deliverables and slot request. No independent review, aggregate release gate or
publication success is claimed. Parent/coordinator owns those stages.

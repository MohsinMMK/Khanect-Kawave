# CI implementation evidence and integration boundary

Validated code: `9520c0be9a05a38c5e4dc5213e9abb3d16cc7e15`, based on
`e2787923dffaf7f2e63088f3b0f810106b925bfa`. This evidence-only follow-up changes
no implementation. [Source manifest](ci-implementation-source-manifest.json)
records freshly recovered source SHA-256 values and captured execution facts.

## Completed checks

Final clean code passed `bash scripts/verify-local.sh`: 280 Rust tests (279 library
plus one CLI), 630 frontend tests across100files and32Python regressions, plus
formatting, zero-warning Clippy, type/lint/design checks and frontend build.
Both dependency audits passed with zero reported vulnerabilities. Actionlint1.7.12,
Bash syntax, exhaustive compiled ignored-inventory preflight, merge-group aggregate
gate and diffcheck passed. Final normal command took130.841seconds.

The earlier frozen `2ace970e9a699a93c005e54bc0e7f4db4cdccfed` composed full run
passed all253ignored integrations exactly once through serial exact-test shards:
62/63/64/64 tests, each exit0. Its aggregate gate passed, source remained clean,
and all owned test containers were removed. It ran from12:14:48.892624UTC to
12:31:31.816891UTC on3October2026, about16m43s. Shard durations were
215.825/216.087/221.436/219.744seconds, about14m33s in total, serialized locally.

Final preflight on9520c0b checked that the compiled integration binary SHA-256
and sorted253-test inventory were identical to that full-run binary. It completed
exit0; the app and test tree is unchanged across the full-tested/code/current-main
commits. Repeating unchanged Docker tests was therefore unnecessary. The full-run
and final-comparison facts are captured terminal results, not a new GitHub run.

The coordinator reports independent textual PASS on9520c0b with all three P2
findings closed: criticalauth/team/settings fallback, ambiguous merge-base fallback,
and merge-group full validation with packaging excluded. A local report file was
not confirmed after reconnect; this page does not invent one.

## Artifact recovery limit

The Mac disconnected after checks finished. On reconnect, the original
`/tmp/kawave-ci-evidence-*` logs/binaries, checker and build cache were absent.
This record preserves completion facts from captured tool output, not recreated
raw logs. The original literal integration-binary checksum is unavailable and is
explicitly null in the manifest. Fresh source-file SHA-256 values were recovered
from the intact committed checkout. Do not claim that missing raw artifacts have
been independently re-inspected. No tests were rerun for evidence bookkeeping.

## Policy and timing interpretation

[CI verification](ci-verification.md) defines the exact routing and release policy.
Main/manual/tag/merge-group validation remains full. Both audits always run.
Main pushes and manual-main retain optimized exact-SHA packages; v-tags must
reference main history. PRs and merge groups never package. Manual other branches
validate fully without packaging. No queue or branch-protection setting changes.

Earlier successful Linux run37112099902 took26m17s, including16m02s serial
integration work and4m35s optimized compilation. New hosted timing is unmeasured.
Rough warm-cache projections are3–5min for narrowfrontend PRs,6–10min for full
PR/queue checks, and10–15min through main packaging. These are projections from
prior timings and balanced shard weights, not speedup claims. First authorized
GitHub execution must validate Linux inter-runner portability, job selection,
required-check behavior and cold/warm cache timing. No paid runner upgrade exists.

## Current integration state

At evidence recording, local and remote main were33604af, with newer IMEI
release/status docs. The application tree matches the CI branch; only CI work is
unmerged. Preserve that main documentation during integration, especially
`docs/release.md`. Review the one remaining CI branch against latestmain, integrate
only after authorization, review/check the combined result, then publish after
explicit authorization. No merge, push, branch/worktree deletion, deployment,
credential/security setting or runtime/business-data change was performed here.

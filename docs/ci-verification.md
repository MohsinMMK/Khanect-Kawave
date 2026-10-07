# Change-aware verification and release policy

## Required gate and release availability

`Verify and package main` runs on PRs targeting main, main pushes, `v*` tag
pushes, merge-group checks_requested and manual dispatch. There is no whole-workflow path filter. The existing
`verify` check identity becomes an always-running aggregate: classifier success,
mandatory Python/security success, successful selected lanes, and skipped
unselected lanes are required. Failures, cancellations, missing jobs and
unexpected skips fail the gate. No remote branch-protection or merge-queue setting changes; subscription does not
assume a queue is enabled.

Main, tag, merge-group and manual runs always select the full suite. Backend, frontend,
Python and security run independently. Both lockfile audits run on every event,
including docs-only PRs. Integration shards wait for a single compiled backend
test executable. No useful tests or assertions are removed.

Optimized Linux compilation and packaging run separately after the full gate.
Main pushes and manual dispatch on main still produce `kawave-linux-${SHA}`;
`v*` tags do so only if the tagged commit is in main history. Manual dispatch
on another branch validates fully without packaging. PRs and merge groups never compile/package
an optimized release. The tested release event/ref allowlist is push/manual on
main or v-tags; adding an event cannot accidentally enable packaging. Frontend assets come from the same run and SHA; the
packager retains source identity and file hashes. Release optimization settings
are unchanged. A successful verify check alone does not mean release packaging
passed. No workflow step deploys or accesses runtime credentials or shop data.

Same-ref concurrency cancellation remains enabled. PR and main checks remain
independent. Artifact downloads use this run's exact-SHA names.

## Conservative routing

`scripts/ci-plan.py` uses event base/head SHAs and complete fetched Git history.
PR differences use their merge base; push differences use before/after. Missing
history, multiple/invalid merge bases, new/deleted refs, added paths, renames, deletions, ambiguous statuses or unknown paths
select full checks. Malformed events fail classification and therefore the gate.
Git path output is NUL-delimited; paths never become shell code.

| PR changes | Selected lanes, plus always-on Python and both audits |
| --- | --- |
| README/status | No application lane |
| Other/unmapped docs, including API/architecture/policy/development/operations/release/product or contracts; AGENTS/DESIGN | Full fallback |
| Modified known leaf frontend features/app routes | Entire frontend format/lint/design/type/test/build lane |
| Auth/team/settings/onboarding, document/financial frontend, shared components/libraries, unknown feature families, generated routes, frontend config/lock | Full fallback |
| Exact catalog-media domain/HTTP/integration files | Backend format/clippy/all units, catalog-media integrations and two-business media isolation |
| Other backend, auth/tenancy/money/stock/posting, migrations, Cargo config/lock, scripts/CI, unknown paths | Full fallback |

New files always select full checks. Leaf feature families are explicitly allowed;
unknown families fail full. Any full-fallback change overrides narrow selection. Combined narrow changes
select both lanes. The whole frontend suite catches shared control consumers;
this version avoids fragile import-only selection. New mappings require routing
regressions and cross-layer review.

## Exhaustive integration shards

`scripts/ci-integration-shards.json` partitions the 254 ignored library tests
exactly once, with 62/63/65/64 tests. Longest-first balancing uses approximate
completion deltas from serial Linux run 37112099902, including fixture setup and
cleanup. Estimated work is 240.114/241.750/242.931/240.107 seconds. These are
balancing estimates, not measured shard speedups. The added warranty snapshot paging test reuses the sibling warranty claim paging estimate (2.837s) pending a measured Linux timing; historical 253-test benchmark provenance is unchanged.

`scripts/ci-shards.py prepare` compiles locked test executables once, lists ignored
tests without execution, and rejects missing/obsolete/duplicate assignments. It
also rejects new ignored bin/integration-target tests or doctests until explicit
shard support is added, so non-library tests cannot silently disappear.
Its artifact binds the source commit, binary SHA-256 and compiled inventory.
Each shard uses a separate hosted Ubuntu runner, validates artifact and selected
matrix coverage, and runs exact tests serially with `--ignored --exact` and
`--test-threads=1`. Each invocation must report one pass; zero matched tests fail.
The existing LIVE_DB mutex and owned container/random-port cleanup remain
unchanged. Native Chrome PDF tests and per-shard renderer evidence remain included.

New/renamed ignored tests require a manifest update or CI fails closed. Keep
local Docker suites serialized; CI shards do not authorize local concurrency.

## Local command contracts

```sh
./scripts/verify-local.sh          # all normal checks, no DB/PDF/audits
./scripts/verify-local.sh full     # normal + both audits + every integration
./scripts/verify-local.sh focused BASE
```

Focused checks compare BASE with tracked staged/unstaged work and non-ignored
untracked files, then run selected lanes and Python regressions. Selected
catalog-media and cross-business isolation integrations run serially. Full fallback invokes the full command
and requires Docker, cargo-audit and configured regular Chrome executable.
A narrow focused pass omits audits; CI audits both lockfiles independently.
An empty comparison is Python-only, not evidence that the application passes.
Report the base, selected lanes, omitted checks and source identity honestly.

`scripts/ci-checks.sh backend|frontend|python|security` exposes independent lanes.
The frontend retains separate typecheck and project-reference build commands;
`tsc --noEmit` must not substitute for `tsc -b`. Local frontend tests stay serial.
Composed full-lane checks plus all validated shards can establish full local
validation when the plan is full and the aggregate gate passes. Report exact
commands/counts/platform and never describe local results as a GitHub run.

## Benchmark and acceptance limits

The earlier run took 26m17s, including integration execution 16m02s, frontend
tests 1m56s and optimized compilation 4m35s; packaging/upload took five seconds.
Rust cache was an exact hit. This change adds pnpm store caching and separate
backend/auditor/release cache keys. Cache paths contain compiler/tool dependencies,
never dotenv files, credentials, backups or shop data.

The first authorized GitHub run must establish actual wall time, inter-runner
binary/artifact transfer and required-check behavior. Existing hosted Ubuntu
runners remain; no paid runner upgrade or deployment is part of this change.

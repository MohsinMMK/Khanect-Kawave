# UX simplification progress

Running log for the [program plan](program-plan.md). One entry per lane: lane, CLI, effort, run name, result, checks, commit. Run logs live in the git-ignored `tmp/agent-runs/<run-name>/`.

## Phase 0: preflight and setup (9 October 2026)

Orchestrator: Claude Code, Opus 5.5. Branch `ux/simplify` at `77e008c`, clean tree; `docs/ux-simplification/` and `scripts/agents/run-worker.sh` present; `frontend/node_modules` present in the main checkout; `tmp/` git-ignored and `.claude/worktrees/` excluded in `.git/info/exclude`.

### Preflight

| CLI | Installed | Latest | Model / tier |
| --- | --- | --- | --- |
| Codex | `codex-cli 0.162.0` | `0.162.0` (npm) | `gpt-6.1-sol`, service tier `priority` (Fast) |
| Grok | `grok 1.0.50 (c58f321264ba) [stable]` | `1.0.50` | `grok-4.7` (default; logged in with grok.com) |
| Muse | `Muse Code 1.4.4 (1.4.4-R5419.1)` | self-updating launcher | `muse-spark-1.3-contributor` (D5) |

No updates needed.

### Smoke test

Brief `tmp/smoke.md` ("Reply with one line: the router library in frontend/package.json."), mode `read`, effort `medium`, all three in parallel against the main checkout.

| Run | Exit | Seconds | Answer | Correct |
| --- | --- | --- | --- | --- |
| `smoke-codex` | 0 | 13 | `@tanstack/react-router` 1.170.40 | Yes (`frontend/package.json:25`) |
| `smoke-muse` | 0 | 17 | `@tanstack/react-router` 1.170.40 | Yes |
| `smoke-grok` | 0 | 12 | `@tanstack/react-router` 1.170.40 | Yes (narration sentence leaked into final text, as in the bake-off) |

`git status` clean after the read-only runs.

**Gate 0: passed.** All three CLIs answer; no lanes rerouted.

## Lane log

| Phase | Lane | CLI / effort | Run name | Result | Checks | Commit |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | R1 first run, Home, readiness, Settings | Grok `grok-4.7` / high | `p1-r1-grok` | Exit 0, 369 s. Shop-name bug, enforcement gap, readiness hrefs and Settings draft loss confirmed; sub-agents were denied by Grok's session policy, so it read sources itself | Orchestrator verified `B/seed.rs:259`, `migrations/0002_settings_chart.sql:5`, `routes/_app.tsx:19–21`, `B/domain/readiness.rs:153` | — |
| 1 | R2 Sell, Money, till, periods | Codex `gpt-6.1-sol` Fast / high | `p1-r2-codex` | Exit 0, 304 s. Period call sites, payment model, till close flow, held-cart storage options | Verified `B/domain/cash.rs:342` (zero-variance close skips period, no posting), `B/domain/invoice_drafts.rs:36–88` (no tenders/period/location), legacy `sales_work` `held_cart` (`migrations/0025_sales_lifecycle.sql:10`, `F/quotes/quotes-browser.tsx:81`) | — |
| 1 | R3 Documents and registers | Muse `muse-spark-1.3-contributor` / high | `p1-r3-muse` | Exit 0, 229 s. Disclosure candidates, empty-state gaps, technical copy, modal-on-modal, splits | Verified all 8 "Server truth" lines, `C/ui/empty.tsx:8` variants, `customer-combobox.tsx:167`, `document-settings-action.tsx:18–27` | — |
| 1 | R4 Navigation and palette | Grok `grok-4.7` / high | `p1-r4-grok` | Exit 0, 324 s. Create/find inventory by role, shortcut conflicts, search endpoints, mount point | Verified `use-editor-shortcuts.ts:79–83` (respects `defaultPrevented`), `appearance-context.tsx:130`, Settings rail readiness filter (`settings-workspace.tsx:168`), `cmdk` not installed | — |

**Gate 1: passed.** [backlog.md](backlog.md) has every item assigned to a lane with acceptance; high-risk rows (R2-05 till close, R2-06 held carts) name the policies they respect; orchestrator decisions OD1–OD8 recorded there. No owner escalation needed: held-cart storage is pre-authorized by plan B1 and goes through a design pass first.
| 2 | F1–F4 StepFlow, default period, Empty/Dialog variants, shell slots | Codex `gpt-6.1-sol` Fast / high | `p2-f-frontend-codex` | Exit 0, 1017 s. Orchestrator fixes: automatic period no longer marks a Money draft dirty (`isDefault`), `reset()` after "Start another", render-safe hook (no ref reads in render, no setState in effect) | Lint 0 warnings, typecheck, design:lint; hook 17/17, StepFlow 9/9, Sell 59/59, Money/invoices/purchases/app-shell 363/364 with one load-sensitive Purchases test that then passed 5/5 alone (base flakes the same way on an invoice-editor test under load) | `72b1295` |
| 2 | F5 shop name seed, readiness hrefs | Codex `gpt-6.1-sol` Fast / high | `p2-f5-backend-codex` | Exit 0, 585 s. Orchestrator fix: seed limit counts UTF-8 bytes like `domain/settings.rs:297`; live provisioning test now asserts the seeded name | `cargo clippy -D warnings`, `cargo test` 333 passed; ignored live `provision_retry_migration_trigger_sweep_pool_budget` passed in Docker | `72b1295` |
| 2 | F6 DESIGN.md D1/D3/F1/F3/F4 rules | Orchestrator | — | Account entry, Home, Settings save model/inline cards/rail, StepFlow options, Empty kinds, command dialog, sidebar Settings | `pnpm run design:lint` 0 errors 0 warnings | `72b1295` |
| 2 | Cross-review of the foundation | Grok `grok-4.7` / high | `p2-f-review-grok` | Exit 0, 1004 s. No must-fix; applied doc nits (byte limit, command dialog top-aligned from `sm`) and Progress `getAriaValueText` | — | `72b1295` |

**Gate 2: passed with one deferral.** `./scripts/verify-local.sh focused ux/simplify` fell back to the full gate (shared files) and stopped because `KHANECT_DOCUMENT_RENDERER_EXECUTABLE` was unset; the full gate is scheduled for Phase 6. `./scripts/verify-local.sh` (normal) passed: frontend, backend and python lanes all 0. Merged `ux/f` → `ux/simplify` as `a3d2f1c`. Browser spot-check of existing StepFlow users runs in the isolated runtime during Phase 3.

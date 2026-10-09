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
| 2 | Gate 2 browser spot-check | Orchestrator | — | Isolated runtime (DB 55210 because 55200 was occupied, API 18100, web 15200), legacy owner, desktop dark: Money customer payment and Purchases receive preselect the only open period and keep the "1 / n" counter; closing an untouched Money task asks nothing; Accounting manual journal stays manual (OD1); sidebar Settings present | Pass | — |
| 3 | A2 Settings | Muse `muse-spark-1.3-contributor` / high, fix pass medium | `p3-a2-muse`, `p3-a2-fix-muse` | Exit 0, 1442 s + 336 s. Inline cards, You/Shop rail, dirty guard, offline Appearance, byte rule, collapsible document groups | Codex cross-review `p3-a2-review-codex` (234 s): 4 must-fix (uncertain retry lost after reload, canonical values left cards dirty, unsent logo not guarded, hidden Warranty reachable by URL) fixed and tested; capability instant-toggle finding declined (one card, one Save; recorded in DESIGN.md). Lint 0, typecheck, Settings 91/91, design:lint | `1b4cb96`, merged `e4c13a4` |
| 3 | A3 Sell | Codex `gpt-6.1-sol` Fast / high | `p3-a3-codex` | Exit 0, 1063 s. CustomerCombobox + receivable balance, running payments with QAR quick cash, Alt shortcut map + `?` dialog, plain copy | Grok cross-review `p3-a3-review-grok` (797 s): no must-fix; settlement bytes, locks, repricing and shortcut guards traced clean. Orchestrator: restored explicit "Retry this sale" wording (resend can post), plain copy nits, distinguishable remove-payment names. Lint 0, typecheck, Sell 172/172, design:lint | `8474d9d` (merges last) |
| 3 | A4 Documents | Muse `muse-spark-1.3-contributor` / medium, fix pass medium | `p3-a4-muse`, `p3-a4-fix-muse` | Exit 0, 1069 s + 1272 s. More details disclosure, preview placeholder, settings as route link, quote record summary, success states | Grok cross-review `p3-a4-review-grok` (832 s): 4 must-fix (quote success never shown because the work page swaps to the record first; duplicate phone primary; default notes hidden; disclosure collapsed under the cursor) fixed with record `?done=` success alert, `md`-only summary action, default notes as a value, latch. Orchestrator: a rejection closes the review sheet only when it names an editor field. Lint 0, typecheck, 352/352 across invoices/quotes/sales-documents/documents/sales, design:lint. Merged before A1 (no shared files; plan order only guarded A1's Settings dependency) | `356f5a0`, merged `0792f0f` |
| 4 | B1 design pass | Codex `gpt-6.1-sol` Fast / high (read) | `p4-b1-design-codex` | Exit 0, 223 s. Recommends new non-posting `pos_held_carts` (0082), optional tender intent without PAN/received cash, `POST /api/sales` gains paired `held_cart_id`/`held_cart_version` consumed atomically like invoice drafts; legacy Quotes "Held carts" stay readable | Accepted; no existing invariant or migration contract changes. 0082 reserved in `docs/specs/upgrade-migration-registry.md`; design saved as [b1-held-carts-design.md](b1-held-carts-design.md) | — |
| 3 | A1 Onboarding, enforcement, Home checklist, account entry | Grok `grok-4.7` / high, fix pass medium | `p3-a1-grok` (timed out at 2700 s with the work substantially done: typecheck/lint clean, 134 tests), `p3-a1-fix-grok` (1048 s) | Five-step wizard with `?step=`, enforced redirect, owner Home checklist from readiness, account-entry copy and recovery | Codex cross-review `p3-a1-review-codex` (373 s): 5 must-fix reproduced by probes (uncertain 200 rotated the key, recovery applied to the wrong step, completion refreshed the workspace cache instead of the auth cache, Done skipped, redemption expiry without recovery) — fixed by Grok. Orchestrator: a wrong current password on an existing-member invitation no longer discards the link (re-inspect before treating 401 as dead; test added); `session-router.test.tsx` label updated. Lint 0, typecheck, frontend suite 1470/1473 under load with 3 timeouts that pass alone | `e14711a`, merged `ba5b4e7` |
| 3 | A3 merge | — | — | Merged after A1 | — | `4e0fa3f` |
| 3 | `command` component for B3 | Orchestrator | — | `shadcn add command` with every overwrite declined (button/input/dialog/input-group stay patched); `cmdk` added; formatted | typecheck, lint | `da3e015`, `style(ui)` follow-up |

**Gate 3: passed.** `./scripts/verify-local.sh` on `ux/simplify` (after all four merges): frontend 166 files / 1520 tests + Sell 70, backend, python — all lanes 0. Earlier attempts failed on the unformatted `command.tsx` (fixed) and on `invoice-editor-page.test.tsx` "shows the customer's terms…", which failed 3/3 only while another worker's test run saturated the CPU and passes on every merge commit in a clean worktree and in the main checkout at normal load (logged FU-05). Full gate still deferred to Phase 6. Lane cross-reviews: A1 Codex, A2 Codex, A3 Grok, A4 Grok.
| 4 | B4 Purchases, parties, stock | Muse `muse-spark-1.3-contributor` / medium, fix pass medium | `p4-b4-muse` (2063 s), `p4-b4-fix-muse` (1319 s) | Receiving Source → Items → Payment → Review; parties identity-first with More details; adjustment and draft-transfer StepFlows; Empty kinds; plain copy | Grok cross-review `p4-b4-review-grok` (568 s): bodies byte-identical; 5 must-fix (uncertain adjustment re-postable with a changed body under the same key, party error hidden in collapsed section, Source ignored date validity, partial transfer row passed Lines, cashier gates not read-only empties) fixed with frozen-baseline tests. Orchestrator: header Back after a definite rejection releases the adjustment key like Back to edit. Lint 0, typecheck, 183/183, design:lint | `1ea5861`, merged |
| 4 | B2 Till open/close | Grok `grok-4.7` / high, fix pass medium | `p4-b2-grok` (2247 s), `p4-b2-fix-grok` (1860 s) | Opening float only; Close as Count → Review differences → Close and print StepFlow; movement reason via existing memo; plain copy | Codex cross-review `p4-b2-review-codex` (382 s): open/close/move bodies identical to base; 3 must-fix (confirmation guard stuck after till removal, full-page dismissal skipped the dirty prompt, malformed close accepted as success) fixed with regressions. Lint 0, typecheck, Money 109/109, design:lint | merged |

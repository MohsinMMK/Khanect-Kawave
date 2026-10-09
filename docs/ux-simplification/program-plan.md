# UX simplification program plan

Goal: make Khanect Kawave calm and step-by-step. Owners finish setup without guessing, cashiers and accountants always see the next step, settings are findable and quick, and no screen asks for more than one kind of decision. Read [README](README.md), [ux-principles](ux-principles.md), [multi-cli-playbook](multi-cli-playbook.md) and [baseline-audit](baseline-audit.md) first.

The orchestrator (Claude Code, Opus 5.5 high) runs this plan phase by phase. Workers are Codex, Muse and Grok via `scripts/agents/run-worker.sh`. A separate Opus 5.5 extra-high session does the final review with [review-checklist](review-checklist.md).

## Owner decisions

Settled by the owner on 9 October 2026. Do not re-ask.

| ID | Decision | Consequence |
| --- | --- | --- |
| D1 | First run becomes a short step-by-step wizard, then a server-backed **"Get ready to sell"** checklist on Home for owners until complete | Overrides DESIGN.md "Getting started remains in Help … no invented completion state" and "Home: Getting started not repeated on Home". Completion comes **only** from server readiness, so it is not invented. Update DESIGN.md in lane A1 |
| D2 | Auto-select the accounting period when exactly one open period contains the transaction date; still visible and changeable | Applies to Sell, Purchases, invoice review, Money. Posting still validates the period server-side |
| D3 | Settings: simple values edit inline with one save model; sheets only for multi-step tasks; remove duplicates; Settings entry in the sidebar | Overrides DESIGN.md "Settings: Shop/Warranty/staff use Sheet plus edit/review" for single-field edits. Update DESIGN.md in lane A2 |
| D5 | Muse runs on `muse-spark-1.3-contributor` (higher usage allowance); the owner accepts that Meta may use content for product improvement | Wrapper default already set. Not a blocker; do not re-ask or switch back. Never put secrets in briefs |
| D4 | Include new features: **⌘K command palette**, **POS held/parked carts** (server-persisted), **guided till open/close** | Backend work allowed for held carts and readiness/shop-name fixes, under docs/policies.md invariants |

Anything else that changes a financial or stock invariant, a migration contract or a DESIGN.md rule not listed here: stop and ask the owner with a recommended default.

## Branches and conventions

- Integration branch: `ux/simplify` from `main`. Lane branches: `ux/<lane-id>` in `.claude/worktrees/ux-<lane-id>`.
- Commit per lane with Conventional Commits (`feat(onboarding): …`, `fix(settings): …`), ending with the attribution line the session's system prompt requires.
- Migrations: next free is **0082**. Reserve in `docs/specs/upgrade-migration-registry.md` before writing one.
- Progress log: append to `docs/ux-simplification/progress.md` after every lane (lane, CLI, effort, run name, result, checks, commit).
- Do not push or open a PR unless the owner asks.

## Phase 0: preflight and setup (orchestrator only, ~20 min)

1. Run the [preflight](multi-cli-playbook.md#preflight); update CLIs if behind; smoke-test all three. Record versions in `progress.md`.
2. Read AGENTS.md, DESIGN.md, docs/policies.md, docs/development.md "Isolated manual runtime" and "Automated checks", and the four program docs.
3. Branch `ux/simplify` already exists (created 9 Oct 2026 with the program docs and wrapper committed). `git switch ux/simplify`, confirm a clean tree and that `docs/ux-simplification/` and `scripts/agents/run-worker.sh` are present. Only if the branch is missing: `git switch -c ux/simplify main` and commit those files first (`docs(ux): add simplification program plan and worker tooling`).
4. Check `frontend/node_modules` exists in the main checkout (`pnpm install --frozen-lockfile` if not).
5. Create `docs/ux-simplification/progress.md` with a header and the preflight output.

Gate 0: all three CLIs answer the smoke test, or the failing CLI's lanes are rerouted in `progress.md`.

## Phase 1: discovery fan-out (parallel, read-only, ~45 min)

Four read-only workers run at once against the main checkout (`workdir = .`, mode `read`, effort `high`). Each writes a findings report; the orchestrator turns them into one backlog. The [bake-off reports](evidence/bakeoff-20261009/) already cover first-run and Settings: hand them to R1 as input so it extends rather than repeats.

| Lane | CLI | Surface | Brief must ask for |
| --- | --- | --- | --- |
| R1 | Grok high | First run, Home, readiness, Settings (front + `backend/src/domain/readiness.rs`, `backend/src/tenancy.rs`, `backend/src/auth/lifecycle.rs`, settings API) | Exact wizard step list with the API each step saves through; readiness items usable for the Home checklist and their link targets; the shop-name provisioning bug fix location; role rules; what in Settings is duplicated and where each item should live under D3 |
| R2 | Codex high | Sell, Money, cash shift, period selection (`features/sell/**`, `features/money/**`, `routes/_app/money.tsx`, backend `pos.rs`, `periods.rs`) | Period auto-select rule and every call site; CustomerCombobox swap; keyboard map gaps; how till open/close works today end to end; how held carts could be stored (**evaluate reusing invoice drafts**, `backend/src/http/invoice_drafts.rs`, vs a new table) with policy implications |
| R3 | Muse high | Documents and registers: invoices, quotes, documents, warranties, parties, catalog, purchases, purchase orders, stock pages | Progressive-disclosure candidates per editor (which fields go behind "More details"); empty-state gaps (nothing yet / no results / read-only); technical copy list ("Server truth", "provisional", "pilot", IDs); modal-on-modal cases; one-decision-per-step split for Purchases step 1 and the parties form |
| R4 | Grok high | Navigation and command palette | Inventory of every create/find action by role (from `components/app-shell.tsx` nav config and routes) to seed ⌘K; existing keyboard shortcuts and conflicts (Alt+N etc.); search endpoints usable for "Find invoice / customer / product / serial"; RTL and phone behaviour for a palette |

Each brief also says: "Report facts with file:line. Mark anything you infer. Max 1,200 words. Sub-agents allowed: up to 3 read-only." Use the brief template in the playbook.

Orchestrator after the four finish:

1. Spot-check at least two claims per report against source (as was done for the shop-name bug).
2. Write `docs/ux-simplification/backlog.md`: one row per item with ID, surface, change, files, lane, risk (low / medium / high = touches posting, stock or migrations), acceptance.
3. Assign every item to a Phase 2–5 lane below; drop items that are pure taste or that conflict with docs/policies.md.

Gate 1: backlog exists, every item has a lane and acceptance, high-risk items list the policy they respect.

## Phase 2: foundation (sequential, ~1.5 h)

Shared pieces that later lanes depend on. One worktree `ux-f`, **Codex high**, orchestrator owns DESIGN.md and `components/ui/**`.

| Item | Change | Files (owned by this phase only) |
| --- | --- | --- |
| F1 | `StepFlow`: optional `Progress` bar with "Step n of N", optional skippable step ("Skip for now"), URL-synced step (`?step=`) option. Existing callers unchanged | `components/step-flow.tsx` + its tests |
| F2 | `useDefaultPeriod(transactionDate)` hook: preselect when exactly one open period contains the date; never override a user choice; applied at the four call sites | new `lib/` or `hooks/` file; `sell-workspace.tsx` (period lines only), `purchases-workspace.tsx` (period lines only), `invoice-review-sheet.tsx`, `money-form.tsx` |
| F3 | Named `Empty` variants: nothing-yet, no-results (with Clear filters), read-only (who can do it) | `components/ui/empty.tsx` (cva variants) + DESIGN.md "Components" |
| F4 | Shell slots: Settings entry in the sidebar; owner "Finish setting up" `Alert` slot when `onboarding.managed && !complete`; mount point for the ⌘K palette (empty component) | `components/app-shell.tsx` |
| F5 | Backend: seed `shop_settings.shop_name` from the signup business name at provisioning (and a safe one-time fix for existing `Khanect shop` rows only if the owner never edited it; otherwise prefill only in onboarding); readiness links point to current routes (`return` → `/invoices`) | `backend/src/tenancy.rs`, `backend/src/domain/readiness.rs`, tests; migration only if unavoidable (reserve 0082) |
| F6 | DESIGN.md rule updates for D1–D3 (save model rule S3, Home checklist, Settings inline edit) | `DESIGN.md` (orchestrator writes) |

Gate 2: `pnpm run lint`, `pnpm run typecheck`, `pnpm run design:lint`, StepFlow and period tests, existing StepFlow users unchanged (spot-check Purchases, Money party payment, Accounting manual journal in the isolated runtime); backend `cargo test` for touched modules. Merge `ux/f` into `ux/simplify`.

## Phase 3: wave A feature lanes (parallel, ~2–3 h)

Four worktrees from `ux/simplify` after Phase 2. File ownership is disjoint; a worker that needs a file outside its scope lists it as a request.

| Lane | CLI / effort | Scope | Owned files | Acceptance |
| --- | --- | --- | --- | --- |
| A1 Onboarding + Home checklist | **Grok high** | Wizard per D1: Shop name (prefilled) → What you sell (capabilities profile) → Contact details (skippable) → Documents look (style + paper preselected) → Done → Home. Home "Get ready to sell" card from readiness (owner only, hides when complete, links are router links). Account entry: visible page description under the h1, "Email or username" label, purpose-specific recovery actions on bad links, resend acknowledgement, onboarding enforced on `/_app` load for incomplete managed owners | `routes/onboarding.tsx`, new `features/onboarding/**`, `features/auth/**`, `components/auth-layout.tsx`, new `features/home/setup-checklist*` and its single insertion in `home-page.tsx`, `routes/_app.tsx`, `routes/login.tsx`, `components/getting-started-guide.tsx` | Fresh owner reaches Home in ≤ 6 screens after sign-in with one decision per screen; refresh keeps the step; checklist shows real server state; staff never see the wizard |
| A2 Settings | **Muse high** | D3: rail grouped You / Shop, hidden by role; single fields inline cards with own Save (business name, contact, warranty); toggles instant; Invoices & quotes keeps one Save but Payment details / Receipt / Numbering collapse; guard against losing drafts on section switch; device-local sections (Appearance, Printer) work when the server query fails; Readiness first for owners until complete; remove duplicates (style/paper only in Documents; warranty policy single home with link) | `features/settings/**` | No sheet opened for a single field; no duplicate setting; section switch with unsaved edits asks first; Appearance works offline |
| A3 Sell | **Codex high** | `CustomerCombobox` with inline "Create “…”"; customer balance shown when attached; payment step: running split-payment list prefilled to balance due + QAR quick-cash buttons; remove technical copy; keyboard map (Alt+N existing; add Pay, Complete, Customer, Discount, and a `?` overlay listing them); scan field focused on open | `features/sell/**` (except held-cart code, which is wave B) | Cash sale with one item in ≤ 3 interactions after scanning; all actions reachable by keyboard; no "Server truth" text |
| A4 Documents | **Muse medium** | Invoice and quote editors: "More details" collapsible (reference, notes, memo, warranty override), live preview placeholder until customer + one line, success screen with View / Create another; quote record summary trimmed to what's needed for the next action; invoice settings link opens Settings in a new route, not a dialog over the editor | `features/invoices/**` (except `invoice-review-sheet.tsx` period lines from F2), `features/quotes/**`, `features/documents/**`, `features/sales-documents/**`, `features/sales/**` | Editor shows only required fields by default; nothing hidden that holds a value or error |

Per lane: write the brief (playbook template) → run worker → orchestrator reviews `final.md` and the diff → **cross-review** by another CLI in read mode, high (A1 → Codex, A2 → Codex, A3 → Grok, A4 → Grok) with brief "Review `git diff ux/simplify...HEAD` in this worktree against the lane acceptance, ux-principles and DESIGN.md; list defects with file:line, most severe first" → fix (same worker, medium, or orchestrator) → checks → commit → merge.

Gate 3: each lane passes `pnpm run lint`, `pnpm run typecheck`, related `vp test` files, and `./scripts/verify-local.sh focused ux/simplify` from its worktree; DESIGN.md updated where behaviour changed. Merge order: A2, A1, A4, A3 (A1 depends on Settings sections for checklist links).

## Phase 4: wave B new features (parallel, ~3 h)

| Lane | CLI / effort | Scope | Owned files | Acceptance |
| --- | --- | --- | --- | --- |
| B1 Held carts | **Codex high** | Per R2's recommendation: server-persisted held carts (prefer reusing invoice drafts if R2 shows it fits policy; otherwise a new non-posting table with migration 0082). Non-posting, no stock reservation, cashier sees own, owner/accountant all, discard never delete. UI: Hold button only with items, "Held" list in Sell, resume restores cart, posting revalidates everything | backend handler + domain + migration + tests, `features/sell/**` held-cart parts, `docs/api.md`, `docs/policies.md` section | Hold → reload → resume → complete posts once; held cart never affects stock or ledger; integration test added |
| B2 Till open/close | **Grok high** | Guided StepFlow: open = opening float (one field); close = Count cash (note/coin counter optional) → Review differences (expected vs counted per method) → Close & print. Replace close-inside-confirmation-dialog. Cash in/out with amount + reason through existing money operations | `features/money/**` cash-shift parts, `routes/_app/money.tsx` if needed | Close shows expected vs counted before confirming; no new posting paths; Money lock behaviour unchanged |
| B3 ⌘K palette | **Muse high** | Install `command` (orchestrator runs `shadcn add command` first). Palette with Shortcuts group (role-filtered create actions) then grouped search (invoice #, customer, product/serial) using existing endpoints, ↑↓↵ footer, `g`+letter navigation, `/` focuses page search, listed in Help & shortcuts. Opens from the mount point F4 added. RTL and phone sizes | new `components/command-palette/**`, the F4 mount line, `components/getting-started-guide.tsx` shortcuts section only if A1 did not touch it (else request) | Any create action reachable in ≤ 3 keys; respects roles; no new backend endpoints unless R4 proved one is needed |
| B4 Purchases, stock, parties | **Muse medium** | Purchases step 1 split (source + supplier → items → cost) using F1; supplier inline create; parties form: identity first, optional details/pricing/terms collapsed; adjustments into StepFlow; transfers boxed with steps; empty states via F3 variants | `features/purchases/**` incl. purchase orders (not F2 lines), `features/parties/**`, `features/inventory/**` | One decision per step; no change to posting payloads (diff of API request bodies must be empty unless approved) |

Cross-review pairs: B1 → Grok, B2 → Codex, B3 → Codex, B4 → Grok. B1 additionally needs the orchestrator to re-read docs/policies.md "Cross-cutting invariants" against the diff, and backend `cargo test` plus the relevant integration shard.

Gate 4: as Gate 3, plus `./scripts/verify-local.sh` (normal) on `ux/simplify` after all four merge.

## Phase 5: cross-cutting sweep (sequential, ~1 h)

| Lane | CLI / effort | Scope |
| --- | --- | --- |
| C1 Copy and states | **Muse medium** (1M context) | Whole `frontend/src`: remove technical copy, unify wording of save/confirm/error messages, apply F3 empty-state variants where still missing, check every success state has one next action. No layout changes |
| C2 Docs | **Muse medium** | Update DESIGN.md workspace directions, `docs/status.md` (dated evidence), `docs/product.md` if flows changed, `docs/api.md` for B1, refinement plan cross-links. Orchestrator reviews every DESIGN.md hunk |
| C3 Whole-branch review | **Codex high** read-only, then **Grok high** read-only | `git diff main...ux/simplify` against ux-principles, DESIGN.md, policies; findings → fix lane (orchestrator decides) |

Gate 5: `pnpm run lint`, `pnpm run design:lint`, `pnpm run typecheck`, no open high-severity review findings.

## Phase 6: verification and evidence (orchestrator, ~1.5 h)

1. `./scripts/verify-local.sh full` on `ux/simplify` (needs `KHANECT_DOCUMENT_RENDERER_EXECUTABLE`; see docs/development.md). Report failures honestly.
2. Start the [isolated manual runtime](../development.md#isolated-manual-runtime) on its own ports (never 5433 / 5173 / 8080).
3. Walk the journeys in the built-in browser at desktop and phone (390 px), light/dark, LTR/RTL:
   - New owner: signup → setup → login → wizard → Home checklist → first sale.
   - Cashier: login → sale with customer inline-create → hold → resume → complete → open/close till.
   - Accountant: invoice with More details, quote → convert, purchase, stock adjustment, Settings.
   - ⌘K from every page family; keyboard-only sale.
4. Record results in `docs/ux-simplification/evidence.md` (date, commit, journey, viewport, pass/fail, screenshot path under the git-ignored `output/`).
5. Write `docs/ux-simplification/handoff.md`: two-sentence summary, lanes done, commands run with results, skipped checks and why, new env vars (none expected), open follow-ups.

Gate 6: all journeys pass or have a recorded, owner-visible gap.

## Phase 7: final review (separate session)

Owner opens a fresh Claude Code session on Opus 5.5 **extra-high** effort and pastes the [review prompt](prompts.md#review-session-prompt). It follows [review-checklist.md](review-checklist.md), may use Codex/Grok/Muse read-only for second opinions, and writes `docs/ux-simplification/review-findings.md`.

## Time and parallelism budget

- Max 4 worker processes at once. Phases 1, 3 and 4 each run 4 lanes in parallel.
- Worker timeout 45 min (`WORKER_TIMEOUT_SECONDS=2700`); a lane that fails twice is rerouted, not retried a third time.
- The orchestrator stays responsive: launch workers with the Bash tool's `run_in_background`, review whichever finishes first, and never block on a single lane while others wait for review.

# Final review checklist

For the fresh review session (Opus 5.5, extra-high effort) after [program-plan](program-plan.md) Phase 6. The reviewer **finds and proves** problems; it fixes only what the owner approves afterwards. Output goes to `docs/ux-simplification/review-findings.md`.

## Inputs to read first

1. `docs/ux-simplification/handoff.md`, `progress.md`, `evidence.md`, `backlog.md`
2. [ux-principles](ux-principles.md) (the ten rules and adopted patterns), [program-plan](program-plan.md) (owner decisions D1–D4 and lane acceptance), [baseline-audit](baseline-audit.md) (the before state)
3. AGENTS.md, DESIGN.md, docs/policies.md "Cross-cutting invariants"
4. `git log --oneline main..ux/simplify` and `git diff --stat main...ux/simplify`

## How to review

- **Run it, don't just read it.** Start the [isolated manual runtime](../development.md#isolated-manual-runtime) on its own ports (never 5433 / 5173 / 8080) and walk each journey in the built-in browser. Load sample data with `scripts/load_sample_data.py` against the isolated ports only.
- **Matrix** for every journey: desktop (≥ 1280 px) and phone (390 px); light and dark; LTR and RTL; one pass with reduced motion and one keyboard-only.
- **Roles:** owner, accountant, cashier (create them through the app's own Team flow in the isolated runtime).
- **Second opinions (optional):** read-only workers via `scripts/agents/run-worker.sh <cli> read high . <brief> review-<topic>`, e.g. Codex on state/edge cases of held carts, Grok on cross-stack consistency, Muse on copy across the whole frontend. Verify every worker claim yourself before reporting it.
- **Evidence:** every finding has steps to reproduce, viewport/role, expected vs actual, and file:line where the cause lives. Screenshots go in the git-ignored `output/review/`.

## Checklist

### A. First run (D1)

- [ ] Signup → setup → login → wizard → Home takes ≤ 6 screens after sign-in, one decision per screen.
- [ ] Shop name is prefilled from the signup business name; no screen asks for it twice; documents show the right name (shop-name provisioning fix F5).
- [ ] Wizard step lives in the URL; refresh and Back keep values; required steps cannot be skipped; optional ones say "Skip for now".
- [ ] Progress shows "Step n of N" and is announced to screen readers.
- [ ] Done screen has exactly one next action.
- [ ] Incomplete managed owner who leaves the wizard sees a one-button "Finish setting up" alert in the shell; staff never see the wizard.
- [ ] Home "Get ready to sell" checklist: owner only, items and completion come from server readiness (no client-invented state), links are in-app router links to current routes, card disappears when complete and stays reachable from Help.
- [ ] Bad / expired / used email links each offer a specific recovery action; resend shows an acknowledgement.
- [ ] Login label says "Email or username"; page descriptions are visible text, not hidden in a tooltip.

### B. Settings (D3)

- [ ] Rail groups You / Shop; sections a role cannot use are hidden; sections for disabled capabilities are hidden.
- [ ] No single-field edit opens a sheet; multi-step tasks (team invite, capabilities) still use the guided sheet.
- [ ] Save model is consistent: toggles/appearance instant with feedback; text and money fields have a scoped Save; posting never autosaves.
- [ ] No duplicated setting (business name, document style/paper, warranty policy, theme/RTL). Each has one home; other places link to it.
- [ ] Switching sections or closing with unsaved edits asks first; nothing is silently lost.
- [ ] Appearance and Printer/scanner work when the settings API fails.
- [ ] Settings is reachable from the sidebar and ⌘K.

### C. Selling and money (D2, D4)

- [ ] Period preselects only when exactly one open period contains the transaction date, stays visible and changeable, and a manual choice is never overwritten. Same in Sell, Purchases, invoice review, Money.
- [ ] Customer picker is a searchable combobox with inline "Create “…”" carrying the typed text; attached customer shows balance/credit.
- [ ] Split payment is a running list prefilled to the balance due; QAR quick-cash buttons; change due is clear.
- [ ] Full sale is keyboard-only possible; `?` overlay lists shortcuts; shortcuts do not fire inside text inputs or while a dialog is open; no conflict with browser/OS shortcuts or RTL input.
- [ ] Held carts: Hold only when the cart has items; held cart survives reload and another device; cashier sees own, owner/accountant all; resume restores lines, customer and discounts; completing posts exactly once; a held cart never changes stock, reservations or ledger; discard keeps an audit trail (never hard-deletes).
- [ ] Till open is one field; close is Count → Review differences (expected vs counted per method) → Close & print; differences are visible before confirming; cash in/out records amount and reason; Money lock behaviour unchanged.
- [ ] No technical copy ("Server truth", "provisional", "pilot", IDs, enum names) anywhere a staff member can see.

### D. Documents and registers

- [ ] Invoice/quote editors show required fields first; "More details" holds rare fields and auto-opens when one has a value or an error.
- [ ] Preview shows a placeholder until customer + one line; autosave indicator shows Saving / Saved / Failed; posting is explicit with review.
- [ ] Success screens offer View and Create another.
- [ ] Actions menus show unavailable items disabled with a reason.
- [ ] Purchases step 1 is split into one-decision steps; supplier can be created inline; posting payloads unchanged unless approved.
- [ ] Parties form: identity first, optional sections collapsed.
- [ ] Empty states: nothing-yet (one CTA, not duplicating the header action), no-results (Clear filters), read-only (who can do it).

### E. Command palette and navigation

- [ ] ⌘K / Ctrl+K opens everywhere in the shell (including from inputs where intended); Shortcuts group first; results grouped by type; ↑↓↵ footer; Esc closes and returns focus.
- [ ] Every action is role-filtered; nothing appears that the role cannot complete.
- [ ] Finds invoice by number, customer by name/phone, product by name/SKU/serial/IMEI.
- [ ] `g` + letter navigation and `/` search are documented in Help & shortcuts and do not trigger while typing.
- [ ] Works at 390 px and RTL.

### F. Design system and accessibility

- [ ] `pnpm run lint` (zero warnings), `pnpm run design:lint`, `pnpm run typecheck` pass; no new Radix / vaul imports; no patched shadcn file overwritten (compare `components/ui/sonner.tsx`, `button.tsx`, `sheet.tsx` with `main`).
- [ ] New looks are named `cva` variants in `components/ui/**`, not feature-level restyling; DESIGN.md documents them and its YAML tokens match `src/index.css`.
- [ ] One h1 per page; one primary action per screen; focus moves to the new step heading; dialogs and sheets trap and restore focus.
- [ ] Controls 44 px below tablet, 36 px from tablet; no page-wide horizontal scroll at 390 px; text contrast AA in both themes; state never conveyed by colour alone.
- [ ] Reduced motion respected.

### G. Integrity and process

- [ ] docs/policies.md invariants hold: no posting outside an open period, documents immutable after issue, drafts non-posting, audit trail intact. Read the backend diff for B1 and F5 line by line.
- [ ] Migration numbers registered in `docs/specs/upgrade-migration-registry.md`; migrations are additive and reversible per repo convention.
- [ ] `./scripts/verify-local.sh full` result recorded honestly in `handoff.md`; skipped checks named with reasons.
- [ ] DESIGN.md, docs/status.md, docs/api.md, docs/product.md updated where behaviour changed; status entries dated and scoped (code / automated test / browser check / production).
- [ ] Commits follow Conventional Commits; no secrets, `.env` changes or protected-port usage in the diff.

### H. Beyond the plan: further simplification opportunities

After the checklist, spend a focused pass looking for what the program **missed**. For each page family, ask: what is the one thing the user came to do, and does anything on screen compete with it? Compare against the reference behaviour in Midday / Twenty / Meteroid (`~/Documents/OpenSRC/`, behaviour only). List opportunities separately from defects, ranked by impact, each with a one-line proposal and the files involved.

## Findings format

`review-findings.md`:

```markdown
# UX simplification review (<date>, commit <sha>)

## Verdict
<ship / ship after fixes / do not ship> + two sentences.

## Defects (most severe first)
| # | Severity (blocker/high/medium/low) | Area | Finding | Repro (role, viewport, steps) | Cause (file:line) | Suggested fix |

## Checklist results
<section letter: pass / fail items with links to defects>

## Opportunities (not defects)
| # | Impact | Page family | Proposal | Files |

## What was not checked and why
```

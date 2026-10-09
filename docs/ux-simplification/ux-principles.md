# Calm-flow UX principles

The rules every lane in the simplification program follows. They sit **on top of** [DESIGN.md](../../DESIGN.md), which stays the source of truth for tokens, page families and component variants. Where this program changes a DESIGN.md rule (see [Owner decisions](program-plan.md#owner-decisions)), the lane that changes the behaviour also updates DESIGN.md.

Reference products (Midday, Twenty, Meteroid under `~/Documents/OpenSRC/`) are AGPL or similarly licensed: study **behaviour and structure only, never copy code**.

## The ten rules

1. **One decision per screen.** A step, sheet or card asks for one kind of decision. If a screen mixes identity, contact details and print settings, split it or defer the optional parts.
2. **Always show the next step.** Every success state ends with exactly one primary next action ("Continue to workspace", "Create another", "View invoice"). No page leaves the user on a form they just finished.
3. **Ask only what the books need now.** Required steps ask the minimum; everything else is prefilled with a sensible default ("You can change this later") or deferred to the setup checklist.
4. **Prefill, don't ask.** If the answer is knowable (single open period for the date, QAR currency, signup business name, last-used paper size), preselect it and keep it visible and changeable.
5. **Progressive disclosure.** Rare fields (reference, memo, internal notes, warranty override, numbering) live behind one "More details" `Collapsible` or an "Options" menu, collapsed by default, auto-expanded when they hold a value or an error.
6. **No modal on modal.** A sheet never opens a dialog that opens another sheet. Inline-create inside pickers instead of stacking overlays. Settings edits simple values inline.
7. **Plain words.** No technical copy in the UI ("Server truth", "provisional", IDs, enum names, "pilot"). Labels say what the user has (e.g. "Email or username").
8. **Same save model everywhere.** Toggles, radio choices and appearance apply instantly with a toast and Undo where safe. Text and money-affecting fields use an explicit Save scoped to their card. Posting is always explicit with a review step and is never autosaved.
9. **Every state designed.** Empty (nothing yet / filtered out / read-only role), loading (skeleton in the final layout), error (what happened + one recovery action), pending (locked controls with spinner), success (receipt + next action). Use the shared `Empty`, `query-state.tsx` and `Spinner`/`Skeleton`.
10. **Role-shaped surfaces.** Hide what a role cannot use instead of disabling it; where something is visible but unavailable (actions menu), the disabled item says why.

## Adopted patterns

Each pattern names its source so implementers can study the behaviour. Codes match the research catalog.

### Onboarding

| Code | Pattern | Our adaptation | Source |
| --- | --- | --- | --- |
| O1 | Step in the URL (`?step=`), cannot skip past required steps, steps with existing data skipped | `/onboarding?step=` driven by `StepFlow`; refresh and Back work | Midday `hooks/use-onboarding-step.ts` |
| O2 | Ask only what the books need; defaults with "change later" | Steps: Shop name (prefilled from signup) → What you sell (Electronics / General retail) → Contact details (skippable) → Documents look (style + paper, preselected) → Done | Meteroid `organizationOnboardingForm.tsx`, Midday `create-team-step.tsx` |
| O4 | Thin progress bar + "Step n of N" | `Progress` in the StepFlow header | Midday `onboarding-page.tsx` |
| O6 | Server decides who sees the wizard | Only managed owners with incomplete setup; staff land on Home; shell shows a one-button `Alert` when an owner skipped setup | Twenty `useSetNextOnboardingStatus.ts` |
| O7 | Post-wizard checklist instead of a long wizard | "Get ready to sell" card on Home for owners, items from server readiness, real completion state, disappears when done, also reachable from Help | Odoo onboarding panels, Akaunting wizard |

### Settings

| Code | Pattern | Our adaptation | Source |
| --- | --- | --- | --- |
| S1 | Group settings into personal vs shop, hide by role | Rail groups **You** (Appearance, Printer and scanner) and **Shop** (Business, Locations, Documents, Warranty, Team, Capabilities, System, Readiness) | Midday account/team layouts, Twenty `useSettingsNavigationItems.tsx` |
| S2 | One card per setting group with its own Save | Business name, contact, warranty edit inline in cards; no sheet for single fields | Midday `company-name.tsx`, Meteroid `CompanyTab.tsx` |
| S3 | Toggles instant, text uses Save | Write into DESIGN.md "Settings" | Midday `notification-setting.tsx`, Twenty `NameField.tsx` |
| S4 | Danger zone last, typed confirmation | Only for irreversible actions (close period, deactivate business) | Midday `delete-team.tsx` |
| S6 | Section in URL; hide sections for disabled features | Keep `?section=`; hide Warranty when warranties capability is off | Meteroid `TenantSettings.tsx` |

### Documents and records

| Code | Pattern | Our adaptation | Source |
| --- | --- | --- | --- |
| D2 | Form + live preview with placeholder until minimum fields | Keep split preview; placeholder text until customer + one line | Meteroid `invoiceCreate.tsx` |
| D3 | Autosaved drafts with Saving / Saved / Failed | Existing `AutosaveIndicator`; never autosave posting | Midday `saving-bar.tsx` |
| D4 | Create customer/supplier from inside the picker, typed name carried over | `CustomerCombobox` everywhere (Sell, Invoice, Quote; supplier in Purchases) with a last "Create “…”" row | Midday `select-customer.tsx`, Twenty `useAddNewRecordAndOpenSidePanel.ts` |
| D5 | Rare per-document options behind one menu | "More details" collapsible in editors | Midday `settings-menu.tsx` |
| D6 | Success screen with View / Create another | Same for invoice, quote, purchase, payment as Sell already has | Midday `invoice-success.tsx` |
| D7 | One Actions menu, disabled items explain why | Already DESIGN.md `DocumentActionsMenu`; apply everywhere | Meteroid `Invoice.tsx` |
| L1 | Empty states: nothing yet / no results / read-only | Shared `Empty` with three named variants | Midday `empty-states.tsx`, Twenty `record-table/empty-state` |
| L4 | Floating bulk bar for non-posting actions | Only export/print/reminders | Midday `bulk-edit-bar.tsx` |

### Navigation and POS

| Code | Pattern | Our adaptation | Source |
| --- | --- | --- | --- |
| N1 | ⌘K palette: Shortcuts first, then grouped search results, ↑↓↵ footer | New sale, New invoice, New quote, Receive stock, Record payment, Find invoice #, Find customer, Find product/serial, Go to Settings sections; role-filtered | Midday `search-modal.tsx` |
| N2 | `g` + letter navigation, `/` focuses search | Small documented set in Help & shortcuts | Twenty `GotoHotkeysEffectsProvider.tsx` |
| P1 | Scan field focused; shortcuts for every register action; `?` overlay | Extend Alt+N with Pay, Complete, Customer, Discount, Hold | opensourcepos `register.php`, POS Awesome |
| P2 | Split payment as running list, amount prefilled to balance due, quick-cash buttons | QAR note buttons (10, 50, 100, 200, 500) on cash tender | opensourcepos |
| P3 | Hold / park sale + "Held" list | Server-persisted held carts (backend lane), Hold button only when cart has items | opensourcepos |
| P4 | Guided shift open (opening float) and close (count → review differences → close & print) | Replace till close inside a confirmation dialog with a 3-step StepFlow | Odoo POS, Loyverse |
| P7 | Customer attached inline shows balance | Show balance/credit in the Sell customer row | opensourcepos |

### Skipped on purpose

Demo data in production books (ledger integrity); re-converting existing records after a settings change (issued documents never change); undo for postings (reversals must be explicit documents); saved views (too heavy; use 3–4 preset tabs); line items in a modal.

## Component kit (preset `base-luma`)

Almost everything needed is installed in `frontend/src/components/ui/`. Prefer, in order: existing shared shells → installed primitives with named variants → new official shadcn component → vetted Base UI registry component.

| Need | Use |
| --- | --- |
| Guided multi-step | Existing `components/step-flow.tsx` (`StepFlow`, `StepPanel`, `StepContinue`), extended with optional `Progress` bar and skippable steps. Official shadcn has no Stepper. Add `@diceui/stepper` (Base UI, MIT, base-luma build) only if a clickable step trail becomes a requirement |
| Form sections and choice cards | `Field`, `FieldSet`, `FieldLegend`, `FieldGroup` (densities in DESIGN.md), choice card = `Field` inside `FieldLabel` with `RadioGroupItem` / `Switch` |
| Lists of settings / checklist rows | `Item` |
| Empty and first-run states | `Empty` |
| Progress | `Progress` with `ProgressLabel` / `ProgressValue` |
| Disclosure | `Collapsible` (installed); `Accordion` only if several disclosures sit together (not installed) |
| Command palette | `command` (official, adds `cmdk`) inside `Dialog`; install by orchestrator |
| Long settings panes | `scroll-area` (not installed) only if needed |
| Toasts | Existing `sonner.tsx` (**do not overwrite**: it is patched to use `@/components/theme-provider`) |

Install rules (orchestrator only, from `frontend/`):

```bash
pnpm dlx shadcn@latest view <name>              # inspect first
pnpm dlx shadcn@latest add <name> --dry-run     # confirm no @radix-ui/*, radix-ui or vaul imports
pnpm dlx shadcn@latest add <name>
```

Never use `--overwrite` on existing UI files; use `add --diff <path>` to compare. Registries whose URL lacks `{style}` ship one variant that may be Radix (`@react-bits`, `@stepper`): reject Radix imports.

## Lint and style constraints

`pnpm run lint` is `vp lint . --max-warnings=0` with `@shadcn/lint` (configured in `frontend/vite.config.ts`):

- `shadcn/no-restyle` (layout classes only on shadcn components in feature code), `no-raw-colors` (tokens only), `no-arbitrary-values`, `no-inline-styles`, `no-unknown-classes`, `require-static-classes` (use `cva` / `cn` maps).
- `src/components/ui/**` is exempt from restyle/arbitrary/static rules: new looks become **named `cva` variants** there, owned by the foundation lane.
- Hugeicons only. Logical RTL-safe classes (`ms-`, `ps-`, `start-`). Base UI composition via `render`, not `asChild`.
- DESIGN.md YAML tokens stay in sync with `src/index.css` (`pnpm run design:lint`).
- Retest every changed control at desktop and phone (390 px), dark mode, RTL and reduced motion.

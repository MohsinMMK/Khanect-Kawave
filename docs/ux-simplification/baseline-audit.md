# UX baseline audit (9 October 2026, HEAD d2afd02)

Facts gathered from source before the simplification program starts. File paths are relative to `frontend/src/` unless noted. Re-verify any line before editing it; this is a starting map, not a contract.

## Route inventory by page family

Families follow DESIGN.md "Page families and hierarchy". Roles come from the nav config in `components/app-shell.tsx`.

| Family | Routes |
| --- | --- |
| Account entry (outside shell, `AuthLayout`) | `/signup` (tabs: Start a business / Join a team), `/setup`, `/invite`, `/reset` (`CredentialForm`), `/login`, `/forgot-password`, `/onboarding` (owner only) |
| Public (no shell) | `/i/$businessId/$invoiceId`, `/quotes/$businessId/$quoteId` |
| Home | `/`: daily task hub |
| Browse / register | `/invoices` (Invoices · Drafts · Returns), `/quotes`, `/warranties`, `/purchases`, `/purchase-orders`, `/catalog`, `/devices`, `/stock-movements`, `/stocktakes`, `/transfers`, `/lots`, `/adjustments`, `/parties` |
| Guided task | `/sell` (New sale sheet over Home), `/trade-ins` (6 hand-rolled steps), `/money` (15 `?task=` actions) |
| Document editor | `/invoices/new`, `/invoices/drafts/$draftId`, `/quotes/new`, `/quotes/$workId` |
| Record detail | `/documents/$documentId`, `/devices/$deviceId`, `/parties/$partyId` |
| Reports and settings | `/accounting`, `/reports`, `/settings` (dialog over Home, `?section=`) |
| Redirects / developer | `/sales` → `/invoices`, `/sales-planning` → `/quotes`, `/check` |

## First-run journey today

1. `/signup` (`features/auth/signup-form.tsx`): tab choice + Full name, Email, Business name → "Check your email".
2. Email link → `/setup` (`credential-form.tsx`): New password (15–256) → "Business account ready" → Sign in. Not signed in automatically.
3. `/login` (`login-form.tsx`): field labelled "Username" although managed users type an email (a help popper explains).
4. `/onboarding` (`features/settings/business-profile.tsx`): one form with Business name (**asked again**), Address, Phone, Email, Default document style, Default paper. After save it **stays on the page** with "Review stock and accounting readiness before trading"; no next step.
5. Home (`features/home/home-page.tsx`): readiness shows only as header chips (Open a period, Open till). No first-run checklist; by DESIGN.md, Getting started lives only in Help & shortcuts (`components/getting-started-guide.tsx`, 6 stages, ~20 links, no completion state).
6. Prerequisites before a first sale are scattered: Accounting periods, Money › cash-shift, Catalog (3-step model-family sheet), Purchases or Opening balances, Settings › Readiness (owner only; ~11 server steps from `backend/src/domain/readiness.rs`: profile, catalog, team, period, opening_stock, purchase, sale, receipt, return, till, audit; links use plain `<a href>` with full reloads; "return" still points to `/sales`).
7. First sale: New sale sheet Items & cart → Payment (~10 controls) → Review. **Period is never auto-selected**, even with one open period: `features/sell/sell-workspace.tsx:225/2060`, `features/purchases/purchases-workspace.tsx:535/1508`, `invoice-review-sheet.tsx:121`, `money-form.tsx:203`.

Clutter: business name asked twice; onboarding mixes contacts with print defaults; Readiness, Getting started and Home chips are three unlinked setup surfaces; password rules differ (15–256 managed vs 12–200 legacy in `settings-team.tsx:686`, `lib/account-lifecycle.ts:107`).

## Settings

`features/settings/settings-workspace.tsx`: centred Dialog, section rail on desktop, NativeSelect on phones; 10 sections in `settings-model.ts`:

Shop (legacy `ShopSection` in FormSheet edit/review, or managed `BusinessProfileSection`) · Locations · Warranty (FormSheet) · Invoices & quotes (`settings-documents.tsx`, 894 lines, ~13 fields + logo, one Save) · Team (legacy `settings-team.tsx` or managed `settings-business-team.tsx`) · System (links to `/check`) · Appearance (6 radio groups) · Printer and scanner (1 setting) · Capabilities (5 toggles in FormSheet) · Readiness (owner only).

Duplication and findability:
- Business name in signup, onboarding, Shop and Business profile with different length limits.
- Document style/paper in onboarding and Invoices & quotes.
- Theme/RTL in Appearance and the account menu.
- Warranty policy in Settings › Warranty and Warranties › Policies.
- Dialog → FormSheet → edit/review stages is modal-on-modal, even for a single shop-name field.
- Settings is not in the sidebar; only in account and help menus.
- Save models are mixed: logo immediate, Invoices & quotes one Save + discard, Appearance immediate with Undo/Reset, Shop/Warranty/Team in sheets with review.

## Main workflows: friction observed

| Workflow | Files | Friction |
| --- | --- | --- |
| POS sale | `features/sell/sell-workspace.tsx` (2,395 lines) | Customer uses `AppSelect` not `CustomerCombobox`; manual period each sale; camera / quick-party dialogs over the sheet; "Server truth" technical label in review (also `sale-lines.ts`, money, purchases, documents); no held/parked cart; no shift open/close flow inside Sell |
| Invoice | `features/invoices/invoice-editor-page.tsx`, `invoice-review-sheet.tsx` | Dense editor (customer, terms, lines with discounts, manual discount, warranty, reference, notes, memo); "Invoice & quote settings" opens the Settings dialog over the editor |
| Quote | `quote-editor-page.tsx`, `quote-record-page.tsx` | Record summary column ~10 blocks |
| Purchase | `features/purchases/purchases-workspace.tsx` (2,064 lines) | Step 1 crams period, source, party, device/accessory tabs, condition, cost, IMEI 1/2, serial, accessory lines |
| Purchase orders | 2,194 lines | Two StepFlows; reasonable |
| Stock | adjustments, stocktakes, transfers, lots | Adjustments: one sheet with review inside, not StepFlow; Transfers: unboxed page, no steps; Lots: explicit Load action |
| Parties | 1,902 lines | Add/Edit sheet puts identity, optional details, pricing and terms in one form (31 field labels) |
| Money | `routes/_app/money.tsx` | 15-action directory; till close inside a confirmation dialog |
| Accounting | `/accounting` | Menu of reports/entries/setup; StepFlows exist; acceptable |
| Reports | `/reports` | Filter grid → Apply → table; calm |

Empty states: shared `<Empty>` is unused in home, sell, settings, documents, sales and auth. `docs/status.md:362`: "provisional" costing wording remains in Home, Sell, Accounting, Settings.

## Building blocks already installed

- `components/ui/`: alert-dialog, alert, aspect-ratio, avatar, badge, breadcrumb, button-group, button, calendar, card, checkbox, collapsible, combobox, dialog, direction, drawer, dropdown-menu, empty, field, input-group, input, item, kbd, label, native-select, pagination, popover, progress, radio-group, resizable, select, separator, sheet, sidebar, skeleton, sonner, spinner, switch, table, tabs, textarea, toggle-group, toggle, tooltip, plus custom `record-panel`, `help-popper`.
- Shells in `components/`: `workspace-heading.tsx`, `page-header.tsx`, `simple-workspace-header.tsx`, **`step-flow.tsx` (`StepFlow`, `StepPanel`, `StepContinue`)**, `form-sheet.tsx`, `read-only-detail-drawer.tsx`, `task-action-bar.tsx`, `document-editor-layout.tsx`, `auth-layout.tsx`, `query-state.tsx`, `posting-review.tsx`, `records-table.tsx`, `search-field.tsx`, `leave-guard-dialog.tsx`, `autosave-indicator.tsx`, `getting-started-guide.tsx`, `app-shell.tsx` (1,595 lines).
- Missing: shared onboarding wizard or setup checklist; Accordion; Scroll Area; Command palette.

## Open items from earlier plans

- `docs/refinement/invoice-quote-redesign-plan.md`: B1–B4, F0–F5, R2 lanes done; R2-S and R2-FQ have no progress rows; deferred list at line 143.
- `docs/refinement/pos-source-refinement-plan.md`: phases 1–10 accepted, 11–14 partial browser acceptance, phase 15 Gate C incomplete (11 pass / 2 fail / 5 gaps); open owner decision on Money lock release (line 7).
- Migrations 0075–0081 used; **0082 is the next free number**; reserve it in `docs/specs/upgrade-migration-registry.md` before use.

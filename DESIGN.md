---
version: alpha
name: Khanect Kawave
description: Calm, task-focused staff POS and accounting interface built on the selected Base UI/Luma cyan preset.
colors:
  primary: "oklch(0.52 0.105 223.128)"
  primary-foreground: "oklch(0.984 0.019 200.873)"
  background: "oklch(1 0 0)"
  foreground: "oklch(0.145 0 0)"
  success: "oklch(0.53 0.16 150)"
  warning: "oklch(0.666 0.179 58.318)"
  warning-foreground: "oklch(0.44 0.12 55)"
  dark-primary: "oklch(0.45 0.085 224.283)"
  dark-primary-foreground: "oklch(0.984 0.019 200.873)"
  dark-background: "oklch(0.145 0 0)"
  dark-foreground: "oklch(0.985 0 0)"
  dark-success: "oklch(0.79 0.18 150)"
  dark-warning: "oklch(0.82 0.16 85)"
  dark-warning-foreground: "oklch(0.88 0.13 85)"
typography:
  body:
    fontFamily: DM Sans Variable
    fontSize: 1rem
  workspace-title-mobile:
    fontFamily: Montserrat Variable
    fontSize: 1.25rem
    fontWeight: 600
  workspace-title-desktop:
    fontFamily: Montserrat Variable
    fontSize: 1.875rem
    fontWeight: 600
rounded:
  base: 0.45rem
  overlay: 0.45rem
  button: 1.17rem
spacing:
  section: 1.5rem
  sidebar-width: 16rem
  floating-panel-inset: 8px
  control-height-desktop: 36px
  control-height-mobile: 44px
components:
  workspace:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
  workspace-dark:
    backgroundColor: "{colors.dark-background}"
    textColor: "{colors.dark-foreground}"
    typography: "{typography.body}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.button}"
    height: "{spacing.control-height-desktop}"
  button-primary-dark:
    backgroundColor: "{colors.dark-primary}"
    textColor: "{colors.dark-primary-foreground}"
    rounded: "{rounded.button}"
    height: "{spacing.control-height-desktop}"
  status-indicator-success:
    backgroundColor: "{colors.success}"
  status-indicator-success-dark:
    backgroundColor: "{colors.dark-success}"
  status-indicator-warning:
    backgroundColor: "{colors.warning}"
  status-indicator-warning-dark:
    backgroundColor: "{colors.dark-warning}"
  record-panel:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.base}"
  record-panel-dark:
    backgroundColor: "{colors.dark-background}"
    textColor: "{colors.dark-foreground}"
    rounded: "{rounded.base}"
  warning-note:
    textColor: "{colors.warning-foreground}"
  warning-note-dark:
    textColor: "{colors.dark-warning-foreground}"
---

# Khanect Kawave design system

## Overview

Calm, efficient staff software for cashiers, accountant and owner. It should feel like a clear work counter: the next action, posting boundary, amount and recovery path are easy to find. Avoid fabricated metrics, marketing dashboards and decorative complexity.

This file follows [Google's DESIGN.md alpha format](https://github.com/google-labs-code/design.md/blob/main/docs/spec.md) and holds both design intent and screen-specific decisions. The YAML records a small set of stable design tokens from `frontend/src/index.css`, `frontend/src/components/ui/button.tsx` and `frontend/src/components/workspace-heading.tsx`; those files and the installed shared components implement the running UI. When changing a token, update the runtime value and this document together. [Policies](docs/policies.md) and [API](docs/api.md) govern business truth and permissions; [Status](docs/status.md) records bounded verification evidence.

## Colors

The user-selected shadcn preset is `b6le17DwPa`: Base UI/Luma, cyan theme, neutral base and charts. `frontend/components.json` records the installed style, neutral base, Hugeicons, RTL and menu choices; `frontend/src/index.css` holds the live theme. Cyan identifies the primary action and active navigation; neutral surfaces carry forms, registers and context. Use the semantic variables in `frontend/src/index.css`, including their `.dark` counterparts, instead of introducing feature-specific color values. The `colors` tokens above mirror the core light and dark surface/action pairs; other semantic colors remain defined in the CSS. Preserve the project's primary contrast and button hover fixes.

Use semantic badge and alert variants for status, errors and warnings. Color alone must never explain a posting state, permission or next action. The accessibility target is WCAG 2.2 AA, without claiming certification.

State color describes meaning, not the feature that displays it: primary cyan is for the current action/selection; muted neutral is for draft, inactive or unavailable; success is for a confirmed favorable outcome; warning is for attention or partial progress; destructive is for a failed, invalid or irreversible adverse state. The success and warning variables above are semantic extensions in `frontend/src/index.css`, not a replacement for the preset's core palette. Warning text uses `warning-foreground` on subtle warning surfaces for legibility. A business status such as Open, Sold, On hold or Partly received keeps its exact label and domain meaning even when two statuses share a color role. Consolidate repeated status treatments through semantic variables and shared badge/alert variants before replacing existing feature-local colors. Do not infer a workflow state from its color.

## Typography

Use DM Sans for body text and Montserrat for headings. `WorkspaceTitle` owns level-one workspace titles at 20px on phones and 30px from the tablet breakpoint; CardTitle and FieldLabel keep their installed defaults. Keep money and quantities readable without rounding away recorded precision. Long names wrap or truncate only when the full value remains accessible. English is the current language; RTL readiness does not imply Arabic translation.

## Layout

The staff shell uses a 16rem sidebar with icon collapse and right placement under RTL; Login stays outside it. Sidebar top-level order is Home, expandable Sales, Purchasing, Inventory and Finance, then Customers & suppliers and Reports. Open sections remain open independently. The BranchedMenu connector, active marker and selected-section treatment follow the preset and current role-aware links.

On phones, Sales, Purchasing, Inventory and Finance expose permitted destinations through a floating dock. Inventory keeps Catalog, Devices and Stocktakes visible when permitted; More holds the other permitted pages and indicates the active one. Sales contains only Invoices, Quotes and Warranties, and its dock shows only on those list pages: editor and record subpages such as `/quotes/new` and `/quotes/<id>` own their task actions instead. Its + button opens a Create menu with New sale (the shared workspace over the current page) and New quote; Purchasing has a menu for purchase actions. Inventory offers Add catalog item, Start stocktake, New adjustment (owner) and New draft transfer (owner/accountant), hiding + for cashiers. Finance has a role-filtered menu for customer payment/deposit, supplier payment, expense and a new accounting period. Translucent dock treatment uses the app's muted surface and selected-tab colors with a reduced-transparency fallback; native iOS Liquid Glass refraction is unavailable to web content.

Use `WorkspaceHeader` for the sticky phone header and ordinary desktop header. Browse, register, reports and simple workspaces use `CenteredWorkspaceHeader`: the title sits at the phone viewport center between balanced leading navigation and trailing action/status slots, while desktop retains its normal inline hierarchy. At 360px and narrower, the shared header reserves the trailing actions' actual width and lets the title use the remaining space; do not let actions cover or clip the title to force geometric centering. Guided tasks can use a Back and step header; Money's selected start-aligned action directory remains an explicit workspace exception. Titles remain in document flow. Major sections use `gap-6`; `FieldGroup` uses its default grouping unless a documented compact or comfortable density is needed. Keep descriptive copy at `text-sm` with a comfortable measure. Default buttons, inputs, selects, input groups, toggles and horizontal tabs are 36px from the tablet breakpoint and 44px below it. Keep intentional `sm`/`xs` inline controls and `lg` emphasized actions. Choose columns from available container width; narrow detail panes must stack controls rather than clip them. Tables scroll inside their own container without page-wide overflow at 390px.

### Page families and hierarchy

Every workspace uses one of these structures. This is a shared reading order, not a requirement that every business task have the same layout.

| Family | Reading order | Typical surfaces |
| --- | --- | --- |
| Browse/register | Page title and primary action → search and filters → result count or state → records → selected detail when applicable | Sales, Purchases, Catalog, Devices, Parties, Stocktakes |
| Guided task | Task title and Back/Close → prerequisite and current step → fields → review → one explicit post/save action → terminal result | Sell checkout, receiving, returns, adjustments, transfers |
| Record detail | Identity and Back → status and key facts → related records or timeline → role-allowed actions | Invoices, purchase orders, devices, warranty claims |
| Document editor | Title, Back and save status → customer → lines → terms and notes, beside a live paper preview → one explicit primary action; posting happens in a reviewed sheet | Quote drafts |
| Reports and settings | Workspace title → section/report choice → scoped controls → applied result or form → contextual action | Reports, Accounting, Settings |

Use one level-one `WorkspaceTitle` per page. Lead with the record or task name; supporting status, date and count follow at lower visual weight. Each page has one direct primary action in its header or the established mobile dock. The dock's cross-workspace Create menu may also route to that action; it is persistent navigation, not a second page action. Secondary actions stay in a contextual menu or beside the content they affect. Do not repeat the same primary action in the filter row or empty state when the header or dock already provides it.

Search comes first in a browse toolbar, followed by direct status/type/date filters, then view or export controls. Keep labels and applied scope visible. Grouped text inputs use automatic text direction so English placeholders retain their beginning in RTL layouts and Arabic input can follow its own direction. At narrow widths, stack search above one compact filter/action row when space allows; never shrink controls below their documented touch height or create page-wide scrolling. Empty, loading, error, permission and no-match states occupy the same content region as populated records so the header and navigation remain available.

## Elevation & Depth

Keep the interface mostly flat and task-focused. Use the preset's muted surfaces, borders and overlay behavior; do not add ornamental cards or shadows just to fill space. Main empty states use the shared borderless `Empty` composition and hide empty table headers. Side Sheets float 8px from the top, bottom and outer edge, growing to 12px top/bottom on desktop; bottom Drawers sit flush at the bottom with 8px side gaps. Preserve internal scrolling so an overlay does not move the underlying task.

## Shapes

The CSS base radius is 0.45rem. The installed Sheet and Drawer use `rounded-lg` (0.45rem), while default buttons use `rounded-4xl` (1.17rem); the YAML records these current resolved values. Bottom Sheets are square-edged and downward Drawers have square bottom corners. Keep preset dialog/drawer shapes. Do not apply a new radius to one feature without a shared-component reason.

## Components

Shared Base UI/shadcn primitives live in `frontend/src/components/ui/`. Use their installed variants before adding feature styling; do not overwrite patched button/sheet behavior. Search uses `InputGroup`, adjacent quantity actions use `ButtonGroup`, view choices use `ToggleGroup`, exclusive settings use `RadioGroup`, and booleans use `Checkbox`. Put select options in `SelectGroup`, retain associated labels and use `NativeSelect` when native change events are required. Card actions belong in `CardAction`. Prefer Tailwind layout utilities; custom CSS remains for exact printing, POS grids, accessibility preferences and the documented mobile drawer workaround.

### Component selection

| Need | Installed components and composition rule |
| --- | --- |
| Actions | `Button` and `ButtonGroup`; choose a declared variant and size. `header-action`, `header-status`, `text-link`, and the `menu-row` variant/size own their repeated padding and shape. Feature code may control layout and width, but should not reskin padding, radius, color or typography. Links that perform navigation use the button's supported render/composition path. |
| Fields | `Field`, `FieldLabel`, `FieldGroup`, `Input`, `Textarea`, `InputGroup`, `AppSelect`/`Select`, `NativeSelect`, `Checkbox`, `RadioGroup`, `Switch`, `Toggle` and `ToggleGroup`. Keep label, help, invalid state and error together. `FieldGroup` has default, compact (12px), comfortable (20px), form (16px then 24px), and form-compact (16px then 20px) densities; `responsive-two-column` stacks on phones and uses two columns at `sm`. Choose a named option for repeated forms instead of per-page gap overrides. |
| Navigation and choices | `Sidebar`, `Breadcrumb`, `Tabs`, `DropdownMenu`, `Collapsible` and the app's composed mobile dock. `SidebarMenu`'s branched variant owns the tree hook; `SidebarInset` owns mobile dock clearance. Use real `Tabs` panels for in-place view changes; named filter and form variants own repeated spacing. Use `Collapsible` variants for register rows, guide stages and supporting facts. A route link remains a link. Preserve keyboard focus and selected state. |
| Data and state | `Table`, `Item`, `Card`, `Badge`, `Alert`, `Empty`, `Skeleton`, `Progress`, `Spinner` and `Sonner`. Table variants own grouped Catalog hierarchy, record-column width/visibility, empty-row spacing and numeric alignment; `printHidden` keeps sensitive cost columns out of customer copies. `Item` variants own repeated action-row media and multiline text. The shared `Empty` anatomy is icon (optional), concise title, explanation and an allowed recovery action; do not repeat a primary action already in the header or dock. Keep empty table headings hidden. Use the `warning` Alert variant for attention without implying failure; stacked and inline-action layouts own repeated arrangements. Status labels remain visible. |
| Overlays and help | `FormSheet` for editable desktop Sheet/mobile Drawer tasks; `Sheet`, `Drawer`, `Dialog`, `AlertDialog`, `Popover`, `Tooltip` and `HelpPopper` for their stated intent. `FormSheet footerDensity="compact"` handles the shorter cart footer. `ReadOnlyDetailDrawer` owns the phone detail header, close control and body; scanning, printing, Settings and phone-only filters keep documented specialized layouts. Named Sheet, Drawer and Dialog variants preserve these geometries. Use the Popover's `compact-menu` and `calendar` variants for those menus instead of rebuilding their shape in each caller. |
| Supporting primitives | `Avatar`, `Calendar`, `Separator`, `AspectRatio`, `Label` and `DirectionProvider` retain preset styling and are used only when the content requires them. The account avatar uses a named brand fallback variant; feature code does not assign its own palette. Hugeicons remain the icon family. |

The mobile dock is an application composition of installed controls, not a stock shadcn dock. Its destinations and + actions are role-aware, have keyboard names, indicate the current page, and stay consistent with the sidebar. Do not replace it with a new component package. The shared safe-area footer utilities own phone bottom clearance for task actions; use their named compact/default/roomy sizes instead of per-feature offsets.

On phones below 768px, page workflow actions use `TaskActionBar`: a centered capsule sharing the section dock's muted translucent surface, shadow, reduced-transparency fallback and pressed feedback. It matches the current dock's width and sits 10px above it, with 44px controls and safe-area clearance; the last fields and validation hints can scroll above both. Pages without a dock use the same capsule at the safe bottom edge. Desktop and tablet retain their established task footer layout. `StepFlow` selects the contained presentation inside `FormSheet`, keeping Close and Continue/Post attached to the overlay. Trade-in uses the same capsule in normal phone document flow so short screens can reveal its instructions before continuing. Navigation destinations and draft/posting guards remain separate from task actions.

### Repeated workspace patterns

- `SearchField` composes the official InputGroup with the input first in the DOM, one search icon and a clear action that restores input focus. Callers retain their own scope, debounce and selection-reset rules. Transaction barcode and action-bearing inputs retain their specialized composition.
- `RecordPanel` gives flat records and settings groups one border and corner treatment. Use its named tone, padding, spacing, scroll and divider options. Preserve the separate Card hierarchy, unboxed workspaces, selected-row states, Money action groups and exact print layouts.
- `RecordsTable` renders the shared Table directly with stable record IDs and caller-owned cells, server filtering and paging. Use its density options and the Table header, total-row and numeric-cell variants instead of repeating cell styles.
- `RegisterPagination` uses official Pagination anatomy and actual buttons for cursor changes; it does not invent page counts. `LoadMoreRecords` serves append-only registers. Both lock requests while pending and disappear when no navigation is available; register-specific retry behavior remains with the caller.
- Use official `Kbd` for actual shortcuts. Badge success and warning variants use the documented semantic palette; each domain keeps its own status labels and mapping.
- Add primitives only for an existing interaction. Pagination, Kbd and Combobox fill current gaps. Existing Sonner feedback remains the shared toast exception so notifications use one provider and lifecycle.
- Combobox inactive-option rule: a Combobox offers only records that may be chosen now (for example active customers). A saved selection that has become inactive or is no longer listed stays visible in the input with its state (`Name · Inactive`, `Unavailable customer`) and an associated hint, but is never offered as a new option; clearing or choosing replaces it explicitly. A trailing create row (`Add customer “typed”`) opens the in-flow `QuickPartySheet` prefilled and selects the saved or reused profile. `CustomerCombobox` is the reference composition.
- `DocumentActionsMenu` is a document header's single Actions menu. Actions that do not apply stay listed, disabled, with their reason as visible secondary text linked by `aria-describedby` (not tooltip-only); destructive actions form the last group; route actions stay links.
- `AutosaveIndicator` with `useAutosave` reports a server-saved draft: Saved, Saving…, Unsaved changes, Draft incomplete, Not saved · Retry, Changed elsewhere · Review. Only Saved, Not saved and Changed elsewhere are announced (polite). `useAutosave` wraps `lib/draft-save.ts` (expected version, one idempotency key per attempt, identical retry, explicit conflict rebase) and stops after a business switch; `useLeaveGuard` with `LeaveGuardDialog` asks “Leave without saving?” for in-app navigation and uses the browser prompt on reload while not saved; its `allows` predicate lets an editor move to its own saved address after the first save without asking.
- `PaperPreview` shows customer paper on a muted canvas: the A4 sheet keeps its printed width, scales down (never up) to the pane through a measured CSS custom property, has a plain border and no decorative shadow, and is hidden in print. `DraftDocumentPaper` reuses the posted paper parts with heading level 2, labels itself “Draft — not issued” and “Number assigned when posted/issued”, and has no QR code; a saved record without a frozen revision passes its number and “Not a frozen revision” instead of the draft wording. Posted `CustomerInvoice` output is unchanged.
- Document editors use `DocumentEditorLayout`: from 1280px the form and live preview sit side by side (about 40/60) with independently scrolling panes; below 1280px Edit / Preview tabs keep the Edit panel mounted. `LineItemsTable` uses the Table `line-item` row/cell variants so lines are a table in wide containers and labelled stacked rows in narrow ones; identifiers are LTR-isolated. `DocumentStatusBadge`, `PaymentStatusBadge` (Paid, Partly paid, Unpaid, Overdue, Unavailable) and `QuoteStatusBadge` (adds Declined) keep document and payment state as separate visible labels.
- Shared Sonner feedback appears at the top center so confirmations do not cover fixed Save/Continue actions when another editor opens immediately after saving.

`pnpm run design:lint` combines Google's structural check with the local comparison of documented colors, alpha values and base radius against CSS. These checks support consistency; browser inspection verifies rendering and interaction. Shared components alone do not prove faster rendering.

### Overlays and state

Editable forms use `FormSheet`'s title/description, scrollable body, fixed footer, initial focus, dirty-discard confirmation and pending close lock. A desktop side Sheet and phone bottom Drawer show the same task and review facts. `contentSizing="content"` fits both presentations to their contents up to 94dvh; content-height side Sheets center vertically with equal top/bottom space, while filled Sheets retain equal viewport insets and phone Drawers remain bottom-anchored. Default filled phone tasks retain their 68dvh cap. The shared `footerPresentation="seamless"` removes the footer divider independently of body sizing; New sale and purchase bill previews pair it with compact footer density. `printHidden` hides the entire portal, including its backdrop, on paper. Read-only previews use `ReadOnlyDetailDrawer` with a title, accessible description, close action and scrollable facts; desktop readers retain their own pane. Its named compact (65dvh), standard (76dvh) and expanded (88dvh) caps serve stock movements, stocktakes and device detail respectively. A filter Drawer retains draft/applied scope, while scanner and print dialogs keep their device-specific lifecycle. Document intentional height or presentation exceptions beside the owning component instead of accumulating unexplained viewport values in feature files.

Every interactive component needs its applicable default, hover, focus, selected, disabled, pending and error state. Keep keyboard behavior supplied by Base UI; do not recreate tab, select, menu or dialog roles with ordinary buttons. Preserve visible focus, reduced motion, RTL order and safe-area padding.

Guided StepFlow headers lead with the task title and a compact step counter. Back belongs in the header; integrated Money sheets keep Close and Continue/Post in one footer row. Final actions use StepFlow `finalAction` so Back and Save share a row. Keep draft input, review and irreversible posting distinct; pending actions lock conflicting navigation. Preserve drafts on Back and focus the new step heading. Respect reduced motion.

Keep FieldLabel spacing consistent, grid children `min-w-0`, and selectors bounded. Long select options wrap in the popup while the selected value stays inside its trigger. Side Sheets and bottom Drawers follow the responsive behavior above. Settings opens as a centered dialog over the current page, with a section rail on desktop and selector on phones. Getting started remains in Help & shortcuts with role-appropriate links and no invented completion state. Imports accept CSV or one-sheet XLSX up to 500 data rows and 5 MB, preview before commit, preserve identifiers as text and never silently overwrite a party by matching its name. Label printing keeps exact millimetre geometry; physical calibration remains manual.

## Do's and Don'ts

- **Do** read this document and the affected workspace direction below before changing UI; inspect the shared primitive and current runtime styles before creating a new visual rule.
- **Do** preserve the selected Luma preset, source-backed content, server-owned permissions, amount precision, immutable snapshots and explicit error/loading/empty states.
- **Do** retest an affected control at desktop and phone sizes, including dark mode, RTL, keyboard focus and reduced motion where relevant. Run the required local verification before handoff and state what browser behavior was actually checked.
- **Do** keep `DESIGN.md` tokens in step with runtime CSS and run the official DESIGN.md linter when editing the design system.
- **Do** run the official shadcn lint rules with the normal frontend lint check and keep its zero-warning gate. The exact-name allowlist covers authored CSS selectors and Sonner's installed hook; dynamic print-page rules have one-line source exceptions because paper geometry is measured at runtime. Add a new exception only with a specific reason and verified rendered behavior. The Google linter validates this file's structure and references; neither linter replaces browser review or checks that every page matches the preset visually.
- **Do** classify a screen by page family, use the installed primitive and existing layout contract, then check the affected page at phone and desktop widths. Record a deliberate exception beside its owning component and here when it affects future work.
- **Don't** treat a cleanup as permission for a redesign, replace shared primitives with another component family, expose technical IDs when meaningful labels exist, or invent product facts, metrics, imagery or posting events.
- **Don't** claim that screenshots, empty states or passing tests prove a persisted business workflow or physical printer result. Old mockups and review captures are not active requirements.

## Workspace directions

These sections hold the current task and responsive rules for each workspace. [API](docs/api.md) and [Policies](docs/policies.md) govern posting and permissions; [Status](docs/status.md) records verification limits.

### Account entry

Mode: Operate; guided entry outside staff shell. `/signup`, `/login` and owner-only `/onboarding` share `AuthLayout`: muted two-fifths brand panel and unboxed, top-aligned form on desktop; compact brand/navigation row on phones. Preserve existing Luma tokens and fonts. Form heading and owner/staff tabs have a stable top inset, not vertical centering: additional fields, errors and review content extend downward without shifting the controls above them. Owner/staff tabs distinguish starting a business from joining by invitation; never offer self-assigned roles.

Account fields use installed shadcn Field/Input and InputGroup anatomy. Shared `AccountPasswordInput` embeds a labeled eye toggle; InputGroupButton `icon` size supplies a 44px phone target. Shared Button `field-help` variant renders quiet inline question-mark help with a 24px visual button and 44px pointer area, avoiding enlarged label rows. Help opens on hover, keyboard focus or tap and dismisses on Escape/blur. Keep explanatory hints available through `aria-describedby`; place visually hidden hints within label rows, not as direct Field children (its full-width child rule can enlarge absolute hidden text). Keep labels and validation errors visible; no placeholder-only labels. Theme switch is icon-only with an accessible action name.

Managed account entry consumes server lifecycle readiness and purpose-bound setup/invitation/reset links. Signup acceptance is conditional on mail readiness and does not claim account creation or inbox delivery. Existing members use password step-up; new members choose a password; membership fixes the role. Remove fragment tokens from browser history immediately, retain them only in memory, and never persist passwords. Managed owners with incomplete server onboarding enter saved business configuration; completed and legacy accounts enter Home. Setup saves optional business contacts and simple/detailed/paper defaults with expected version and idempotency, preserves proposals on conflict, and records a completion marker without claiming operational or tax readiness. First invalid field receives focus. Form remains scrollable; tab changes have no authored entrance or layout animation.

New-account invitation validation associates Full name and password errors with their own controls. Focus the first invalid field in form order and clear only that field's validation when it is edited. Existing-account invitations keep current-password-only entry.

References: [Damar Jati’s minimal authentication design on Dribbble](https://dribbble.com/shots/23795631-Authentication-Page-Minimalistic-and-Clean-UI-Design) for quiet split-panel hierarchy, narrow form and restrained copy; [Dribbble split-screen UI](https://dribbble.com/search/split-screen-ui) for account/context composition; [Pinterest signup versus onboarding](https://in.pinterest.com/pin/building-an-effective-onboarding-experience-starts-from-understanding-that-signup-does-not-equal-onboarding-onboarding-is--134122895143285670/) for account/activation separation. User requested reduced copy and anchored tabs in the refinement. Retain explicit labels and real capabilities rather than copying the reference’s placeholder-only fields, stock imagery, social sign-in or commercial claims. Main Khanect website remains separate.

### Home

Current direction: daily task hub, not a metrics dashboard. Preserve global design above and confirmed server readiness.

- Show the Qatar date on desktop. On mobile, keep a single sticky header with the sidebar toggle, centered Home title, a vertical three-dot period/till status menu and a short text action without an arrow (for example, Period); omit the date.
- Keep the mobile sales summary around half the desktop card's height: icon on the left, Sales today and the amount aligned on the right, with supporting copy hidden only on mobile.
- Separate Home task groups and rows with spacing rather than horizontal divider lines.
- Keep Getting started in the sidebar Help & shortcuts menu; do not repeat its entry point on Home.
- On mobile, show each task group as a two-column grid of icon-and-title actions; keep descriptions and arrows on desktop.
- Pending readiness disables its next-readiness action; required-query failure shows Unavailable and Retry. The New sale task remains available so staff can prepare a draft, while payment/posting still require server-confirmed prerequisites.
- Missing period: owner/accountant gets Accounting action; cashier gets permission-appropriate guidance. Open period with closed till points to Money; ready state opens the shared sale workspace. The first Sales & customers task is New sale rather than a second invoice lookup link.
- Empty catalog offers Add items only to allowed roles. Never fabricate sales statistics or readiness facts.
- Shop details is a read-only Sheet/Drawer showing available period, till, currency and human-readable tax state; no posting form.
- Desktop task groups become one column on small screens. Keep role-specific destinations and do not grant permissions through shortcuts.
- Preserve installed semantic colors/type/icons, labeled readiness states, reduced motion, logical spacing, dark/RTL and visible keyboard focus.

### Sell

Current direction: one global sale task over the current page. Preserve global design above, server confirmation and [posting policies](docs/policies.md).

- Home's New sale task, the desktop Invoices header, the Sales dock Create menu's New sale, sidebar New sale and Help action open the same workspace. Sales navigation contains only Invoices (`/invoices`), Quotes (`/quotes`) and permitted Warranties; `/sales` and `/sales-planning` redirect to them (a saved `/sales?original=` return link opens `/invoices?returnFor=`). Other domains retain their own contextual create menus.
- Keep the background route, search/filter state and scroll. Desktop uses a wide right sheet (left in RTL) with item entry beside the cart from 1024px. On desktop and tablet, New sale uses the standard filled side Sheet with the same 8px/12px top and bottom viewport gaps as other Sheets (`desktopContentSizing="fill"`). Empty Items & cart opens at the large single-column width (32rem maximum); adding the first item expands to the existing extra-large width and reveals the cart beside entry from 1024px. Removing the last line restores the narrow form. Payment/review retain the wider presentation. The shared Sheet adaptive-width variant animates width changes only when motion is allowed; phone width and stacked cart behavior remain unchanged. On phones, Items & cart uses `contentSizing="content"` to fit the bottom Drawer up to 94dvh without empty cart space. Phone payment/review retain the full sale presentation and fixed action footer.
- Use one panel for Items & cart → Payment → Review → posted result. Payment and review replace the panel body; do not nest a checkout sheet inside the sale workspace. Barcode lookup, camera scanning and quick customer creation remain focused auxiliary dialogs.
- Close/Escape preserves items, customer, tender, discounts and the retry key while the app stays open. Reopening starts at Items & cart. Explicit Discard requires confirmation and clears the draft. Reloading the browser or signing out ends this in-memory draft; it is not a persisted Held cart.
- Focus identifier/item entry on opening, focus the task title and reset only internal scroll on step changes, and return focus to the trigger on closing. If the mobile sidebar trigger has disappeared, focus the visible page sidebar toggle. Alt+N opens New sale outside editable controls and other dialogs; ignore repeats and composition.
- Warm the existing sale bootstrap and lazy workspace module after sign-in and when a trigger is focused/hovered. Show the panel immediately while data loads, retain a close action, and provide Retry on required-query failure. Do not claim a measured performance gain from preloading alone.
- New sale omits the Items & cart/step subtitle; stage titles and contextual actions carry progression. Device entry shows a debounced exact-identifier preview before addition, clearing stale details immediately when the identifier changes. Use recorded product/variant names, brand/logo, active product photo, edition/attributes, SKU, identifiers, condition, location and notes without invented values. SKU supplier history remains owner/accountant-only and must not be labeled as the exact unit vendor. Sold/unavailable and ambiguous serial matches remain blocked by the fresh Add lookup; preview reads do not post or change stock. Device, Accessory and Service entry retain exact identifiers, quantity and price validation. Add item is distinct from advancing sale; show a short confirmation and update Cart count without moving the page. The Cart control scrolls to the existing cart in the same panel.
- Item entry uses the shared plain `RecordPanel` variant without an outer border or inset padding. Keep the item count in the top Cart control only; omit the duplicate count/Add item row beneath Your cart. Hide Your cart and its content when there are no lines; policy help sits beside Add an item in both empty and populated states. Removing the last row hides the section and returns focus to entry. Help opens on hover, tap or keyboard activation; Escape dismisses it without closing the sale. Blocking validation and readiness guidance remain in their task context.
- Grow the cart with its first two rows, then cap its own scroll region at the measured height of two rows plus half the third. Preserve full row content, including identifiers, pack conversion and price confirmation. Available screen height can reduce the cap; short screens retain one complete row and the form body remains scrollable when entry cannot fit. Scrolling within the cart must not move item entry or the footer. Use the current first rows, resize observation and the viewport budget rather than assuming uniform row heights.
- Separate the Add an item/Cart header from the item tabs by 12px on phones and 20px from `md`. The named sale presentation omits the footer's top divider while retaining its fixed actions and safe-area spacing.
- Camera scanning opens a mobile drawer or desktop dialog, stops the camera when closed, and puts the reviewed result into the identifier field. Accessory barcode lookup stays beside the Accessory label with keyboard-wedge support. Transaction-unit choices appear only for active packs. Service empty/error states and saved-price guidance remain explicit.
- Keep the normal accessory form focused on selection, quantity and price. Omit the recurring missing-accessory/Catalog/Purchases/refresh instruction beneath the selector; loading, empty-choice and failed-query recovery remain contextual.
- Keep Cart identity, quantity, amount, price confirmation and removal. Draft lines support a plain inline editor using compact Field/FieldLabel/Input composition, not a nested tinted card. Save changes updates canonical values; Cancel leaves the saved line untouched. Accessory quantity is editable; device/service quantity is not invented. Item/device/pack identity and selected immutable pack version remain fixed. Fractional pack transaction quantities use the existing conversion API to validate whole or measured stock; do not apply whole-stock integer rules to the pack quantity itself. Price changes keep existing override permissions and explicit confirmation, including when customer changes retain the edited amount. Refresh promotion previews after saved edits. Focus the first edit field, then restore its Edit trigger after Save/Cancel once pending locks clear; stack Edit/Remove within the existing action track. Edit-save pending locks checkout navigation, customer changes and dismissal. Empty/invalid carts cannot advance. The compact footer keeps Subtotal, Continue, Close and Discard together; narrow labels and item tabs must fit at 320px.
- Preserve role-gated pricing, promotion/manual-discount conflicts, exact tender matching, credit reason/override controls and idempotent retry. Block dismissal and duplicate posting while changes are pending.
- Device identifier entry accepts the configured Enter/Tab scanner suffix through exact lookup; modified, repeated and composing keystrokes do not add or post a transaction.
- An uncertain sale freezes the original command, key and review facts. Back, dismissal, discard and replacement remain guarded; Retry same sale explicitly sends that exact command. A later rejection does not resolve an earlier unknown outcome. An initial recognized application rejection permits correction, including 409 `conflict`, `period_closed` and `version_conflict`: the transactional idempotency lock replays a committed key before validation. `idempotency_mismatch` and unknown codes remain uncertain. While uncertain, show the outcome guidance without a contradictory raw last-attempt error. Initial posting also waits for in-flight cart work.
- Only a committed server response shows Sale posted and the saved document number. Offer View receipt, Done and New sale. Refresh affected registers, stock, balances and Home totals underneath. A new sale after success gets an empty draft and a fresh retry key.
- Direct `/sell` links open the same panel over Home and close to Home. A separate replacement-sale request preserves the originating document context and requires confirmation before replacing an existing different draft. Return and replacement posting remain separate.
- Use the installed semantic colors/type/icons and shared primitives; preserve dark/RTL, reduced motion, truthful readiness/tax disclosures and phone containment. No new global tokens or raster UI.

### Invoices

Current direction: a search-first invoice counter at `/invoices` with on-demand receipt and guided return drawers. Preserve global design above, posted snapshots and invoice-linked returns.

- On mobile, use a single sticky header with sidebar toggle, centered Invoices title and compact New action. Omit the date; keep it on desktop.
- Lead with invoice/customer search, then Invoices/Returns and Qatar date filters. On desktop, align all three controls in one row in that order; retain the compact phone layout. Sort newest first; changing filters closes the current receipt rather than silently switching it.
- The Returns tab (`tab=returns`), debounced search (`q`) and Today filter (`date=today`) live in the URL with history replaced, so links and reloads keep the register; defaults stay out of the URL. `returnFor=<invoice>` opens the guided return for that invoice and closing the return removes it.
- Use a full-width, scannable result list. Rows group invoice/customer, date, item count and total; mobile emphasizes identity/total. Open a selected receipt on demand in a desktop right sheet or mobile bottom drawer with persistent Start return, print and full-document actions.
- Render posted identities, amounts, recorded payments/refunds, original credit and tax state. Missing snapshots stay missing. Current customer labels are not historical snapshots.
- Full non-sale documents use one screen title (document number), a single mobile `WorkspaceHeader` row with Back, compact `WorkspaceTitle`, visible Print and a separated three-dot action menu. Keep View party, permitted Pay supplier and Reverse in that menu; reversal still opens the existing review. Desktop retains the description. Below 1280px, phones and tablets share a 60/40 receipt-facts/QR grid: keep Supplier, Posted, Status, Currency and tax text together on the left, with a square QR spanning their rows on the right. Totals follow below. From 1280px, keep receipt facts and totals in two columns; inside the facts column retain left-aligned text and a 240px square QR beside it, close to the facts block height. Printed receipts retain the two-column facts/totals summary and compact 80px QR. Status has hover, focus and tap help explaining that posted does not mean paid; popup primitives use `printHidden` for help that must stay off receipts. Receipt QR thumbnails use the shared `ReceiptCode` and named Button `receipt-code` variant/size; its `responsive` option selects the shared `receipt-code-responsive` size for the shared screen grid, while print always retains 80px. Activate to open a content-sized FormSheet (bottom Drawer on phones, side Sheet on larger screens), with a larger copy of the same bill-number code, Close/Escape and focus restoration. QR data retains black/white contrast and a white quiet zone in every theme. The QR overlay uses `printHidden`; the original 80px QR stays on paper. Embedded and printed receipts retain their own identity heading. Item tables use shared numeric/identity columns and scroll horizontally within the table, including on phones.
- Shared posted identity displays include brand, edition and actual catalog attributes only when frozen on the line. Accessories do not receive empty device-only capacity or identifier fields. Purchase overview shows those catalog facts; detailed SKU/IMEI/serial access stays in Identifiers. Old documents retain only their original snapshots.
- Discount-aware sale/return totals must match recorded net amounts. Posted does not mean paid; original credit is not current balance.
- Start return closes the receipt and opens an on-demand guided return sheet/drawer while keeping the browser list in place. Choose return items → Refund details → Review return retain prerequisite, pending and remaining-quantity guards, with step actions held at the bottom of the drawer.
- Return selection uses recorded original product/variant, SKU, device identifiers, service and stock-unit facts. Recorded missing facts remain unavailable; legacy live-catalog fallbacks are labeled current identity. Entitlement preview loading or failure blocks progression and posting, retains selection/refund entries and offers targeted retry on item, refund and review steps; cached failed values never supply a refund. Exact zero-net returns remain supported.
- Show only returnable lines for each category; a single empty state covers invoices with no remaining items. Associate accessory quantity errors with their input using stable IDs, `aria-invalid` and `aria-describedby`; clearing or correcting a value clears its error. Keep exact precision, whole-number and remaining-quantity guards, draft retention and posting retry keys unchanged. Preserve loading/retry/empty/no-match, dark/RTL and keyboard access.

### Quotes

Current direction: one searchable set of quotations, sales orders and held carts at `/quotes`, all types shown by default, with a Table / Board switch; drafts open in the document editor at `/quotes/new` and `/quotes/<id>`, and saved records open as a record page beside the customer paper. Preserve global design above and the server-owned planning lifecycle.

- Search (`q`, debounced), Type (`type`), Stage (`stage`) and Board view (`view=board`) live in the URL with history replaced, so a link, reload or Back restores the register; defaults stay out of the URL and Clear filters resets them in one change. Rows are links to `/quotes/<id>`; the header's New quote links to `/quotes/new` (`?type=sales_order|held_cart`, `?customer=<id>` preselect).
- Table view is the default: show number, customer, type, actual status, line count and QAR total in scannable rows. Do not label total lines as remaining lines; the summary response does not supply remaining quantities.
- Board view groups the same filtered records into Draft, Issued, Accepted, Partly fulfilled and Closed. Closed includes fulfilled and cancelled records, with their specific status visible. Board columns scroll within the component on narrow screens, never across the page.
- Keep the desktop browser controls in one row with search first, then direct Stage and Type selectors and a compact Table / Board icon switch. Label both selectors, and give each view icon an accessible name and hover/focus tooltip.
- On mobile, use one sticky header with sidebar toggle, centered title and compact contextual action. Show a full-width search field below it, followed by one aligned row of Stage, Type and Table / Board controls. Keep the search, both selectors and both view buttons at the same 44px height on mobile and desktop; truncate long selected values within their controls without overflowing the page.
- Empty, loading, error and no-match states remain useful in either view. When nothing matches, center the shared Empty state in the available page area without a bordered card or empty board columns.
- Drafts use the Document editor family: Back, the title (New quotation / sales order / held cart, or the number), status badge and save status, then Type, customer (`CustomerCombobox` with inline Add customer that returns to the draft), scan/search-to-add lines (`ItemSearchField`, customer-aware prices), the line table, captured total (promotions apply at issue or acceptance) and memo, beside a live `DraftDocumentPaper` with the shop name and the customer's payment terms. A new draft is created on its first complete discrete change (adding a line, choosing a customer or type, leaving a field, or Save draft) and the page moves to its own address without losing later edits; afterwards it autosaves with the expected version. A conflicting save stops at Changed elsewhere · Review with Reload and keep my edits or Discard mine; leaving while not saved asks first. Changing the customer reprices lines that follow the customer price; staff-entered and pack prices stay.
- Each state has one primary action and an Actions menu for the rest: draft quotation → Issue quotation (saves, reloads the record, then the detailed issue review with expiry, keep/refresh prices and their totals, reference and terms, or a legacy confirmation); draft sales order → Accept order (owner/accountant); held cart → none; issued detailed revision → Send approval link, else Record acceptance; issued legacy quotation → Record acceptance with one keep/refresh price choice; accepted → Convert to invoice; partly fulfilled → Invoice remaining; fulfilled/cancelled → none. Unavailable menu items stay visible with their reason, Cancel is last, and an unreadable revision shows “Quotation revision unavailable — Reload” instead of a primary action. Draft save problems or changed availability disable the primary action with a visible reason.
- Saved records show a summary column (customer, type, validity, reference and terms, captured total, version, price/availability warning with Refresh current conditions, current lines, the non-reserving note, collapsible email delivery history, stock holds with Hold stock… in a sheet for owner/accountant, and posted invoices) beside the frozen revision paper; records without a frozen revision show their saved lines marked “Not a frozen revision”.
- Convert to invoice is a guided sheet: Quantities (remaining prefilled, frozen entitlement shown) → Payment (open period, settlement, invoice dated today in Qatar) → Review → Post invoice → posted result with View invoice. It keeps one retry key until a committed post, locks while posting, keeps every entry after a rejection, and allows exact zero-amount invoices without settlement.
- Lifecycle requests claim a synchronous in-flight guard before dispatch and keep the page locked through the result refresh. Detailed revision commands keep their retained-command recovery (identical retry after an ambiguous failure, Reload for review after a conflict) and verified PDF downloads.
- Quantity items need an active base unit before a draft can be saved. Associate prerequisite guidance with the line; retain quantities and prices during catalog refresh. Historical unit locks remain authoritative. No drag-and-drop status changes or inferred stock holds; nothing here posts stock or accounting except Post invoice.
- Use existing cyan/neutral tokens, readable money, visible keyboard focus, dark/RTL support and reduced motion.

### Warranties

Current direction: option 3, the inline device dossier. Preserve global design above, exact sold-device identity and server permissions. This is a claim-note workspace, not a repair board or legal entitlement engine.

- Desktop uses full-width device rows; selecting a row expands its saved note and coverage inline. Selecting the open row collapses it. Mobile opens the selected claim in a bottom Drawer with a fixed status action. Search all identifiers, manufacturer scope, notes and claim state.
- Keep the page title alone. Place Search, the Claims/Devices/Policies tabs, and the active tab's status filter in one 44 px row on desktop. On phones, Search occupies the first row; tabs and status share the second. Use short visible tab labels where space is tight, while retaining the full accessible names. Switching tabs clears search and status.
- The tab track uses the same quiet surface tone as Search and Status. Use the shared Tabs pill and selected-fill treatment so this workspace matches the other browse filters.
- On wide desktop, size each tab to its full label instead of giving the three tabs equal widths; "Device warranties" must not crowd "Policies". From 1024 to 1279 px, retain short visible labels so Search has enough room, while the accessible names stay full.
- Keep the owner/accountant More actions trigger as a square vertical three-dot icon on desktop and mobile, with its accessible label and menu intact.
- Place the More actions trigger before the primary New claim action, so the primary action is at the outer edge of the header on desktop and mobile.
- Open/Noted/Closed describe claim workflow, not warranty validity. Each row is a semantic button with its true device identifier, state and expansion state; keyboard activation opens it. If filtering hides the selected claim, keep other matching rows visible without substituting a mutation target; require explicit selection for its detail/actions.
- Devices browses server-paged saved warranty snapshots, not capped device lists. Search covers recorded identifiers/type/scope and saved coverage; fixed None/Active/Expired/Voided choices filter validity independently. Apply filters before cursor paging, scope caches by consumer/search/status and business/session, and report loaded matching snapshots rather than an invented total. A failed next page keeps prior rows and offers Retry.
- New claim uses its own server-paged active-snapshot picker with search/load-more/retry and cost-free identity. Preserve explicit selected snapshot, identity, coverage and note across search changes, paging, Review/Back and rejected Save; absence from filtered pages is not proof of ineligibility. Keep its deduplicated option available outside current results. Only an explicit replacement or sheet reset changes selection; the server rechecks eligibility when saving.
- Detail shows the saved note and coverage first, with all identifiers in an accessible disclosure, then dates, explicit missing states and permitted sale/device links.
- Current API records do not supply product model names or photos. Use verified identifiers and the existing device icon; never fabricate a model, image, or date from the concept mock.
- Coverage comes from saved `DeviceWarrantyView.coverage_text`, never substituted from current policy wording. Do not fabricate timestamps, repair promises, entitlement or metrics.
- Claim creation uses active snapshots, nonempty note, current-selection revalidation, details/review, pending locks, retained Back values and terminal success.
- Status editing initializes current claim state, rejects unchanged/invalid save, revalidates before PATCH and never changes warranty snapshot. On mobile, edit replaces detail rather than stacking dialogs.
- All staff may create/update claim notes; policy creation remains owner/accountant. Backend authorization is final.
- Preserve each query's loading/error/retry/empty states, clear-search recovery, dark/RTL, logical focus and 390px containment.

### Purchases

Current direction: date-grouped posted-bill register with contextual supplier returns, based on the [selected desktop/mobile concept](design-options/purchases/03-linked-activity-reference.png). Preserve global design above, books permissions and immutable document facts.

- Desktop (1280px and wider) uses the official Resizable list/receipt composition with a 35/65 starting split, keyboard-enabled drag handle and minimum pane widths. Leave 24px below the shared search/filter row. Expand bill reader hides the list, Show bill list restores the last split, and Close bill reader restores the full-width list; choosing a bill reopens the reader. Preserve the selected bill, receipt tab and filters, and return focus after pane actions. Each desktop pane scrolls within the viewport; compact list columns and per-item receipt facts follow actual pane width, with the receipt table reserved for at least 36rem. Below 1280px, rows open the existing responsive Sheet/Drawer instead of stacking a second reader below the list. The compact mobile header keeps the sidebar toggle, centered title and purchase actions menu together. New purchase and return remain isolated entry/payment/review flows.
- Group visible primary bills by their posted Qatar day. On the Purchases tab, place exact originating-document-linked returns directly under the source bill, labeled with the return's own date; clicking one opens the Returns tab and its receipt. The Returns tab still lists all returns on their own.
- Keep the bill row's selection and keyboard-focus rings inset, so the pane's scroll boundary preserves the full rounded outline.
- Date-group headings use typography and spacing without a bottom divider adjoining the first bill's rounded selection outline.
- Search is first. On desktop, search, Purchases/Returns tabs, type and Qatar date filters share one full-width row above the bill list and receipt. On phone and tablet widths, use a full-width search row followed by one aligned row of type, Qatar date and Purchases/Returns controls, like Quotes. The tabs retain purchase/return icons and accessible names; phone widths show the icons only to leave room for both filters. At 320 px, filter values may truncate while accessible labels and full option lists remain. Controls use matching 44 px heights. On all widths, the header's vertical three-dot menu shows the filtered bill count, sort order, CSV download and Purchase orders; there is no third toolbar row.
- Search bill, party and posted product/variant/SKU/IMEI/serial snapshots, not mutable device identity. Filter exact type and Qatar calendar date; sort stably.
- Selection defaults to the first loaded bill only before an explicit choice. A chosen ID missing from current loaded results shows Bill unavailable, never another receipt, return origin or print target. Retain its ID so Load more or reappearance restores it; choosing another row is deliberate. Unavailable split/expanded readers keep Show bill list and Close controls, with a usable focus fallback when the old row is absent. Existing filter/kind reset semantics remain. CSV contains visible rows only, safely quoting values, formula-leading text and long digit identifiers.
- Show real quantities, costs, amounts, settlement and Original supplier credit. Recorded credit is not current payable balance.
- Compact receipt status sits beside the supplier/customer identity, with no standalone status row. Overview shows item names and financial facts; Identifiers is the single place to inspect recorded identifiers, without repeated per-item links in Overview. Open full bill uses the shared outline button treatment while retaining navigation-link semantics.
- Tablet bill previews use the shared FormSheet half-width size: at least 50vw or 32rem, capped inside the normal viewport insets. From 768px, show the item table with a 36rem minimum width and horizontal scrolling inside the shared Table container. Phone previews retain per-item facts. All preview sizes omit the read-only subtitle, place Close at the header's inline end, and show Start supplier return and Open full bill side by side in one footer row; below 640px the primary label is Start return. FormSheet's named mobileClosePlacement="header" option retains dirty/pending dismissal guards; other workflows keep their existing footer Close. Desktop split readers retain their container-based table/facts transition.
- Dual IMEI remains one unit. Related returns use exact originating-document linkage.
- Direct purchases and purchase-order receiving offer Scan, Paste and Copy on IMEI/serial entry. Keyboard scanners fill the focused field; Enter never posts or adds stock. Phone actions sit below the full-width number so narrow screens can show the complete identifier; desktop actions sit inline. Receiving's per-unit fields stack below 1280px to keep identifiers and their actions clear beside the sidebar. IMEI 2 is optional on the same physical unit. Show copyable identifiers in the direct-purchase draft; persistence happens only on posting. Reject malformed or repeated draft IMEIs before continuing intake, while retaining authoritative server validation.
- Print renders the complete posted document regardless of selected preview tab. Full-document route remains available.
- Contextual return closes mobile preview, preselects the source, focuses the flow heading and retains eligibility checks. Back preserves draft state. Supplier return uses the shared compact purchasing task header with Back, one task title and tappable/hoverable help; omit the duplicate policy banner and Return lines heading. Period and original purchase lead the Return items step. Group accessories and devices with FieldSet/FieldLegend and shared Item rows: posted item names and SKU stay on the left, remaining stock and a labeled quantity control remain adjacent, and device identifiers remain readable. Show field-specific quantity errors only when invalid; keep one selection/return-total summary and the guarded step actions. Refund and review retain posting, stock, settlement and retry rules without implementation copy in the product.
- Preserve loading/retry/empty/no-match, permission denial, export guards, keyboard semantics, dark/RTL and compact per-item mobile facts.
- Direct device intake retains the explicitly selected variant and entered identifiers/cost when refreshed choices omit or deactivate it. Show its unavailable name/SKU with associated guidance; only an active variant may be newly added, and replacement requires an explicit choice.
- Purchase orders and receiving are real separate workflows; never synthesize their state from the bill reader.
- The generated concept's sample suppliers, dates, amounts and extra sidebar destinations are illustrative only; runtime content and navigation come from existing sources.
- New purchase and Supplier return use distinct sticky task headers with the same desktop/mobile hierarchy as Purchase orders. The direct purchase note links to Purchase orders so staff can choose between stock already received and a future order. The purchase form keeps source and period outside the Device/Accessory tabs; switching tabs retains draft entries, and the item summary remains visible below them. The return flow keeps its own step and posting rules.

### Purchase orders

Selected direction: [cross-supplier ledger with receipt history](design-options/purchase-orders/01-ledger-with-history-reference.png). This is the first hybrid concept selected on 25 September 2026. The sample suppliers, amounts, dates, progress bars and sidebar details in the image are illustrative only; runtime records come from the API.

- Show a searchable, status-filtered, newest/oldest order register across suppliers. Selecting an order keeps the register visible beside exact order lines and receipt history at wide desktop widths. Below 1280 px, selecting an order opens the existing Base UI bottom drawer so the list remains readable.
- Keep the mobile header sticky with the sidebar trigger, centered title, action menu for reorder planning and New action. Search comes before the status and sort controls; at 320 px they still share the second row without page overflow.
- Use summary receipt status in list rows. The API does not provide comparable aggregate quantities in list summaries, and order lines can use different units. Show ordered, received and remaining quantities per line in the preview; never infer a mixed-unit progress bar or fabricate receipt events.
- Build the timeline from the order's recorded creation, confirmation, posted purchase receipts and cancellation timestamps. Link each posted purchase to its document. In compact previews, Summary keeps the timeline visible and reveals the per-line quantities through the Order lines disclosure; History isolates the timeline.
- Keep draft editing, confirmation, cancellation, reorder planning and receiving in the existing full-order flows. A confirmed order with remaining quantities can start receiving from the preview; a draft cannot. Receiving, not confirmation, posts stock and supplier accounting.
- Receiving retains entered device identifiers, conditions and manufacturer scope when quantity is temporarily blank or reduced. Only the active unit prefix is displayed, checked and submitted. Validate every nonblank line quantity with an associated error; blank and valid zero quantities deliberately omit that line.
- Every subtask uses the same sticky mobile header and desktop heading scale as the register, with its own name: Reorder planning, New/Edit purchase order, order number, or Receive order. Back returns to the register, except receipt entry returns to its order. The order form leads with supplier and lines; optional reference and memo are disclosed below the lines. Reorder planning has a borderless empty state; order detail shows per-line quantities as mobile facts and a desktop table.
- The unfiltered empty register has one create route at each width: the header action on desktop and Purchasing dock menu on phones. Its empty state explains the next step without repeating that action; filtered-empty state may offer Clear filters.
- Preserve empty, filtered-empty, loading, retry, permission, dark, RTL, keyboard and responsive states. The side pane and drawer must not create page-wide overflow.

### Trade-in

Current direction: guided questions, one active task at a time. Preserve global design above, books-role gate and atomic linked purchase/sale API.

- Sequence: eligible customer, common open period, incoming device/value, exact outgoing device/value, separate settlements/applied amount, review/post.
- Only active dual-role customer/supplier parties qualify. Do not invent phone data for name-only search.
- Incoming stock uses active serialized variants and validated IMEI(s) or serial/manufacturer scope. Outgoing unit must be currently available and exactly identified.
- Purchase and sale values/settlements remain separate. Applied amount is positive and bounded by both document values and both on-account amounts.
- Review all identifiers, values, tenders, terminal references, totals and per-transaction credit remainders; never label remainders as current party balances.
- Continue validates current loaded objects, not retained IDs. Refetch invalidation returns to first invalid step. Back keeps drafts; transitions focus headings.
- Keep trade/purchase/sale idempotency keys and atomic posting. Success is terminal with both document links and explicit Start another; no accidental repost.
- Narrow centered reading column, desktop Sheet/mobile Drawer for settlement, one dialog/task at a time. Preserve recovery, pending locks, dark/RTL, bidi isolation and 390px behavior.
- On short phone viewports, the task footer stays in normal flow so instructions and validation text can scroll into view before Continue; desktop can keep the footer sticky.

### Catalog

Current direction: the selected first ledger concept, with brand-grouped products and nested variants. Preserve global design above, catalog permissions and truthful product/variant semantics.

- Search products, brands, variants, SKU, tracking and identifier kind; keep parent context for variant-only matches. Brand-group “Show only this brand” intersects the current search and category rather than clearing either; clearing search retains the chosen brand.
- Group by trimmed case-insensitive brand, alphabetically; historical records without a brand appear in a final Brand needed group. First product opens once on an unfiltered clean load.
- Brand counts sit beside the brand name as a muted bracketed number, e.g. Apple (20); omit a separate trailing product-count label. Keep the three-dot action column aligned.
- Brand groups are disclosures. The first brand opens on an unfiltered clean load; other brands stay collapsed until selected. Search matching brands open independently and clearing search restores browse disclosure.
- Search disclosure is separate from ordinary browse disclosure. Each query starts expanded, supports collapse/reopen, and clearing restores previous browse state. Delayed results must not initialize browse state from filtered data.
- Products do not claim variant SKU/tracking facts. Desktop shows aligned identity/SKU/tracking/category/actions; mobile presents the same facts compactly. Product and variant status belongs in the row menu, with permission-gated archive/restore actions; omit repeated Active chips from the table. Product edit and Add variant are tooltip-labeled icons beside the three-dot trigger. Shared TableCell `catalog-actions` reserves one trailing action column at all widths.
- A specific variant opens a product profile from the physical right on desktop and a bottom drawer on mobile. Lead with the managed brand and its real logo, then the model, sellable option and uploaded product photo. Group variant details, product specifications, stock identifiers and supplier history separately. Use real variant and parent product fields; individual device IMEIs/serials belong on Devices, not on the catalog variant. Missing media stays explicit and offers Add photo to permitted staff. Preserve keyboard activation, focus, dismissal and the selected row when the drawer closes.
- Profile editing opens a nested FormSheet, with fixed footer actions, validation, pending protection and dirty-dismiss confirmation. Shared SheetContent `catalog-profile` is 42rem on desktop; a 32rem editor and a small parent retreat leave roughly one-fifth of the profile visible behind it. On-demand layered editors first commit a closed desktop root, then open on the next frame so Base UI runs its starting phase; mounting already open would skip that phase. Focus stays within the new editor and uses prevent-scroll. The shared `layered` motion brings desktop editors in from the screen edge over 400ms with a natural ease-out and matches the profile retreat to that timing. Closing retains the existing 200ms motion; reduced-motion preferences remove the transition. Phone keeps its established drawer motion. Add variant uses the same layered entrance. Full-page receiving workflows use the named `workflow-enter` motion (400ms, gentle upward reveal), excluding the dock and disabled for reduced motion. Tablet keeps a narrower profile with standard screen insets; phone uses stacked drawers and a header close control. Edit product specifications separately from SKU-specific color, storage, barcode, identifier, unit and condition. Server history constraints remain authoritative for tracking changes. Cashier profiles keep copy, labels and device browsing without write actions.
- Variant details show the optional edition and actual product attributes without inventing generic storage/color placeholders. Books-role staff also see Suppliers derived automatically from non-reversed posted supplier purchases, with receipt counts and last received date. Orders/drafts do not establish a supplier history; receiving uses the existing SKU rather than copying a second Catalog product. This history does not replace the explicitly configured preferred supplier.
- Keep the Products, Variants and Services switch, brand filter and category filter usable at narrow widths; keep search and the primary add action visible without horizontal overflow.
- Products uses the installed shadcn Table, TableHeader, TableBody, TableRow, TableHead and TableCell components with native table semantics. Keep row dividers disabled as requested; retain the outer boundary, grouping, disclosure controls and tree guide.
- Connect brands to products and products to variants with rounded, logical-direction branch guides like sidebar folders. Branches stop at the final sibling; continuation guides pass through expanded descendants. Shared TableCell `catalog-branch` owns the guide and indentation. Add variant stays inside the group without joining the variant branch.
- Brands use uploaded logos when available, otherwise brand initials; never fabricate a logo. Brands, products and variants expose a labeled vertical three-dot menu with keyboard dismissal and focus restoration. Brand menus expand/collapse all products, filter the brand, copy its name, and permit owner/accountant brand management or adding a product with its brand preselected. Product menus disclose variants, copy the name, print labels scoped to the product, open a named variant detail, edit product information, add a fixed-parent variant and manage a chosen variant’s pricing. Cashiers retain browsing/copy/labels/details but no write actions. All three levels align menu triggers at the table’s trailing action column, separate from status. Variant menus open details, copy SKU and permit fixed-parent creation or pricing for that exact SKU. Phone products (phone category/name or existing IMEI options) automatically expose color and storage capacity with GB/TB; other products can opt into those fields. The entered facts form the persisted variant name, which remains editable; do not store SKU-specific color/capacity as shared product attributes or invent manufacturer availability. Reject nonpositive or invalid capacities. Shared existing editors retain validation and dirty-dismiss protection.
- Owner/accountant contextual Add variant opens one details step with parent fixed. Required values, dirty-dismiss protection and cashier write denial remain intact.
- Keep product/model, sellable variant/SKU, and immediate service terminology explicit in Add item. Place the short help control beside the Choose item type step heading; do not repeat that heading or its explanation as a separate visible row. Variant details lead to New purchase for physical stock and Manage pricing for selling price; creating a catalog row alone never receives stock. Purchase and purchase-order drafts can open Catalog in another tab and refresh item choices without losing the draft.
- Products are model families: Brand › Product (model, e.g. iPhone 17) › Trim (edition, e.g. Pro Max) › Variant (color/storage SKU). Trims are managed per product; variants optionally link one trim and show its name in product rows and the Variants table; the Add variant step offers a trim picker that resets when the product changes.
- The More menu and Add item chooser offer Add model and options: select an active brand, choose an existing shop model or a reviewed manufacturer example, then enter only real sellable options. Manufacturer examples are linked references, not a live catalog or guaranteed local availability. Each option has a unique shop SKU, optional barcode and optional manually entered base price. Preview and commit use one atomic import transaction. Brand management provides logo upload, rename and activation; new item forms require a managed brand while historical unbranded products remain visible for repair.
- Mobile form drawers leave about one-third of the screen visible above them and scroll their content. Guided flows keep Close and Continue or Save in the same bottom row.
- Import catalog accepts an optional services CSV alongside the variants file; both preview together and commit once. Variant rows support trim (auto-created) and base_selling_price columns.
- Use `bdi` for directional data. Preserve loading, retry, empty/no-match, accessible clear, keyboard disclosure, dark/RTL and 390px behavior.
- Unit conversion, import, labels, pricing and other current catalog capabilities remain governed by source and API contracts; this layout brief does not exclude them.

### Devices

Current direction: lifecycle-grouped register plus exact identifier lookup. Preserve global design above, permission-gated costs and existing device-detail actions.

- Browse status groups or select IMEI/Serial for exact server lookup. Counts describe fetched results, not invented global inventory.
- Keep search on the first row and place the identifier selector beside the scrollable status tabs at compact widths. At 1024 px and wider, align search, selector and tabs in one 44 px-high row.
- Available/Return hold begin expanded; Sold/Written off remain collapsible. Search/filter disclosure is independent and clearing restores browse disclosure.
- Dual IMEIs remain one physical device and one selectable row. Its accessible name includes all exact identifiers.
- Resolve product/variant labels from catalog; unavailable metadata is explicit rather than invented.
- Cashiers receive no cost header/value. Null cost is unavailable; zero is QAR 0.00.
- At 1280 px and wider, desktop aligns identity, identifiers, SKU, condition and allowed cost beside a persistent selected-device pane. Below that width, full-width rows open a bottom detail drawer. Preserve dark/RTL, focus and 390 px containment.
- Row selection shows identifiers, product details, location and role-gated current cost. `Open full device` reaches `/devices/$deviceId`; existing identifier correction, hold release, write-off, periods, authorization and idempotency remain authoritative.
- Wide initial selection may default to the first loaded row only before an explicit choice. An explicitly selected ID missing from refreshed results shows the existing Empty anatomy in the reader, never another device or its actions. Reappearance restores that ID; choosing another row replaces it deliberately. Search/status/clear retain their existing explicit selection-reset semantics; narrow drawer behavior is unchanged.
- The catalog has no product image field. Use the existing device icon until real product imagery is stored; never imply that a concept photograph is a recorded device image.
- Devices enter through validated intake, never through a decorative register action. Empty/no-match and Retry remain recoverable.
- Owner/accountant `Receive device` opens the real new-purchase flow. Catalog describes a model/variant; exact IMEIs belong to individual received devices. Register previews and full device pages offer Copy for the raw identifier, retaining leading zeros for pasting into another sale or cell. Clipboard failures explain manual copying; camera failures retain manual entry.

### Stock movements

Current direction: option 3's source-trace register. Preserve global design above, the existing read-only stock history contract and role restrictions.

- Show posted movements as one selectable row per ledger event, with occurrence in UTC, movement type, item and SKU, signed quantity/value, and an independently usable source-document link. Add location as a column when the wide register has room; keep it in the row and detail on smaller screens.
- Keep date, location, movement type, variant and exact device-ID filters. Applying or clearing filters resets pagination and selection. Reject an inverted date range before applying it.
- At 1280 px and wider, keep the selected movement in an adjacent detail pane. Below 1280 px, use full-width rows and a bottom detail drawer. On phones, put the filters in their own bottom drawer above the list and keep CSV export reachable beside Filters.
- The detail shows recorded source, actor, reason, device, journal, location and values when present. Link to the authoritative document route. Identify legacy location backfills explicitly rather than presenting them as recorded historical locations.
- Empty, filtered-empty, pending and failed requests must remain legible and recoverable. Cost/value access remains restricted to owner/accountant roles; cashiers do not mount the history query.
- Use existing app tokens, typography, Hugeicons, focus states and logical direction classes. Mock data and imagery are visual references only.

### Stocktakes

Mode: Operate. The selected direction is option 1's session register and selected-session detail. Follow global design above, stock posting policy and the existing stocktake API.

- Put Start new draft in the page header. Its dialog creates a snapshot at the current location with an optional note; creation never posts stock or ledger entries.
- On phones, use the Purchases-style one-row navigation header: sidebar control at the left, centered Stocktakes title and a compact “+ New” action at the right. The app shell must not add a second mobile sidebar control or a full-width action row below it.
- Show sessions as a scannable register with location, state, real counted-line count and UTC update time. The summary API does not provide the total line count, so show a denominator and progress only after loading one session's detail.
- At 1280 px and wider, keep the selected detail beside the register. On narrower screens, show full-width session cards and open a bottom detail drawer after selection. The detail includes snapshot time, location, count progress, saved lines and the next action.
- Continue counting opens the existing full editor. Preserve editable counts, version protection, stale rebase/recount, and owner-only approval in an open period with a reason. When unsaved count entries exist, rebase requires explicit loss confirmation tied to that session and snapshot version. Retain that version in the description throughout closing animation. Cancel or server rejection retains those entries; successful rebase discards them and retains saved counts for explicit recount. Never silently carry stale unsaved counts onto a new snapshot. Posted sessions remain read-only.
- A committed approval marker establishes Posted/read-only even when zero variance creates no adjustment document and the persisted status remains draft. Approval takes precedence over later stale/recount observations; the register and editor must agree.
- Selected-session saved lines support name/SKU search and All/Uncounted/Variance review filters. Show Counted, Expected and Variance as separately labelled exact decimal strings, including zero counts; never infer variance with floating-point conversion. Isolate labels and complete count/progress phrases, and explicitly LTR-isolate canonical numeric quantities so RTL never moves a leading minus or reverses numerator/denominator order. Reset filters when changing session. The internal device UUID is not an IMEI/serial and is not a search promise or primary row identity. Filter counts and clear/no-match recovery describe that loaded session only.
- Use real stocktake fields and existing icons. The image concept's product thumbnails, explanatory subtitles and quantity totals are illustrative, not records to invent. Keep empty, pending and failed states recoverable.

### Adjustments

Mode: Operate. Visual authority: selected [ledger and drawer concept](design-options/adjustments/01-ledger-and-drawer.png). Keep the existing owner-only API and [posting policy](docs/policies.md#stocktakes-and-adjustments).

- Lead with posted history: reason, note, location, line count, server-confirmed value, and actual document link. Mobile uses compact history rows. Never invent dates, records, or summary metrics.
- New adjustment opens a right sheet on desktop and a bottom sheet below 768 px. Mobile has one navigation row with sidebar control, centered Adjustments title, and compact New action.
- Use readable catalog variant names and SKUs. Preserve period, location, reason, note, multiple signed-quantity lines, serialized shortage/device details, surplus cost/lot/expiry/supplier details, and explicit shortage-lot allocations.
- Review validates without posting and freezes the submitted payload. The final Post adjustment action is explicit and permanent; only server success creates a posted-document confirmation.
- An uncertain response locks editing and preserves the request/key for a safe retry. A definite client rejection allows correction. Closing/reopening retains the draft/review within the mounted page.
- Keep the footer reachable while form content scrolls, including at 390×844. Reuse global fonts, tokens, keyboard focus and dialog behavior. The sheet overlay override is local to this surface.

### Transfers

Mode: Operate. Shared responsive header and unboxed draft/history sections using preset controls. Keep source/destination, line identities and movement quantities clear on narrow screens; use container breakpoints for draft lines. Resolve identifiers to loaded item/device labels where possible.

Draft dispatch shows the exact full requested quantities read-only with LTR isolation and explains movement from source into transit. Cancelled drafts are terminal, show that no stock moved, and expose no receive/return/loss controls. Preserve carried value, partial receipt/return/loss rules, permissions, posted finality, and idempotency. No cosmetic change may combine or bypass posting actions. See [Status](docs/status.md) for verification limits.

### Lots & expiry

Mode: Operate. Shared header, local name/SKU search, item selector and explicit Load action, followed by tracking, balances, attribution and expiry sections. Search only filters quantity-tracked choices, including inactive historical stock. Retain the drafted item when filtered out; match counts exclude that retained non-match. Clearing search restores choices. Search Enter must not apply the draft; keyboard activation of Load still works. Only Load changes the inspected variant. Label the loaded item by name/SKU above its sections and explain when a different selected item awaits Load. If current choices omit it, retain its last explicit identity with unavailable-choice guidance; missing names/SKUs remain unavailable with an exact ID fallback. Keep settings and attribution scoped to the loaded variant. Use location names when available and preserve unknown-identity fallbacks.

Do not imply a global fixed expiry window: alert settings are variant-specific. Preserve legacy attribution, quarantine, exact quantities, average costing, permission checks and idempotency. See [Status](docs/status.md) for verification limits.

### Parties

Current direction: searchable directory and selected account reader. Preserve global design above, party permissions and separate customer/supplier accounting.

- Shared Customers & suppliers header with a centered phone title and start-aligned desktop title. Search and Add share a row; Customer groups remains in the overflow menu. At phone and tablet widths, role and icon-only status filters share the second row; status icons have accessible names and hover/focus tooltips. Desktop status filters retain visible labels.
- Dedicated detail pages lead with the party name as the single level-one title, using the shared centered phone header with Back on the leading side and compact Edit/More actions on the trailing side. Desktop keeps the compact Back to list link above identity and shows the Edit label. Role and status follow identity; contact, creation context and terms share the page alignment, with technical IDs disclosed last. Transaction history and separate customer/supplier accounts use level-two headings and the shared 24px section rhythm without duplicate divider lines or an outer account border. The embedded desktop reader retains its level-two identity and level-three sections. Empty history/account states use the borderless compact Empty composition.
- Search saved names, legal name, address, phone, primary/secondary email, contact person and job title. Trim and case-normalize whitespace-separated tokens; every token must match a real profile fact. Intersect search with All/Customer/Supplier and Active/Inactive. Parties with both roles appear in both Customer and Supplier results; their role badge still says Both. Counts distinguish visible from total loaded records; isolate the complete count phrase with `bdi` in RTL. Initial wide selection may default to the first visible record; an explicit ID never falls back to another account. If filters/refresh hide it, show truthful current-results unavailability with no substitute account/actions; retain the ID so reappearance restores it, or staff deliberately choose another row. Empty/no-match/clear/retry remain explicit.
- Wide desktop uses 38/62 master-detail; phone and tablet rows open a dedicated party detail route. Rows keep the full name with a role badge below; the Active/Inactive filter supplies status context, while accessible row names still announce it. Only the wide desktop reader uses `aria-pressed`.
- Customer account shows AR/deposits; supplier account shows AP/advances. Never combine them into one balance.
- Preserve historical activity on its original side even if that party role is currently disabled.
- Statements are books-only. Cashiers see plain-language permission state and issue no statement request. Each account has independent every-token document-number/type/entry-kind search, filtered/total counts and keyboard clear. Same-party successful or failed refetch/Retry retains the query; another party resets it. Preserve server order, exact money, document links and recorded dates; isolate each complete formatted date and count phrase in RTL. Amounts and technical IDs are not search facts.
- Add/edit begin with explicit Person / Company, then the required buyer name and role choice before optional details, contact, note, pricing and terms. New retail records default to Person; existing unknown classifications remain unselected until staff choose. Company name identifies the buyer; optional contact person is secondary. Quantity never changes identity. Empty Person forms stay compact, and switching a draft type preserves entered facts. Keep initial focus on the buyer-name input and native radio keyboard behavior. Clearing both disables save and offers recovery. Preserve draft retention and dirty dismissal. Only owners can archive or restore status; the three-step archive confirmation retains every historical record.
- Detailed directory add/edit share optional legal name, multiline address, contact person, contact email and contact job title fields. Name/title limits are 200 Unicode scalars and address is 2,000; contact email follows the primary email validator with a 254 UTF-8 byte bound. Contact email remains separate from primary Email and delivery defaults; job title grants no application access. Preserve existing notes verbatim and never extract or backfill contact facts automatically. Omitted edits preserve saved values; explicit blank clears to null. Compact in-flow creation omits unused rich fields and never requires email. Current profile facts are labelled separately from immutable details recorded at issue; old documents do not infer missing identity from today’s profile.
- Show creation context and paginated transaction history alongside identity. Paid sales belong in transaction history even when no subledger balance exists. Keep books-only customer and supplier statements separate.
- New sale, sales planning, purchase, purchase order and trade-in offer compact in-flow party creation. Check name/contact matches before creating; keep the transaction draft and select the saved or reused profile.
- Use existing desktop Sheet/mobile Drawer, logical arrows, dark/RTL and compact 390px rows.
- Current pricing, terms and credit controls remain governed by server permissions and [policies](docs/policies.md).

### Money

Current direction: approved option 1, a compact searchable workspace with stacked Money in / Money out / Till & clearing groups. Preserve global design above, books permissions and accounting semantics.

- Search across permitted action labels, descriptions and terms; filter permissions before search/selection.
- Use the shared WorkspaceHeader and phone sidebar trigger. Keep the title start-aligned on both phone and desktop. At every screen size, omit direction tabs and show all permitted groups in one scroll page, in Money in / Money out / Till & clearing order.
- Use the installed official shadcn Item composition for full-width action buttons, with icon, title, description and directional arrow. Receive money, Send money and Till & clearing groups have no outer borders or row dividers. Use one muted shaded AspectRatio surface around all actions beneath each direction heading; individual rows stay transparent until hover/focus. Preserve existing sizing and spacing. Keep preset control styling and unclipped business descriptions.
- Use ordinary sections without tabs or tab-panel semantics. Search continues across permitted directions. No fabricated balance, revenue or KPI.
- Quick actions open the shared FormSheet: a right-side sheet on desktop (left in RTL) and a near-full-height bottom drawer on phones, keeping the directory behind it. Due-payment review, cash-shift reconciliation and expense-category management retain full-width workspaces. Exactly one workflow and stage mount at a time. Back within a flow retains draft values.
- Sheet titles name the selected action; party payment forms use Choose customer/supplier, Payment and allocation, then Review payment. Keep next/post actions in the persistent StepFlow footer. Dismissal confirms edited drafts and is blocked during posting; completion can close without a discard prompt.
- Customer receipts/deposits/refunds, supplier payments/advances/refunds, tills, cash movements, expenses and card settlement remain separate tasks.
- Back to actions restores originating-row focus and stays disabled throughout POST and result handling, including nested forms.
- Failure preserves draft/idempotency key. Success rotates key, replaces form with terminal result and requires explicit Start another. Receipt/payment forms retain the complete attempted command and original review facts after a dispatched unknown outcome. Freeze edits, Back, local Close/discard and action replacement; offer only an explicit identical retry with the same prepared date, amounts, allocation and key. Transport, malformed/empty/unrecognized errors and `idempotency_mismatch` cannot authorize a fresh command; a later rejection cannot erase an earlier unknown outcome. Recognized application rejection before any uncertainty can return to editing, including 409 `conflict`, `period_closed` and `version_conflict` after transactional idempotency replay. Retry-after-unknown behavior remains unchanged pending its owner decision. Date preparation failure before dispatch is not an unknown posting. No automatic retry, new-key escape or persistent recovery.
- Switching an open Money task between desktop Sheet and phone Drawer changes presentation, not ownership: retain its fields, transaction date, allocation, step, key, pending lock and authoritative result together. Receipt/payment task ownership sits above FormSheet; guided expense/card steps remain workspace-owned through controlled StepFlow. Keep that owner inside the session-generation boundary so business/session changes discard the old task and retire its callbacks, including unknown outcomes. Back/Keep editing retain editable drafts; explicit discard starts fresh only outside pending/unknown recovery. No persistent or cross-business drafts.
- Receipt/payment prerequisite selectors distinguish pending, failed and successfully empty party/outstanding-document queries. Offer targeted GET Retry on failure without replacing the task, period/date, party, tender or allocation. Cached failure is not deletion; clear unavailable identities only after successful authoritative removal. Outstanding allocation stays optional. Display frozen attempted facts, not reselect/Back guidance or misleading live-directory facts, while exact-retry recovery locks editing.
- Preserve allocation limits, party eligibility, open periods, cash-session rules, expense-account restrictions and terminal-reference-only policy. Allocation inputs use decimal keyboards and field-associated error reasons for invalid/nonpositive amounts, missing documents and exact open/tender caps. Unknown tender or document metadata must not be described as zero; posting gates and canonical payloads remain unchanged.
- Shared tender fields explain that unused methods stay blank; nonblank zero/negative/invalid precision and a missing positive-card reference receive associated errors after blur. Till attribution remains optional. Default only when exactly one open till exists; preserve explicit choices and current tender edits. Loading/error/cached/unknown-selection hints must not assert verified attribution. An option-unmount empty callback is not user intent when no clear affordance exists.
- Till reconciliation, movement and close retain the same selected session ID. Multiple open tills require an explicit choice. An unlocked selection absent from a verified open-till refresh is cleared without substituting another till; failed refresh or uncertain posting retains its target, and a verified empty list restores Open. Close requires a named open accounting period and a nonnegative counted amount, including zero. Pending or uncertain movement/close freezes its original command, key and target; visible recovery retries that exact command. Close errors and retry remain inside its confirmation dialog.
- No hidden navigation/orphan tabpanels. Keep loading, retry, no-result, pending/failure/success, logical icons, dark/RTL and 390px reflow.

- Current whole-group trial: use one AspectRatio wrapper per direction group with aspect-auto. The user rejected forced ratio heights; retain content-driven Item sizing and do not stretch rows or groups to fill the page.

- End the action directory after its groups; omit the redundant Choose an action to begin footer.

- Approved step header option 2: title first, compact numbered segmented capsule at the inline end, no visible step description or full-width progress underline. Back is an icon in the header. Guided Money sheets use one Close + Continue/Post footer row, retaining dirty/pending guards. Validation hints remain near the fields. The shared StepFlow header carries this pattern to other guided pages.

- Full-page Money tasks use a 48px icon-only Back control beside the action title below the Money navbar. Focus the title when opening a page. No subtitle, duplicate page heading, or generic terminal-policy strip. Cash history follows the current task; omit empty cash history. Due status/date stay available on phones; category editing explains that posted expenses stay unchanged.

### Accounting

Current direction: approved option 1, searchable action menu matching Money, leading to focused statement and accounting workspaces. Preserve global design above, books-role permissions, posted facts and [business policies](docs/policies.md).

- Select one report, apply only its relevant date/range/account scope, read the full-width statement and drill into General ledger.
- Editing filters does not refetch; Apply commits a validated scope. CSV uses that same applied scope and only supported exports.
- Use ruled account hierarchy, linked account names and right-aligned tabular money. No decorative KPIs/charts or fabricated totals.
- A malformed response is unavailable with Retry, never zero. Current result remains unclosed result, not a KPI.
- Period close retains confirmation. Journal/opening use one active StepFlow stage, pending locks, retained Back values and same-key retry. Success is terminal and rotates the key.
- Account prerequisites distinguish loading, failed and successfully empty choices, with targeted GET Retry. Failed refresh or option removal retains the selected ID without presenting it as an available account. Journal review names the period and account codes/names, with canonical IDs as secondary text or unavailable-label fallback. Manual journals synchronously guard submit and workspace Back; an uncertain response freezes the original period, accounts, exact amounts and key for explicit identical retry. Initial recognized rejection remains editable, while a later rejection cannot erase prior uncertainty. Error and recovery stay visible above the active stage; session retirement discards the old task.
- Calendar popovers restore focus, use date-only parsing and remain contained at 390px; preserve dark/RTL and logical alignment.
- Quantity costing policy is approved per-location moving average. Existing provisional/readiness UI copy is not a new policy; see current status for that wording gap.

- Landing page has one Financial reports action (its workspace contains the seven-report selector), Manual journal and Opening balances under Entries, and Accounting periods and Chart of accounts under Setup. Use official Item/InputGroup primitives, muted whole-group surfaces, no row dividers or tabs. Phone navbar title is centered.
- Selecting Financial reports opens Trial balance; keep its applied-scope controls, ledger drill-down and supported exports. Full pages use a 48px icon-only Back control alongside a heading; Back restores menu search and row focus. Preserve the Home new-period shortcut and block Back while journal/opening/account posting is pending.
- Search also matches report names to the single Financial reports action. Entry panels omit repeated page headings and technical retry identifiers. New-period/account forms appear before their record lists, with full-width form headings. Journal/opening post actions live in the StepFlow footer. Reports use approved concept A: an unboxed compact toolbar, report-specific date/account filters, explicit Apply and desktop CSV export. Mobile uses a full-width report selector, date with Apply alongside for as-of reports, paired range dates, and a labelled export icon beside the statement heading. Statement tables place account codes below linked names to keep three readable columns. Applied scope, export scope, malformed-response handling, and ledger drill-down are unchanged.

### Reports

Mode: Operate. Match the shared shadcn preset and Accounting report workspace.

- Shared Reports header, centered on mobile with the sidebar trigger.
- Unboxed labeled filter grid; From and To share a row on phones. Keep report and location selectors full width on phones and retain the installed dropdown styling.
- Apply filters and Export CSV share one action row. Draft filters do not change the applied report or export scope until Apply. Export's associated scope note explains applied filters and the full filtered result rather than the visible page; server export bounds still fail rather than truncate. CSV download packaging declares UTF-8 and adds one BOM only when absent, preserving all remaining bytes and server-neutralized formula text. Do not claim specific spreadsheet-consumer acceptance without testing it.
- Show report title and applied dates/location above results. Keep the server's definition and unavailable-field explanation accessible in About this report.
- Dues results also name the applied customer receivable or supplier payable side. Editing the draft side never relabels the displayed results or CSV scope before Apply.
- One concise empty state, without empty table headings or disabled pagination. Show paging controls when either direction is available.
- Preserve role-based report access and financial column redaction, exact money precision, opaque cursor paging, document/device links, and full filtered CSV exports.
- Wide populated tables scroll within their container; never allow page-wide overflow.

### Settings

Current direction: centered Settings dialog with a bounded section workspace, not a dashboard. Preserve global design above, owner-only server policy/staff writes and existing session-revocation contracts.

- The account and help menus open the dialog over the current page. Direct `/settings` links open the same dialog over Home and closing returns Home. Keep the title and close control visible while the section content scrolls; Escape and the close control dismiss it.
- Keep the sidebar account menu focused on identity, Settings, Help and sign-out. A single Appearance row discloses the quick theme and right-to-left controls on demand; closing the menu collapses that row.
- The dialog uses a viewport-bounded, stable width and height across sections on desktop, tablet, and mobile. Desktop and tablet keep the section rail and content scrolling independently; mobile keeps its compact selector and scrolls the dialog body. Render only the active workspace. Current profile, readiness and scanner sections remain supported; do not constrain navigation to an old section count.
- Use one compact section heading and spacing rhythm throughout the dialog. Keep the full section names and information, give rail labels room to stay on one line, and render its Hugeicons at one size and stroke weight. Reset content scroll when changing sections; keep the mobile selector available while content scrolls. Team filters share rows when width permits, and Readiness steps use a compact list rather than separate cards.
- Shop/Warranty/staff forms use existing Sheet/Drawer and edit/review stages. Back retains values; pending locks navigation; dirty dismissal confirms; success replaces form.
- A new Add user task starts with blank credentials and the default Cashier role after a completed task; reopening must not show the previous success receipt. Keep credentials out of retained workspace state.
- Shop name: trimmed 1–120 characters. Warranty duration: blank or whole 0–2,147,483,647; terms up to 4,000 characters. Existing warranty snapshots do not change.
- Legacy Team preserves its protected owner row and cashier/accountant rules. Managed Team follows server capabilities for admin/accountant/cashier memberships, versioned invitations and password step-up; explain equal-admin powers, session revocation and final-admin constraints before mutation. Never invoke legacy staff APIs for managed accounts.
- Managed Team keeps editable proposals through explicit Reload and review after a definite version conflict. Reload errors and missing targets stay visible with targeted retry; refreshing never submits a change. An uncertain or malformed result retains the immutable change and key, with fresh password entry for identical retry. Pending/uncertain changes block local Close and Settings dismissal/section changes synchronously; the Settings close control is disabled and the live region explains the retained task; edited proposals require Keep editing or explicit discard. These guards never delay real session/business retirement, which discards the old task and fences its callbacks.
- Usernames: 3–32 ASCII letters/numbers/underscores. Passwords: 12–200 characters, no controls, never echoed in review/success. Reset/disable explain session revocation.
- System is informational, not tax activation or production certification. Costing policy comes from [policies](docs/policies.md); legacy provisional copy is a documented wording gap.
- Appearance is device-local: theme, direction, density, text size, motion and starting sidebar state. Immediate feedback, complete Undo/Reset and safe corrupt-storage fallback; no mount write.
- Header controls share appearance state. System theme/motion follow preferences; manual sidebar state remains independent after initialization.
- Keep useful live preview, malformed-response recovery, loading/retry, logical focus, dark/RTL and 390px containment. Scanner preference is local; readiness never creates business facts.

### Historical posting dates

Supported direct historical posting uses shared TransactionDateFields with the installed Input/Field/Textarea and existing density. Native date Input is intentional because posting needs bounds and pending/read-only states absent from the existing optional filter picker. Use server Qatar readiness, historical permission/enablement and period bounds. Preserve edited dates/reasons, omitted default payloads and same-key replay; never infer business dates from a browser clock or substitute today after rejection.

Review labels effective Transaction date separately from actual Recorded time and explains that posting today closes the earlier-date window. Unsupported historical configuration/tenders show explicit errors. Historical controls belong only to direct opening/supplier purchase/sale and the four approved bank money operations; corrections, cash/card and quote/order fulfillment remain today-only. Current AR/stock balances stay labelled current. Browser and print acceptance require the exact combined backend/snapshot contract.

### Invoice detail

Current direction: payment story for sales invoices at `/documents/$documentId`. Other document types keep their appropriate renderer. Preserve global design above.

- Separate payment understanding from item review. Header/print action, total/settlement strip, posting timeline and customer/items form readable sections; staff accounting starts collapsed.
- Use real posted identity/pricing snapshots and discount-aware totals. Original on-account is recorded credit, never today's outstanding balance.
- Show current original/allocated/remaining balances from the live server endpoint separately; customer AR and supplier AP actions remain distinct. Allowance credits keep stock with the customer and record no cash refund; issue/cancel require reviewed server versions.
- Detailed quotes freeze contacts, agreed terms and customer PO reference; acceptance does not reserve stock or post accounting. Issued output preserves the accepted revision and historical identity.
- Artifact/download/send bind the immutable snapshot and selected output. Review optional recipients before queuing. Distinguish local capture, provider acceptance and receipt; uncertain outcomes require reconciliation, with no blind retry.
- Authenticated queries, editors and private downloads belong to a server-observed business/session generation. Switching or rechecking access removes the private workspace immediately; stale responses and retired callbacks cannot populate the next business cache.
- Do not fabricate events after posting; unknown customer/shop data has explicit fallbacks.
- Document and customer print show frozen Transaction date separately from actual Recorded at (Qatar). Missing/null/invalid/version-0 effective dates remain explicitly unavailable; sealed null issue times never borrow live dates. Staff-entered and server-admitted date provenance have distinct labels. No internal backdate reason/sequence enters customer output.
- Cost and journal sections use server-provided authorized fields and never enter customer print templates.
- Customer print supports A4, A5 and 80 mm. A4/A5 put payment beside items; thermal stacks content with natural rendered height.
- Print is monochrome selectable native text, not a raster UI. Preview paper changes and browser print use the same content.
- Preserve return/reversal guards, RTL ordering, keyboard access and responsive layout. Physical printer behavior depends on driver/media and requires calibration.

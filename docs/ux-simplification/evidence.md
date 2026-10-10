# UX simplification browser evidence

Isolated manual runtime per [development](../development.md#isolated-manual-runtime): disposable PostgreSQL on **55210** (55200 was already occupied by something else and left alone), API on 18100, web on 15200, legacy sandbox owner from `khanect-bootstrap`, fictional data from `scripts/load_sample_data.py --transactions`. Protected 5433/5173/8080 were not used. Screenshots are in the git-ignored `output/ux-evidence/`.

Built-in browser pane, desktop viewport, dark theme, LTR unless stated.

| Date | Commit | Journey / check | Viewport | Result | Evidence |
| --- | --- | --- | --- | --- | --- |
| 10 Oct 2026 | `a3d2f1c` (Gate 2) | Money customer payment and Purchases receive preselect the only open period; existing "1 / n" StepFlow counters unchanged; closing an untouched Money task asks nothing; Accounting manual journal stays manual | desktop dark | Pass | progress.md Gate 2 row |
| 10 Oct 2026 | `9b08270` | Home "Get ready to sell" card shows real readiness (catalog To do, period Done, stock To do); sidebar Settings and "Search or command ⌘K" | desktop dark | Pass | `01-home-checklist-desktop-dark.jpg` |
| 10 Oct 2026 | `9b08270` | ⌘K palette: shortcuts first, search "warranty" → Settings · Warranty, per-group empty states; Enter closes the palette, then opens Settings on Warranty | desktop dark | Pass after a page reload (the first attempt hit stale dev-server hot-reload state from merges; console showed HMR-timestamped `useAuth` errors) | `02-palette-desktop-dark.jpg`, `04-settings-warranty-inline-desktop-dark.jpg` |
| 10 Oct 2026 | `9b08270` | Settings You/Shop rail, Readiness first while setup is incomplete, inline Warranty card, unsaved edit then section switch → "Discard unsaved changes?" → Discard → Shop inline name card | desktop dark | Pass; found "Trimmed, 1 to 120 UTF-8 bytes" help text → fixed in `9b08270` | `03-settings-dirty-guard-desktop-dark.jpg` |
| 10 Oct 2026 | `9b08270` | Till open: one field (opening float), success offers Start a sale | desktop dark | Pass | — |
| 10 Oct 2026 | `9b08270` | Sell: add accessory, Payment step shows the preselected period and customer combobox, Hold → cart cleared after acknowledgement, Held (1); full browser reload; Alt+N; Held list ("Everyone's held sales", held by, time) → Resume → payment → review → Post sale → KW-SI-00000006. Database: the held cart is `consumed`, version 3, linked to exactly one document | desktop dark | Pass with issues V1–V5 below | `05-held-sales-after-reload-desktop-dark.jpg`, `06-sell-payment-period-preselected.jpg`, `07-resumed-sale-posted.jpg`, `08-resume-till-warning.jpg` |
| 10 Oct 2026 | `9b08270` | **New managed owner** on a second isolated stack (DB 55211, API 18101 with `KHANECT_REGISTRATION_ENABLED=true`, `KHANECT_EMAIL_MODE=local` spool, web 15201): signup → setup email captured in the local spool → setup link (token removed from the address bar) → password → "Business account ready" → login with "Email or username" → wizard step 1 shop name prefilled "Doha Phones Sandbox" (DB: `shop_settings.shop_name` seeded, `updated_by_user_id` null) → What you sell → Contact details Skip for now → Documents look (reload on `?step=4` keeps the step) → Done → Go to Home → "Get ready to sell" with three To do rows; revisiting `/onboarding?step=5` redirects Home | desktop dark | Pass | `11-wizard-step1-prefilled.jpg`, `12-wizard-step3-skip.jpg`, `13-wizard-done.jpg`, `14-new-owner-home-checklist.jpg` |
| 10 Oct 2026 | `507e787` | Accountant: new invoice shows customer, items and totals with More details collapsed; Preview tab shows "No preview yet — Add a customer and an item to see the invoice." | desktop dark | Pass | `15-invoice-editor-more-details-collapsed.jpg`, `16-invoice-preview-placeholder.jpg` |
| 10 Oct 2026 | `507e787` | RTL + light theme (Settings › Appearance): palette mirrored, rows and groups right-aligned, sidebar on the right | desktop light RTL | Pass with V8 | `17-palette-rtl-light.jpg` |
| 10 Oct 2026 | `d3f6c0f` | Till close: Count cash (210) → Review differences (server expected 215.00, counted 210.00, Short QAR 5.00, card totals labelled shop-wide) → period chosen manually (OD1) → Close and print → summary with Print and Back to Money; focus on the "Till closed" heading. DB: session closed, variance −5.00 with its variance document | desktop dark | Pass | `18-till-close-review-differences.jpg`, `19-till-closed-summary.jpg` |
| 10 Oct 2026 | `9b08270` | Phone 390 px: Home (checklist hidden once catalog, period and stock are all done), sidebar drawer → Search or command → palette opens and the list scrolls inside the dialog | phone dark | Pass with V6–V7 | `09-home-phone-checklist-complete.jpg`, `10-palette-phone.jpg` |

## Issues found in the browser

| ID | Issue | Severity | Status |
| --- | --- | --- | --- |
| V1 | Resuming a held cart whose tender intent saved no till shows "The saved till is closed or unavailable" although a till is open, and does not default the single open till (DESIGN.md Money/Sell: default only when exactly one open till exists) | medium | fixed in lane X5 (`p6-x5-codex`; V8 by the orchestrator), merged after `5662b06`; automated tests added |
| V2 | Held list time renders in browser locale with seconds ("10/10/2026, 1:51:43 AM") instead of the app's Qatar date/time format | low | fixed in lane X5 (`p6-x5-codex`; V8 by the orchestrator), merged after `5662b06`; automated tests added |
| V3 | A resumed line reads "1 metre" while the same line added by search read "DEMO-007 1 metre" (re-read title omits the product/SKU part) | low | fixed in lane X5 (`p6-x5-codex`; V8 by the orchestrator), merged after `5662b06`; automated tests added |
| V4 | Till options in Sell payment show the UTC date of opening ("2026-10-09" for a till opened 10 Oct 01:50 Qatar) | low | fixed in lane X5 (`p6-x5-codex`; V8 by the orchestrator), merged after `5662b06`; automated tests added |
| V6 | Phone: the palette opens about 2 s after tapping the drawer trigger (waits for the drawer to close) | low | fixed in lane X5 (`p6-x5-codex`; V8 by the orchestrator), merged after `5662b06`; automated tests added |
| V7 | Phone: palette shows keyboard hints (Alt N, ↑↓ / ↵ / esc footer) although DESIGN.md gives phones no shortcut UI; search placeholder is clipped | low | fixed in lane X5 (`p6-x5-codex`; V8 by the orchestrator), merged after `5662b06`; automated tests added |
| V8 | RTL: the palette search input lacks automatic text direction, so the English placeholder shows as "…Search commands" (DESIGN.md: grouped inputs use automatic text direction) | low | fixed in lane X5 (`p6-x5-codex`; V8 by the orchestrator), merged after `5662b06`; automated tests added |
| V5 | Sell review shows "Today in Qatar at posting (server default)" — technical wording; and no Period row (also C3 second-pass finding, lane X4) | low | fixed in lane X5 (`p6-x5-codex`; V8 by the orchestrator), merged after `5662b06`; automated tests added |

## Not yet checked in the browser

Phone 390 px beyond Home and palette, keyboard-only sale, quote → convert, purchase steps and stock adjustment in the browser (covered by automated tests and cross-reviews), cashier-role login (role scoping covered by tests).

## Phase 7 fix re-walk (10 October 2026, `4caabf0`)

Same isolated stacks; both sandbox APIs were rebuilt from `4caabf0` and restarted by recorded PID (protected 5433/5173/8080 were empty before and after). Test staff on stack 1: `walk_accountant`, `walk_cashier` (created through Settings › Team; passwords only in the session scratchpad). New managed owner on stack 2: `walk-owner@example.test` ("Walk Phones Doha"). Built-in browser, desktop dark unless stated.

| Fix | Check | Result |
| --- | --- | --- |
| D1 | Owner: Money › Open till QAR 200 → Start a sale (Sell's till list had loaded while the till was closed) → Payment preselects "Till opened 10 Oct 2026, 09:35 · QAR 200.00" → post KW-SI-00000007. DB: its cash settlement has the open till | Pass |
| D2 | Sell: two IMEIs scanned with Enter, no clicks; focus stays on `#imei-lookup`, cart 2. Invoice editor: first add (moves to `/invoices/drafts/…`) and second add keep focus on item search. Quote editor: first add (moves to `/quotes/<id>`) keeps focus | Pass |
| D3 | Cashier rail: Appearance, Printer and scanner, System; `?section=team` falls back to Appearance; ⌘K "settings" lists only those three. Accountant rail: Locations, Invoices & quotes, Warranty, System; `?section=shop` falls back | Pass |
| D4 | "10,5abc" in Manual discount: field invalid with "Enter a discount amount with up to 2 decimals.", decimal keyboard, Balance due "Fix the manual discount.", disabled Continue says "Fix the manual discount to continue to review." | Pass |
| D5 | New quote Type offers Quotation and Sales order only; Quotes › Earlier held sales filter says new held sales live in Sell › Held | Pass |
| D7, D19 | Rebuilt API, signed-in requests: card number in discount reason → 400 `validation_failed`; held service quantity 2 → 400 `pos_held_cart_service_quantity_invalid`; valid hold 201, discard 204 | Pass |
| D8 | Cashier receipt KW-SI-00000007: "Qatar business date chosen when posted.", no "server" text, no ledger lines; Sell and invoice review: "Check before posting", "Today in Qatar when posted"; login: "New owners finish a short setup after signing in." | Pass |
| D9 | Sell review: "Payment 1 · Cash QAR 300.00 · Till opened …", "Change QAR 200.00", no filler rows; posted: "Change due QAR 200.00", focus on "Sale posted" | Pass (see W2) |
| D10 | Invoice review and conversion: Till "Open · QAR 200.00 · 10 Oct 2026, 09:35"; quote record "Updated 10 Oct 2026, 09:42", "Valid until (Qatar) 17 Oct 2026, 09:42", no "Version" | Pass |
| D11 | New managed owner: login → `/onboarding?step=1`; Continue ×2 → step 3; browser Back → 2 → 1, Forward → 2 (progress "Step 2 of 5"); Back from step 1 → `/setup`, not `/login` | Pass |
| D12 | Settings › Business rename "Walk Phones Doha" → "Walk Phones Lusail": sidebar updates at once, page marker kept (no reload), Settings stays open | Pass |
| D13 | Walk-in invoice with two lines previews ("Walk-in customer"); empty placeholder "Add an item to see the invoice." | Pass |
| D14 | Posted invoice KW-SI-00000008 and conversion KW-SI-00000009 focus their success heading; conversion description changes to "The invoice is saved…"; `?done=issued` clears on Record acceptance (the remaining "Quote issued" text is the activity timeline) | Pass |
| D17 | Home "Get ready to sell" is an `h2`; customer combobox trigger "Show customers" | Pass |
| D18 | Team review: accountant and cashier ability lists differ and match the server; quote issue says "Issue quote" with a single "Total to issue" when prices are equal; conversion shows device quantity "1" | Pass |
| D20 | Signup with a 66-character / 124-byte Arabic name: client error "Use a shorter name: up to 120 English letters or about 60 Arabic letters." on Business name; the same request straight to the API → 400 with the same message | Pass |

Not re-walked: D6 (needs a dropped network response; unit and cross-review only), D16 (test only), phone/RTL beyond a 375 px Home check (no in-stock devices left for a phone sale).

### Issues found in the re-walk

| ID | Issue | Severity | Status |
| --- | --- | --- | --- |
| W1 | Sell Payment shows the till hint "Cash belongs to the selected till. Only a single open till is selected automatically." twice | low | fixed in lane Z2 |
| W2 | "Change due" after posting is a normal-size alert line, not a prominent figure | low | fixed in lane Z2 |
| W3 | Invoice review still has the filler rows removed from Sell ("Recorded time: Time when the sale is saved", "Saved sale: …") | low | fixed in lane Z2 |
| W4 | A cashier's till list contains only tills they opened (`backend/src/http/pos.rs:39`, `domain/cash.rs:66`), but the server allows one open till per business. While the owner's till is open, a cashier sees no till and cash they take posts without one, so till close under-counts. Pre-existing on `main`; not changed by this program | medium | owner chose option 1; fixed in lane Z1 |

## Till attribution and polish re-check (10 October 2026, `73412f8`)

Sandbox APIs rebuilt from `73412f8` and restarted by recorded PID. Owner's till (opened 09:35) still open on stack 1; signed in as `walk_cashier`, desktop dark.

| Item | Check | Result |
| --- | --- | --- |
| FU-11 (Z1) | Home shows no "Till is closed" alert (0 actionable alerts). Money › Cash shift: "Till open since 10 Oct 2026, 09:35 (Qatar). Your cash sales go to this till. The owner or an accountant closes it." with Start a sale and no Open till form. Sell Payment preselects the owner's till; post KW-SI-00000010 (QAR 15 cash, QAR 50 received). DB: settlement by `walk_cashier` on the till opened by `sandbox_owner`, status open. The cashier's `GET /api/cash-sessions` lists that till; `GET /api/cash-sessions/{id}` returns 404 | Pass |
| W1 (Z2) | Sell Payment shows "Cash belongs to the selected till…" once | Pass |
| W2 (Z2) | Posted screen leads with "Change due" and "QAR 35.00" at 30 px (body text 14 px), one status announcement | Pass |
| W3 (Z2) | Invoice review has no "Recorded time" or "Saved sale" rows; payment reads "Cash QAR 15.00 · Till opened 10 Oct 2026, 09:35 · QAR 200.00" (cashier, not posted) | Pass |

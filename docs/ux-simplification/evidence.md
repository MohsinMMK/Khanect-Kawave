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
| V1 | Resuming a held cart whose tender intent saved no till shows "The saved till is closed or unavailable" although a till is open, and does not default the single open till (DESIGN.md Money/Sell: default only when exactly one open till exists) | medium | open → fix lane |
| V2 | Held list time renders in browser locale with seconds ("10/10/2026, 1:51:43 AM") instead of the app's Qatar date/time format | low | open → fix lane |
| V3 | A resumed line reads "1 metre" while the same line added by search read "DEMO-007 1 metre" (re-read title omits the product/SKU part) | low | open → fix lane |
| V4 | Till options in Sell payment show the UTC date of opening ("2026-10-09" for a till opened 10 Oct 01:50 Qatar) | low | open → fix lane |
| V6 | Phone: the palette opens about 2 s after tapping the drawer trigger (waits for the drawer to close) | low | open → fix lane |
| V7 | Phone: palette shows keyboard hints (Alt N, ↑↓ / ↵ / esc footer) although DESIGN.md gives phones no shortcut UI; search placeholder is clipped | low | open → fix lane |
| V8 | RTL: the palette search input lacks automatic text direction, so the English placeholder shows as "…Search commands" (DESIGN.md: grouped inputs use automatic text direction) | low | open → fix lane |
| V5 | Sell review shows "Today in Qatar at posting (server default)" — technical wording; and no Period row (also C3 second-pass finding, lane X4) | low | open → X4 / fix lane |

## Not yet checked in the browser

Phone 390 px beyond Home and palette, keyboard-only sale, quote → convert, purchase steps and stock adjustment in the browser (covered by automated tests and cross-reviews), cashier-role login (role scoping covered by tests).

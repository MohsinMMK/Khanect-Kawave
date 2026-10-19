# Status, backlog and release history

Current state of the product, the one open backlog, and where each production release came from. Keep this page short: record current facts, not session logs. Detailed evidence for past work lives in git history (see [Release history](#release-history)).

## Current production release

| Item | Value |
| --- | --- |
| Source | `main` at `cd947b5` (18 October 2026; the commit on top only updates this page), built by GitHub Actions "Verify and package main" on the self-hosted runners and installed by the [automatic deployer](operations.md#automatic-deploys) |
| Deploys | [Automatic deploys](operations.md#automatic-deploys) are on: migration-free releases from `main` install themselves within about 5 minutes |
| URL | <https://kawave.khanect.com> |
| Latest business migration | `0083_staff_permissions` (control plane at `0011_shop_access`) |
| Registration, email, outbound document delivery | Email sign-up, email and outbound document delivery are closed in production; sign-up with Google is open (`KHANECT_REGISTRATION_ENABLED=true`) and new shops wait for approval |
| Google sign-in, shop access approver | Google sign-in is on and the Google app is published (In production, basic sign-in scopes only). `KHANECT_ACCESS_APPROVER_EMAIL` is not set and email is off. The Console is deployed but stays off until `KHANECT_CONSOLE_OWNER_EMAIL` is set in `/etc/khanect/kawave.env`; until then waiting shops are approved with `khanect-shop-access approve BUSINESS_ID` on the VPS ([operations](operations.md)) |
| Production data | No real shop data yet; authenticated production workflows not exercised |

Deployment layout, release procedure and rollback: [operations](operations.md).

## What exists

Implemented and covered by automated tests (backend unit + disposable-PostgreSQL integration suites, frontend unit/component suites). This is not a claim that every combination has browser or production acceptance.

| Area | Behavior |
| --- | --- |
| Public entry | Landing page at `/` for signed-out visitors (features, FAQ, example invoices screen); privacy policy at `/privacy` and terms at `/terms`; account pages share its header and the Kawave mark |
| Accounts and access | Managed identities, business memberships, emailed setup/invite/reset links, Sign in with Google (sign in, shop signup, invitation acceptance, Profile connect/disconnect, Google-confirmed step-up), new shops wait for the product owner's approval after setup (the owner's Console, emailed approve link or access code, operator command), the product owner's Console (every shop, its setup details and users), sessions list/revoke, business switching, owner/accountant/cashier roles, capabilities, CSRF. Legacy username login still works. [Platform spec](specs/platform.md) |
| First run | Owner setup wizard (shop name → what you sell → contact → documents look → done) and a server-driven "Get ready to sell" card on Home |
| Catalog | Brand → model/accessory → optional edition → item (unique product code, optional barcode); services; managed brand logos; preview-first CSV/XLSX import; base units and packs |
| Pricing | Price groups, customer terms and credit limits, deterministic promotions, discount entitlements, per-line discounts on invoices |
| Purchasing | Supplier and individual purchases, purchase orders with partial receiving, supplier returns, reorder planning, trade-ins, dual-IMEI intake |
| Selling | Global New sale (Alt+N) over any page, held sales (server-saved), split payments with quick cash, invoice-linked returns |
| Invoices and quotes | Server-saved invoice drafts, quote revisions with public approve/decline links, PDF artifacts, public invoice link, reminders, credit notes. [Documents](specs/documents.md), [quotes](specs/quotes.md), [payments and credits](specs/payments-credits.md) |
| Reservations | Accepted-order holds, available-to-promise, reasoned release/extension, expiry cleanup |
| Inventory | Per-location stock and history, stock counts, owner stock corrections, transfers, batches and expiry (FEFO, quarantine) |
| Money | Cash & payments: customer/supplier payments applied to invoices, deposits and advances, refunds, tills with guided close, cash in/out, card payouts |
| Accounting | Balanced posting, chart, periods, opening balances, journals, guarded reversals, AR/AP, financial reports, backdated posting with reasons. [Transaction dates](specs/transaction-dates.md) |
| After-sales | Device warranty snapshots and claims (no repair workshop) |
| Reports and output | Operational reports, audit, bounded CSV exports, receipts/invoices, labels, keyboard-wedge scanners, Search & actions (Ctrl/Cmd+K) |
| Recovery tooling | Loopback-only backup/restore rehearsal with overwrite and destination guards. [Operations](operations.md) |

Routes and pages: [architecture](architecture.md#frontend-routes). HTTP contract: [api](api.md). Rules: [policies](policies.md).

## Not yet accepted

- **Production use:** first real owner, provider email delivery, production PDF rendering, real opening data.
- **Hardware:** physical barcode scanner, camera scanning, receipt/label printers, cash drawer.
- **People:** owner and accountant acceptance; statutory, tax and legal review.
- **Browser coverage gaps:** full matrices for opening balances, transfers, stocktakes, adjustments, FEFO/expired-sale denial and remaining reservation cases; managed expired-capability, two-business isolation and managed Team flows (no managed mail fixture); phone and RTL beyond Home, Settings, palette and the Sell drawer; quote → convert and stock adjustment end to end.
- **Accessibility:** WCAG 2.2 AA is a target, not a certification; Arabic covers the shell, Settings and Home only; it has not had a native-speaker review.
- **Not delivered by design:** tax computation, payment-provider charging, offline mode, deferred promotion types. See [policy exclusions](policies.md#product-and-release-exclusions).

## Open backlog

One list for all open work. Remove a row when it ships; add new rows here instead of creating plan files.

### Needs an owner decision

| ID | Item |
| --- | --- |
| O1 | One scan-or-search field in Sell instead of Device/Accessory/Service tabs |
| O3 | One payment model (Sell's running list) for invoice review, quote conversion and Money |
| O4 | Print receipt as the primary action after a sale |
| O5 | Blind till count at close |
| O6 | Auto-select period for the transfer loss write-off (conversion, adjustments and till close already auto-select; also FU-01) |
| O7 | Shorter cashier receipt page |
| O8 | Identifiable held sales and a recent-sales list |
| O9 | Onboarding richer choices, checklist rows that open create tasks |
| O10 | Palette "Go to" group, recents, partial IMEI search (also FU-03) |
| O11 | Quote flow shortcuts |
| O12 | Supplier combobox with inline create |
| O13 | Role-shaped Settings default for staff (partly done) |
| O14 | Remove duplicate Home tiles |
| O15 | Alt shortcuts from the Sell scan field |
| O16 | Landing page pricing and customer quotes: add them once the owner has real prices and real, consented quotes (left out of the 16 Oct page) |
| O17 | Store the shop's location (business migration) and allow books in other currencies (India → INR and so on). Today setup shows Qatar and QAR as fixed text and saves neither, because the ledger is QAR only. Migration 0084's comment “O17 option 1” refers to the 18 Oct invoice-date decision, not this row |
| O18 | Per-invoice customer details (Meteroid-style): edit the printed address, phone or email for one invoice without changing the customer profile; needs a draft field, posting and snapshot change |
| O19 | Other Meteroid setup steps left out: department or role question, “how did you hear about us”, and a demo shop with sample data |
| M1 | Whether a validation rejection of an exact uncertain Money retry may release the Money lock (kept locked today by design) |
| INV-4 | Release blocker for INV-3: moving the date of an unpaid on-account invoice that has a due date fails (400), because migration 0084's subledger guard allows a changed `due_on` only with the `owner_correction` terms source, while the correction keeps the old source when the due date only shifts with the invoice date. Either edit unreleased 0084 to allow an unchanged source when the due date moves by exactly the invoice-date shift, or always write `owner_correction` (contradicts the documented rule in api.md). The live test `owner_moves_invoice_date_inside_its_window` fails until then |
| INV-5 | Owner invoice correction sends no idempotency key; adding one changes the API contract and the backend |
| UI-6 | `components/breadcrumb.tsx` and `components/help-popper.tsx` are unused but DESIGN.md still lists them; remove them and their DESIGN.md entries, or keep them for planned use |

### Follow-ups

| ID | Item |
| --- | --- |
| FU-01 | Period auto-select for the remaining period fields: transfer loss write-off, device write-off, credit notes, journals and opening balances (Sell, returns, purchases, PO receipt, supplier returns, trade-in, invoice review and payment, conversions, adjustments, stock counts, reversals and Money already use `useDefaultPeriod`) |
| FU-03 | Partial IMEI/serial and server-side product/party search (needs new endpoints) |
| FU-06 | Warranties › Policies deep link and link back to Settings › Warranty |
| FU-07 | More registers on `Empty` kinds; extra success next-actions; bare "Retry" labels in brand manager, Home figures and onboarding |
| FU-08 | `useRetainedPostingGuard` callers pass inline predicates, so the guard re-registers every render |
| CON-2 | Console phase 2: manage a shop's users (suspend, change role, resend invite) and suspend a shop from the Console (today an approved shop can be closed again only by SQL); needs an owner decision on what each action may do |
| FU-10 | Transfers draft: while a save is unconfirmed (`draftUncertain`) the sheet is held open with only "Try again", so a retry that keeps failing leaves no way out of the sheet; compare with the other uncertain-post flows |
| FU-09 | Plain-copy guard (`frontend/src/qa/plain-copy.test.ts`) uses `typescript/unstable/ast`; may move on a TypeScript upgrade |
| INV-1 | Invoices/quotes deferred: full vs partial return state, draft retention/purge, staff alerts for declined quotes, customer reference in register search, recurring invoices |
| INV-2 | Invoice register views (List, Board, Cards, Overview, Grouped, Drafts, Returns, the + View picker, Display and Filters menus, the record sheet with action chips and More, the one-sheet Take payment, invoice review, return and cancel, the title icon with More beside it, Board drag to Paid that opens Take payment, and server `sort` with multi-state `payment_state`) are built but not released. Release them through the push gate. Tabs and hidden columns are kept per browser, not per person |
| QT-1 | Quotes register views (List, Board, Cards, Overview, the record sheet with action chips and More, server `sort`/`offset` and `GET /api/sales-work/summary`), the aligned opened quote, the editor's Valid until, Reference and Terms rows, the short Send quote confirmation and the one-sheet Convert to invoice are built but not released. Release them through the push gate. |
| INV-3 | Owner invoice correction (customer, due date, invoice date inside its window, reference and notes of an untouched posted invoice, side-panel edit, migration 0084) is built but not released. It adds a migration, so it ships through the [manual release](operations.md#manual-release); ready managed businesses need the upgrade, which OPS-1 blocks today |
| CUS-1 | Customers register redesign (List, Board and Archived views with the + View picker, server search, Filters and Display, sortable headings on the new `sort` keys, the `id` filter, and the CRM-style customer side sheet with Details first, contact mobile, map link, staff notes with follow-up dates, note editing, a profile picture, extra mobiles and emails, and a Documents tab) and the Suppliers register with the same side sheet are built but not released. Migrations 0085 (`contact_phone`, `map_url`, `party_notes`), 0086 (note edits), 0087 (party profile pictures) and 0088 (extra contacts) ship with INV-3 in the same [manual release](operations.md#manual-release) |
| QT-2 | Quotes: the Expired badge uses the browser clock while the `expired` stage uses the server clock, so a quote can disagree for a moment around its expiry; send an `expired` flag in the register row |
| QT-3 | A quote draft's Valid until, Reference and Terms are kept only in the browser tab (`sessionStorage`) until the quote is sent, so they are lost in another tab or browser; saving them on the draft needs a migration and owner approval |
| ONB-1 | Setup: an owner who deliberately names the shop the placeholder name sees an empty name field on each revisit; track the placeholder separately. Setup shows the location as fixed text until O17 adds a choice |
| ONB-2 | Email-and-password sign-up (`POST /api/auth/signup` with `{email, password}`, `400 password_mismatch` on the confirmation link, sign-in on confirming, the placeholder shop name `Khanect shop`, profile edits while a shop waits for approval) and setup's new first step Your shop are built but not released. Release them with RED-1; email sign-up stays closed in production until its mail gate is accepted |
| ACC-1 | Signing up and then accepting an invite to the same email closes the pending signup, so that email can no longer start its own shop; decide whether a verified invited user may start a shop |
| POS-1 | Multiple eligible tills: one open till per business is enforced by `cash_sessions_one_open`; decide whether multi-till is in scope |
| OPS-1 | `khanect-migrate-business` always rejects port 55432, where production PostgreSQL is published, so there is no approved production upgrade path for ready managed businesses. Google sign-ups create managed businesses, so count the ready ones before every release that adds business migrations. See [operations](operations.md#managed-business-upgrade-runbook) |
| OPS-2 | The automatic deployer's read-only GitHub token expires on 2027-10-12; replace it before then (see [operations](operations.md#automatic-deploys), "Replace the token") or deploys stop |
| REV-1 | Card refunds after the card batch was paid out are refused (staff refund as cash or bank). Full fix: signed or netted card payouts so a refund can reduce a later payout, and refunds before payout stop the refunded receipt from being paid out first. Needs a migration |
| REV-2 | Location-state advisory lock `740_017` is still database-wide: migrations 0018/0019 trigger functions take it. Scope it per business with a trigger migration, then use `lock_business_key` |
| REV-3 | Transfer stock events are stored as `adjustment`, so the Stock history Corrections view still includes transfer legs. Needs a `transfer_id` link or a new event kind (migration plus owner approval) |
| REV-4 | One purchase cannot hold two batches of the same item: purchase return and reversal match one original line per item. Needs line-level return keys first |
| REV-5 | Optional database exclusion constraint for overlapping accounting periods (creation is now serialized by a lock) |
| REV-6 | Optional login limits per client address (independent of username) and per account (across addresses); key IPv6 clients by /64 so one host cannot rotate addresses |
| REV-7 | `kawave_control.request_cooldowns` rows are never swept (expired rows are only reused on the next request from the same address); add them to the minute sweep beside `login_throttle` |
| TEST-1 | `invoice-editor-page.test.tsx` terms/date case can time out under heavy parallel CPU load |
| TEST-2 | `provider_transport::live_tests::required_pdf_shared_quota_and_provider_timeout_boundaries` loopback stub read can time out (3 s) under heavy parallel load; passes alone |
| TEST-3 | `live_tests_tenancy::live::measured_connection_footprint_within_budget` can count one extra database connection (18 instead of 17) on a busy CI runner; passes on rerun |
| FU-14 | Stock count page logs a Base UI warning (an uncontrolled `FieldControl` changes its default value); document pages cancel and resend their balances, activity, credit-notes and deliveries requests (`net::ERR_ABORTED`, data still loads) |
| REV-8 | The card refund guard on returns is business-wide: it refuses only when card clearing would go negative (`commerce.rs`), so a refund against a receipt already paid out still passes while other card sales await payout. Cancellation already checks the receipt's own payout (`reversal.rs`); give returns the same per-payment check (see REV-1) |
| REV-9 | Every database statement timeout answers "The report took too long. Choose a shorter date range.", including non-report actions; word it per route |
| FU-12 | Add item no longer sets product attributes (set them in product editing), and Trade-in has no New item |
| FU-13 | Customer profile does not yet list the customer's devices under warranty; supplier contact person is only under More details in Add supplier |
| RED-1 | The one-sheet redesigns of Cash & payments, Catalog, Reports, stock pages (batches, counts, corrections, transfers, history), purchasing, trade-ins and Warranties, the shared register footer and column menu, the sidebar opening customer and supplier record sheets, the Customers full page and drawer on every record sheet outside Settings, Stock history view tabs and Accounting on the register standard (view tabs, Accounts and Periods registers with record sheets and full pages, New account and Open books create sheets), purchase order server paging, stock history server search, single-warranty lookup, report group choices, Add item's Scan to fill and storage choice, and device links that open the device sheet are built but not released. Release them through the push gate with CUS-1 |
| RPT-1 | Report period presets work out Qatar's today from the device clock (`report-period.ts`); give them the server's Qatar business date so a wrong device clock cannot shift them |
| CAT-1 | Catalog: decide whether adding a product or item still shows a success panel or simply opens the new record's sheet |
| STK-1 | Stock counts start at the current location only; letting staff choose the location needs an API change and owner approval |
| DEV-2 | Add item's Scan to fill finds another phone of the same model by reading at most 500 devices, because `GET /api/devices/page` has no search by the first 8 IMEI digits; add an IMEI prefix filter |
| DEV-3 | A phone scanned in Add item is not carried into the purchase line, so its IMEI is entered again when the phone is received |
| DEV-4 | Warranty claim and saved-warranty sheets and the stock-age report rows still link to the device full page; point them at the device sheet (`deviceHref`, `/devices?device=<id>`) like Pinned and Recent |
| COPY-2 | Leftover shop wording: CSV and report rows name the seeded location "Current shop" instead of the shop's location name (`reports.rs`, `stock_movements.rs`); `shortage-lot-editor.tsx` falls back to `loc_current_shop`; Purchases detail still uses its own layout instead of the invoice-style document; purchase accounting lines show raw account names |
| DEMO-1 | Sample accessories without a unit can be quoted but not sold (quote rule in `sales_work.rs` differs from the sale rule in `ledger.rs`; samples come from `catalog_import.rs`); align the rules or give samples a unit |
| I18N-1 | Arabic covers the shell, Settings and Home only: translate the remaining screens (Sell, invoices, quotes, purchasing, inventory, Money, accounting, reports, onboarding, login), server-sent text (errors, checklist steps, alerts) and the remaining English messages in `settings-model.ts`; dates and numbers still use English formatting |
| I18N-2 | Native-speaker review of the Arabic wording, then decide Arabic or bilingual printed receipts and invoices (statutory wording needs review; papers stay English today) |
| SET-1 | Shop profile has no Commercial Registration (CR) or tax number fields, so documents cannot print them. Adding them needs a migration, the printed snapshot fields and owner approval, then a manual release |
| SET-3 | Leftover role wording after per-person permissions: the shared permission alert (“Your role can't …”), the parties cashier note, and the shared `FormSheet` close/discard and password show/hide labels are still English-only or role-based |
| SET-4 | The login page cannot show a notice, so “Password changed, sign in again” after a Profile password change is a toast only |
| SET-5 | Revising a quote is offered only to owners and accountants, while the server allows anyone with `sales_document_issue` (cashiers included); decide which is intended and align the UI or the server |
| SET-6 | Warranty terms count characters on screen, but the server limits them to 4,000 bytes, so long Arabic text can pass the counter and still be rejected |
| UI-1 | Page header (`WorkspaceToolbar`) gaps: `moreActions` has no radio items or label rows; `description` is hidden on phones; a route (`render`) primary action ignores `pending`, so Home's Checking states show no spinner |
| UI-5 | Page header: on a one-line header the toolbar keeps an empty `meta` wrapper when a breakpoint hides its content (Devices date below 2xl), adding one gap; Safari does not focus buttons on click, so Done in the phone search with an empty field does not return focus to the search button (`closeEmptySearchOnBlur`) |
| UI-3 | `DatePickerField` formats the chosen date in the browser's locale (for example US-style “Oct 19, 2026”) instead of the shop's “19 Oct 2026” format |
| MON-1 | Opening a till sends no idempotency key (`POST /api/cash-sessions` takes none), so a retry after a lost response is likely refused by the one-open-till rule instead of returning the till that opened |
| MON-2 | Purchase return, sale return, trade-in, quote conversion, stock count and adjustment sheets still pick their default period from the browser's Qatar date (`today`) instead of the server's business date, as the PO receipt and Sell now do (see RPT-1) |
| PTY-1 | Parties: a PATCH that omits `phone` or `email` but sends extra mobiles or emails keeps a copy of the saved main value (dedupe compares only values in the same request; the editor sends the full form today); the form trims notes although the parties spec says they are stored as typed |
| STK-2 | Stock history pages with Previous and Next; moving it to Load more like the other server registers rewrites its paging, export and settling |
| DEV-5 | Stock history and transfer lines name a device only when it is among the newest 200 devices; return the device's IMEI or serial on each movement and transfer line (`stock_movements.rs`, transfers) |
| UI-7 | `optionalSearchText` reads a typed all-digit URL value of 16 or more digits as a number and loses precision; links the app writes are strings, so only hand-typed URLs are affected |
| CAT-2 | Catalog: the server still lets `create_variant` add an item to an archived product or inactive edition (Add item's Scan to fill no longer offers them); Receive on the item sheet opens an empty new purchase because purchases has no item prefill; workspaces.md says editions are managed per product, but there is no editions screen yet |
| PERF-1 | The main JS chunk is 756 kB (221 kB gzip): `lib/i18n/i18n.ts` imports every English and Arabic catalog eagerly (Settings, Team, Profile, permissions, Home, shell), and the router update added about 80 kB. Load the Settings catalogs with the Settings route (the synchronous `t()` needs a loaded-catalog gate) and consider Rolldown `codeSplitting` groups for Base UI |
| AUTH-1 | Microsoft sign-in (next provider after Google, owner decision 17 Oct 2026) |
| AUTH-2 | Password reset when email is off: a person who loses their Google account before creating the required first password, or who forgets the password later, has no way back in, because reset needs email |
| AUTH-3 | Google sign-in review follow-ups: Settings and the Console approve dialog still carry Google-only branches the required first password made unreachable; the JWKS cache holds its lock across the network fetch; `password-set` hashes before its cheap checks and copies the password-change notice code; a callback refused by its throttle or a missing configuration lands on `/login` before the flow (and the page that started it) is known; the password checks in Google link and unlink are not throttled; the callback does not revoke the browser's earlier session; an account can open any number of link or confirm flows (each expires in 10 minutes); a `409` “already has a password” on `/create-password` offers no way on |
| AUTH-4 | Shop access: a lost approver email (code and approve link) cannot be sent again; the shop can still be approved from the Console or with the operator command |
| AUTH-5 | Google consent screen: the owner still has to review the privacy and terms text (it names no governing law), and the consent screen shows no logo and uses the owner's Gmail as support email. A logo needs Google brand verification with `khanect.com` verified in Search Console; `connect@khanect.com` as support email needs a Google account or Google Group for that address |

## Release history

Each row is one production release from `main`. To read the evidence recorded at the time, use `git show <docs commit>:docs/<file>` (for example the removed `docs/release.md`, `docs/refinement/*` and `docs/ux-simplification/*` at `33a2506`).

| Date | App commit | Business migrations | Summary |
| --- | --- | --- | --- |
| 2026-10-18 | `cd947b5` | none | The product owner's Console (every shop, its setup and users; approve a waiting shop with a password or Google confirmation; waiting count in the account menu); task sheets keep their desktop or phone presentation while open; Vite+ 1.3 with `vp staged` commit hooks and faster frontend tests; CI adds the owner's Mac runner for integration shards and the audit. Automatic deploy |
| 2026-10-17 | `f57e9fa` | none | Kawave's own privacy policy (`/privacy`) and terms (`/terms`), linked from the landing footer and Google's consent screen; Google sign-in turned on in production with sign-up by Google open and new shops waiting for approval. Automatic deploy |
| 2026-10-17 | `521c90a` | none (control 0010, 0011) | Sign in, sign up and accept invites with Google (Google-only accounts allowed; link, confirm and unlink in Profile); a required first password after Google sign-up; new shops wait after setup for the owner's approval by email button, 6-digit code or the `khanect-shop-access` command, with escalating code lockout; existing shops stay open. CI shard manifest now checked by the local full gate. Manual release with encrypted pre- and post-release backups, both restore-checked |
| 2026-10-16 | `8266593` | none | Public landing page at `/` for signed-out visitors (features, FAQ, example invoices screen) and the sign-in pages restyled to match, with the Kawave mark; khanect.com's Khanect Kawave menu item and Request access button open it. Invoice test fixtures no longer fall due |
| 2026-10-15 | `aee1972` | 0083 | Row-based Settings with Profile, per-person staff permissions and a real document preview; shared page header on every workspace; DESIGN.md on the Luma preset; dependency and rustls security updates; CI on self-hosted VPS runners and the owner's Mac. Manual release with encrypted pre- and post-release backups, both restore-checked |
| 2026-10-12 | `6a5261a` | none | Release review fixes: deadlock-safe money lock order and plain "try again" answers, saved reorder rule race, throttle sweep, safer automatic deployer (rollback re-check, permanent errors, install-time pruning), browser-check fixes (New sale "More details" fold, stock count review, period preselect, Cancel invoice wording, plain setup checklist, location names, invoice activity and QAR in the payment review) |
| 2026-10-11 | `9deac7b` | none | Review fixes (money, stock, login limits, client IP behind Caddy, shutdown drain, autodeploy safety), plain shop wording on every staff screen and in error messages; automatic deploys enabled |
| 2026-10-10 | `c7709e9` | 0082 | UX simplification: setup wizard and Home checklist, inline Settings, held sales, guided till, command palette, plain wording, review fixes, cashier till attribution |
| 2026-10-09 | `f205f6b` | 0075–0081 | Invoice and quote redesign (drafts, decline, presentation, follow-up, terms override, line discounts), review fixes, cashier pricing |
| 2026-10-08 | `7ec3c3e` | none | POS source refinement phases 6–15 and Gate B/C fixes |
| 2026-10-03 | `e278792` | none | IMEI intake: camera/paste/copy, optional second IMEI on receiving |
| 2026-10-03 | `7698a8a` | through 0074 | Consolidated main: identity, business isolation, documents, quotes, payments/credits, artifacts, contacts, transaction dates; 16 branches merged into `main` |
| 2026-10-01 | — | — | Infrastructure: HTTPS login and isolated database on the VPS |

Docs consolidated on 2026-10-11; the pre-consolidation documentation is at commit `33a2506`.

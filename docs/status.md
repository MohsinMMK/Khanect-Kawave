# Status, backlog and release history

Current state of the product, the one open backlog, and where each production release came from. Keep this page short: record current facts, not session logs. Detailed evidence for past work lives in git history (see [Release history](#release-history)).

## Current production release

| Item | Value |
| --- | --- |
| Source | `main` at `f94525f` (23 October 2026; the commit on top only updates this page), built by GitHub Actions "Verify and package main" on the self-hosted runners and installed by the [manual release](operations.md#manual-release), since it adds migrations |
| Deploys | [Automatic deploys](operations.md#automatic-deploys) are on: migration-free releases from `main` install themselves within about 5 minutes |
| URL | <https://kawave.khanect.com> |
| Latest business migration | `0092_shop_country_zone_currency` (control plane at `0012_account_security`) |
| Registration, email, outbound document delivery | Sign-up with email and with Google is open (`KHANECT_REGISTRATION_ENABLED=true`); lifecycle email goes through Resend from `no-reply@khanect.com` (khanect.com verified in Resend, Tokyo region); outbound document delivery is closed. New shops wait for approval: each one emails the approver, and the Console is on |
| Google sign-in, shop access approver | Google sign-in is on and the Google app is published (In production, basic sign-in scopes only). `KHANECT_CONSOLE_OWNER_EMAIL` and `KHANECT_ACCESS_APPROVER_EMAIL` are set in `/etc/khanect/kawave.env`, so the Console is on and each new shop emails the approver; `khanect-shop-access approve BUSINESS_ID` on the VPS stays the backup ([operations](operations.md)) |
| Production data | No real shop data yet; authenticated production workflows not exercised |

Deployment layout, release procedure and rollback: [operations](operations.md).

## What exists

Implemented and covered by automated tests (backend unit + disposable-PostgreSQL integration suites, frontend unit/component suites). This is not a claim that every combination has browser or production acceptance.

| Area | Behavior |
| --- | --- |
| Public entry | Landing page at `/` for signed-out visitors (features, FAQ, example invoices screen); privacy policy at `/privacy` and terms at `/terms`; account pages share its header and the Kawave mark |
| Accounts and access | Managed identities, business memberships, emailed setup/invite/reset links, Sign in with Google (sign in, shop signup, invitation acceptance, Profile connect/disconnect, Google-confirmed step-up), new shops wait for the product owner's approval after setup (the owner's Console, emailed approve link or access code, operator command), the product owner's Console (its own sign-in from the landing footer; Approvals and Shops pages with view chips; every shop, its setup details and users; built but not released: shop, people, plan, sign-up, announcement, team and support actions, Overview, Activity log, Sign-ins, Email and System, see CON-3 to CON-9), shop help and notices (Settings › Help › Contact support and Your data, the notices bar; not released), sessions list/revoke, choosing a shop at sign-in, business switching, owner/accountant/cashier roles, capabilities, CSRF. Legacy username login still works. [Platform spec](specs/platform.md) |
| First run | Owner setup wizard (shop name → what you sell → contact → documents look → done) and a server-driven "Get ready to sell" card on Home |
| Catalog | Brand → model/accessory → optional edition → item (unique product code, optional barcode); services; managed brand logos; preview-first CSV/XLSX import; base units and packs |
| Pricing | Price groups, customer terms and credit limits, deterministic promotions, discount entitlements, per-line discounts on invoices |
| Purchasing | Supplier and individual purchases, purchase orders with partial receiving, supplier returns, reorder planning, trade-ins, dual-IMEI intake |
| Selling | Global New sale (Alt+N) over any page, held sales (server-saved), split payments with quick cash, invoice-linked returns |
| Invoices and quotes | Server-saved invoice drafts, quote revisions with public approve/decline links, PDF artifacts, public invoice link, reminders, credit notes. [Documents](specs/documents.md), [quotes](specs/quotes.md), [payments and credits](specs/payments-credits.md) |
| Reservations | Accepted-order holds, available-to-promise, reasoned release/extension, expiry cleanup |
| Inventory | Per-location stock and history, stock counts, owner stock corrections, transfers, batches and expiry (FEFO, quarantine) |
| Money | Cash & payments: customer/supplier payments applied to invoices, deposits and advances, refunds, tills with guided close, cash in/out, card payouts |
| Shop location | Each shop has a country, one of its time zones and its currency at that currency's minor units (QAR 2, KWD 3, JPY 0), fixed after the first posting; existing shops are Qatar, `Asia/Qatar`, QAR. Business dates, periods, document dates, money and the shared frontend money and date helpers follow it. [Policy](policies.md#shop-location); not yet released (migration 0092) |
| Accounting | Balanced posting, chart, periods, opening balances, journals, guarded reversals, AR/AP, financial reports, backdated posting with reasons. [Transaction dates](specs/transaction-dates.md) |
| After-sales | Device warranty snapshots and claims (no repair workshop) |
| Reports and output | Operational reports, audit, bounded CSV exports, receipts/invoices, labels, keyboard-wedge scanners, Search & actions (Ctrl/Cmd+K) |
| Recovery tooling | Loopback-only backup/restore rehearsal with overwrite and destination guards. [Operations](operations.md) |

Routes and pages: [architecture](architecture.md#frontend-routes). HTTP contract: [api](api.md). Rules: [policies](policies.md).

## Not yet accepted

- **Production use:** first real owner, outbound document email, production PDF rendering, real opening data.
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
| O18 | Per-invoice customer details (Meteroid-style): edit the printed address, phone or email for one invoice without changing the customer profile; needs a draft field, posting and snapshot change |
| O19 | Other Meteroid setup steps left out: department or role question, “how did you hear about us”, and a demo shop with sample data |
| M1 | Whether a validation rejection of an exact uncertain Money retry may release the Money lock (kept locked today by design) |
| UI-6 | `components/breadcrumb.tsx` and `components/help-popper.tsx` are unused but DESIGN.md still lists them; remove them and their DESIGN.md entries, or keep them for planned use |
| UI-8 | Approve Button size `inline-link` (now in DESIGN.md › Approved project variants): the Retry link inside an error sentence at the sentence's type size, used in stock corrections and shortage batches; the alternative is moving Retry out of the sentence onto `text-link`. Approve Separator `variant="menu"` (also in that table): the rule between groups of rows in the shop and account menus; the alternative is a plain `Separator` with its inset passed as layout classes. Also approve, or ask to remove, variants already in the code but missing from that table: Dialog `workspace`, `print-preview`, `label-print` (and DialogHeader/DialogTitle `workspace`); DropdownMenuItem `navigation`; Input and InputGroup `fieldSize="lg"`; Sidebar `frame`, `mobile-dock` and sizes `compact` and `account` (the 44px shop and account rows at the top and foot of the panel); Table `tone` and the `records` variant; TabsTrigger `compact-filter`, `role-filter` and TabsContent `form`; Empty `compact` and `panel` |

### Follow-ups

| ID | Item |
| --- | --- |
| FU-01 | Period auto-select for the remaining period fields: transfer loss write-off, device write-off, credit notes, journals and opening balances (Sell, returns, purchases, PO receipt, supplier returns, trade-in, invoice review and payment, conversions, adjustments, stock counts, reversals and Money already use `useDefaultPeriod`) |
| FU-03 | Partial IMEI/serial and server-side product/party search (needs new endpoints) |
| FU-06 | Warranties › Policies deep link and link back to Settings › Warranty |
| FU-07 | More registers on `Empty` kinds; extra success next-actions; bare "Retry" labels in brand manager, Home figures and onboarding |
| FU-08 | `useRetainedPostingGuard` callers pass inline predicates, so the guard re-registers every render |
| CON-1 | Console phase 1, separate super-admin account (owner decision 24 Oct 2026, [contract](specs/platform.md#approved-console-contract)): built ([what exists](specs/platform.md#built-so-far)), not released. Left: the [manual release](operations.md#manual-release) with control migrations 0013–0020, together with CON-2 to CON-9, with `KHANECT_CONSOLE_TOTP_KEY` set first; then the owner's [Console account](operations.md#console-accounts) made with `khanect-console create`, the owner setting their own password and authenticator from the setup link; then the 23 Oct "Khanect Ai" shop removed with its identity after an encrypted backup checked by a restore, and `KHANECT_CONSOLE_OWNER_EMAIL` removed from `/etc/khanect/kawave.env`; then the 17 Oct shop marked internal from its Console record |
| CON-2 | Console phase 2, shell on the shared design: built, ships with CON-1. The shared sidebar with its open/close button and ⌘B, the account menu (Profile, Security, Theme, Sign out), ⌘K search, the Customers-standard shop sheet and full page, and Profile and Security pages. The view row no longer crosses the title rule because the Console now wraps its register in `Tabs` like the shop registers; `WorkspaceToolbar`'s view row still depends on that parent (`-mt-2` cancels the `Tabs` gap), so a register without one would show the overlap again |
| CON-3 | Console phase 3, approvals and shops: decline (one re-request), ask for details, resend approver email (closes AUTH-4), suspend and reactivate (`403 shop_suspended`, invoice links keep working, quote approval closed), retry failed creation, shop notes, the internal flag, a setup nudge at 7 days and a 30-day stalled list (never auto-delete), offering a records download (control migration 0014). Built ([what exists](specs/platform.md#built-so-far)), not released. Left: the [manual release](operations.md#manual-release) with CON-1 (control migrations 0013–0020). Releases the privacy wording in the [contract](specs/platform.md#approved-console-contract) once the owner has reviewed it with AUTH-5 |
| CON-4 | Console phase 4, people and invitations: password reset by email, resend setup or confirm email, unlock, sign out everywhere, reset authenticator (closes SEC-1's operator reset), suspend or reactivate a person, change email, change role or permissions with a reason and an email to the shop owners, remove from shop, hand over ownership, resend or revoke invitations (control migration 0015). Built ([what exists](specs/platform.md#built-so-far)), not released. Left: the [manual release](operations.md#manual-release) with CON-1 (control migrations 0013–0020) |
| CON-5 | Console phase 5, plans and limits: `console_plans`, `business_plans`, `business_allowances`; new shops get Starter (3 people including 1 owner, 1 location), existing shops Unlimited; `409 plan_limit_reached` and "2 of 3 people" in the shop (control migration 0016). Plans set limits only; SET-7's Billing (charging) stays out. No tills limit (CON-11). Built ([what exists](specs/platform.md#built-so-far)), not released. Left: the [manual release](operations.md#manual-release) with CON-1 (control migrations 0013–0020) |
| CON-6 | Console phase 6, overview, activity log and Security: nightly `console_daily_totals`, what needs attention, the Console audit log and operator notification choices (control migration 0017). Built ([what exists](specs/platform.md#built-so-far)), not released. Left: the [manual release](operations.md#manual-release) with CON-1 (control migrations 0013–0020) |
| CON-7 | Console phase 7, email and system: delivery and quota view, a per-shop share of the staff notice budget (closes EMAIL-1), backup status, release and expiring-credential list (warns before the OPS-2 token expiry). Control migration 0018 adds `email_outbox.business_id`, which the contract did not plan. Backup status reads `KHANECT_BACKUP_STATUS_FILE`, which no backup job writes yet ([operations](operations.md#production-backups)). Built ([what exists](specs/platform.md#built-so-far)), not released. Left: the [manual release](operations.md#manual-release) with CON-1 (control migrations 0013–0020) |
| CON-8 | Console phase 8: sign-up controls (`console_settings`), announcements in English and Arabic, a maintenance window, and the Console team with Support and Viewer roles (control migration 0019). Built ([what exists](specs/platform.md#built-so-far)), not released. Left: the [manual release](operations.md#manual-release) with CON-1 (control migrations 0013–0020) |
| CON-9 | Console phase 9, support: support requests (Settings › Help › Contact support and the Console's Support inbox), the owner's records download (Settings › Help › Your data) and closing a shop (control migration 0020). Built ([what exists](specs/platform.md#built-so-far)), not released. Left: the [manual release](operations.md#manual-release) with CON-1 (control migrations 0013–0020) |
| CON-10 | Deleting a closed shop's data: closing only suspends for good and keeps everything; deleting needs an owner decision on the retention period, then a reviewed delete with a checked backup |
| CON-11 | Plan limit for tills: plans have no tills limit because a shop has one open till; add it with the multi-till work (POS-1) |
| FU-10 | Transfers draft: while a save is unconfirmed (`draftUncertain`) the sheet is held open with only "Try again", so a retry that keeps failing leaves no way out of the sheet; compare with the other uncertain-post flows |
| FU-09 | Plain-copy guard (`frontend/src/qa/plain-copy.test.ts`) uses `typescript/unstable/ast`; may move on a TypeScript upgrade |
| INV-1 | Invoices/quotes deferred: full vs partial return state, draft retention/purge, staff alerts for declined quotes, customer reference in register search, recurring invoices |
| QT-2 | Quotes: the Expired badge uses the browser clock while the `expired` stage uses the server clock, so a quote can disagree for a moment around its expiry; send an `expired` flag in the register row |
| LOC-1 | Shop location in screens: about 40 feature files still print "QAR", "Qatar time" or "2 decimals" in labels and messages (Sell, invoices, quotes, purchases, sale lines and others), about 45 seed `"0.00"` literals (the shared helpers accept them, but a direct `=== "0.00"` check misreads a KWD or JPY zero), `currency: "QAR"` stays in two `types.ts` types and `render-document.ts`, and some amount inputs still accept only two decimals ("Enter a QAR amount" in the model family and customer group sheets, `toFixed(2)` in catalog registers). Settings has no country choice yet, and after a location save the session picks up the new location on its next `/api/auth/me` read |
| LOC-2 | Changing a shop's location before its first posting (today only setup's first step offers it; `PATCH /api/settings` allows it until then): issued quotes and drafts keep the old currency, so a later approval or posting is refused, and a change of currency decimals rounds stored prices, limits and draft amounts to the new decimals without asking. Before Settings offers a location change, the owner decides whether quotes and drafts also lock the location or move with it, and whether prices may be rounded. The change also alters every money column inside the settings request, which takes whole-table locks |
| ONB-1 | Setup: an owner who deliberately names the shop the placeholder name sees an empty name field on each revisit; track the placeholder separately. |
| ACC-1 | Signing up and then accepting an invite to the same email closes the pending signup, so that email can no longer start its own shop; decide whether a verified invited user may start a shop |
| POS-1 | Multiple eligible tills: one open till per business is enforced by `cash_sessions_one_open`; decide whether multi-till is in scope |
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
| FU-13 | Customer profile does not yet list the customer's devices under warranty |
| RPT-1 | Report period presets work out Qatar's today from the device clock (`report-period.ts`); give them the server's Qatar business date so a wrong device clock cannot shift them |
| CAT-1 | Catalog: decide whether adding a product or item still shows a success panel or simply opens the new record's sheet |
| STK-1 | Stock counts start at the current location only; letting staff choose the location needs an API change and owner approval |
| DEV-2 | Add item's Scan to fill finds another phone of the same model by reading at most 500 devices, because `GET /api/devices/page` has no search by the first 8 IMEI digits; add an IMEI prefix filter |
| DEV-3 | A phone scanned in Add item is not carried into the purchase line, so its IMEI is entered again when the phone is received |
| DEV-4 | Warranty claim and saved-warranty sheets and the stock-age report rows still link to the device full page; point them at the device sheet (`deviceHref`, `/devices?device=<id>`) like Pinned and Recent |
| COPY-2 | Leftover shop wording: CSV and report rows name the seeded location "Current shop" instead of the shop's location name (`reports.rs`, `stock_movements.rs`); `shortage-lot-editor.tsx` falls back to `loc_current_shop`; Purchases detail still uses its own layout instead of the invoice-style document; purchase accounting lines show raw account names |
| I18N-1 | Arabic covers the shell, Settings and Home only: translate the remaining screens (Sell, invoices, quotes, purchasing, inventory, Money, accounting, reports, onboarding, login), server-sent text (errors, checklist steps, alerts) and the remaining English messages in `settings-model.ts`; dates and numbers still use English formatting |
| I18N-2 | Native-speaker review of the Arabic wording, then decide Arabic or bilingual printed receipts and invoices (statutory wording needs review; papers stay English today) |
| SET-1 | The shop's Commercial Registration (CR) and tax number are kept in Settings › Shop but do not print on documents. Printing them needs the printed snapshot fields and owner approval, then a manual release |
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
| PERF-1 | Start-up loads two grouped scripts, the libraries (`vendor`, whose file name survives most releases) and the app's own code; the Settings and Console catalogs, command palette and guide load on demand. Next: measure the remaining start-up script and split any large feature still in it. Check that Caddy serves the hashed `/assets/*` files with `Cache-Control: public, max-age=31536000, immutable`, so returning devices keep `vendor` without asking again |
| PERF-2 | Opening a sale's pickups and deliveries (`fulfillment::list_for_sale`, a read) takes the sale row lock `FOR UPDATE`, so it waits behind and blocks posting on that sale, then loads each record with its own queries. Changing the lock touches posting order: review it against the invariants first |
| PERF-3 | Quote and order lines resolve their price one line at a time inside the transaction (`sales_work.rs` `prepare_lines` → `resolve_price`), several queries per line; batch the lookups once the pricing-truth locking is reviewed |
| AUTH-1 | Microsoft sign-in (next provider after Google, owner decision 17 Oct 2026) |
| AUTH-2 | Password reset when email is off: a person who loses their Google account before creating the required first password, or who forgets the password later, has no way back in, because reset needs email |
| AUTH-3 | Google sign-in review follow-ups: Settings and the Console approve dialog still carry Google-only branches the required first password made unreachable; the JWKS cache holds its lock across the network fetch; `password-set` hashes before its cheap checks and copies the password-change notice code; a callback refused by its throttle or a missing configuration lands on `/login` before the flow (and the page that started it) is known; the password checks in Google link and unlink are not throttled; the callback does not revoke the browser's earlier session; an account can open any number of link or confirm flows (each expires in 10 minutes); a `409` “already has a password” on `/create-password` offers no way on |
| AUTH-4 | Shop access: a lost approver email (code and approve link) cannot be sent again; the shop can still be approved from the Console or with the operator command. CON-3's resend approver email closes it once released |
| AUTH-5 | Google consent screen: the owner still has to review the privacy and terms text (it names no governing law), and the consent screen shows no logo and uses the owner's Gmail as support email. A logo needs Google brand verification with `khanect.com` verified in Search Console; `connect@khanect.com` as support email needs a Google account or Google Group for that address |
| AUTH-6 | Sign-in follow-up: Google sign-in returns through the server to `/`, so a person with several shops is not offered `/choose-shop` after it |
| SET-7 | Settings › Integrations and Billing from the Settings reference are not built; they need an owner decision on what they hold. Two-factor sign-in covers password sign-in only (Google sign-in never asks for a code) |
| EMAIL-1 | Staff notices share one 40-a-day budget across all shops, swept in shop-id order with payments first, so one busy shop can use it up and the others' notices (overdue invoices included) are skipped until it frees; give each shop a share or rotate the start, and send overdue notices first. CON-7 closes it once released: each shop gets 10 of the 40 a day, the sweep starts with the shop that used least, and suspended shops are skipped |
| SET-8 | The shop settings audit entry records the profile and capabilities but not which of website, CR or tax number changed |
| SEC-1 | Two-factor follow-ups: turning it on does not ask for the password again; there is no operator reset for a person who loses both the app and the recovery codes (CON-4's reset authenticator closes this part once released); the authenticator secret is stored unencrypted (encrypting it needs a migration) |

## Release history

Each row is one production release from `main`. To read the evidence recorded at the time, use `git show <docs commit>:docs/<file>` (for example the removed `docs/release.md`, `docs/refinement/*` and `docs/ux-simplification/*` at `33a2506`).

| Date | App commit | Business migrations | Summary |
| --- | --- | --- | --- |
| 2026-10-23 | `f94525f` | 0092 | Shops in any country with their own time zone and currency, chosen in the first setup step with a live preview (existing shops keep Qatar, Asia/Qatar and QAR); the Console has its own sign-in and a sidebar with Approvals and Shops; sign-in takes a managed account to the shop chooser, which opens its only shop straight away; setup keeps Sign out and pins Back and Continue; customer quote and invoice links follow the shop's location; ctutils advisory update. Manual release (CI run 40011088330, artifact sha256 `a2828a33…63fe`, `releases/20261023-main-f94525f`) with encrypted pre- and post-release backups, both restore-checked against production row counts and row digests; both ready managed businesses upgraded with `--production` |
| 2026-10-21 | `9977d47` | 0091 (control 0012) | Settings follow the reference redesign: Profile with photo and preferences, Security with two-factor sign-in (five wrong codes lock it for 15 minutes) and signed-in devices, Communication and a test print; shop website, CR and tax number; owners create another shop and switch shops from the sidebar; staff notices share a daily mail budget; a refused sign-in keeps the form and its code step; signed-in requests read the directory and business schema once and the first load is smaller; rustls-webpki and webpki-roots advisory updates. Manual release (CI run 39620632772, artifact sha256 `dc6d62d9…a25e`, `releases/20261021-main-9977d47`) with encrypted pre- and post-release backups, both restore-checked against production row counts and row digests; the one ready managed business upgraded with `--production` |
| 2026-10-20 | `d75e7d2` | none | New sale opens at its final size: the first-load sheet is a skeleton of the empty sale, so it no longer opens wide (desktop) or full height (phone) and then shrinks. Enter in a guided-flow field continues to the next step (FU-15). The service stop timeout drop-in is documented (OPS-3). Automatic deploy |
| 2026-10-20 | `b284888` | none | `khanect-migrate-business --production` upgrades ready managed businesses on the production port without a relay (OPS-1); each CI runner keeps its own Rust install so toolchain steps no longer collide (OPS-4). Automatic deploy |
| 2026-10-20 | `4212553` | 0084–0090 | Customers-style register, drawer and full page on every record outside Settings; richer customers and suppliers (contact links, map link, notes, avatars, extra contacts); owner invoice corrections with sealed revisions; invoice and quote register redesign; quote drafts keep their offer and quotes carry warranty; email-and-password signup with step-by-step shop setup; shorter New sale; purchase orders and stock history paged on the server; CI hands later jobs a smaller plan. Manual release with encrypted pre- and post-release backups, both restore-checked; the one ready managed business upgraded through a temporary loopback relay, since replaced by the CLI's `--production` mode |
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

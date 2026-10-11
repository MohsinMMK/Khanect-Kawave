# Status, backlog and release history

Current state of the product, the one open backlog, and where each production release came from. Keep this page short: record current facts, not session logs. Detailed evidence for past work lives in git history (see [Release history](#release-history)).

## Current production release

| Item | Value |
| --- | --- |
| Source | `main` at `9deac7b` (11 October 2026), built by GitHub Actions "Verify and package main" |
| Deploys | [Automatic deploys](operations.md#automatic-deploys) are on: migration-free releases from `main` install themselves within about 5 minutes |
| URL | <https://kawave.khanect.com> |
| Latest business migration | `0082_pos_held_carts` (control plane at `0006_business_access`) |
| Registration, email, outbound document delivery | Closed in production |
| Production data | No real shop data yet; authenticated production workflows not exercised |

Deployment layout, release procedure and rollback: [operations](operations.md).

## What exists

Implemented and covered by automated tests (backend unit + disposable-PostgreSQL integration suites, frontend unit/component suites). This is not a claim that every combination has browser or production acceptance.

| Area | Behavior |
| --- | --- |
| Accounts and access | Managed identities, business memberships, emailed setup/invite/reset links, sessions list/revoke, business switching, owner/accountant/cashier roles, capabilities, CSRF. Legacy username login still works. [Platform spec](specs/platform.md) |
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
- **Accessibility:** WCAG 2.2 AA is a target, not a certification; RTL layout is not Arabic translation.
- **Not delivered by design:** tax computation, payment-provider charging, offline mode, deferred promotion types. See [policy exclusions](policies.md#product-and-release-exclusions).

## Open backlog

One list for all open work. Remove a row when it ships; add new rows here instead of creating plan files.

### Needs an owner decision

| ID | Item |
| --- | --- |
| O1 | One scan-or-search field in Sell instead of Device/Accessory/Service tabs |
| O2 | Sell payment step behind "More details", defaulting to "Today (Qatar)" |
| O3 | One payment model (Sell's running list) for invoice review, quote conversion and Money |
| O4 | Print receipt as the primary action after a sale |
| O5 | Blind till count at close |
| O6 | Auto-select period for conversion, adjustment, transfers and till close (also FU-01) |
| O7 | Shorter cashier receipt page |
| O8 | Identifiable held sales and a recent-sales list |
| O9 | Onboarding auto sign-in, richer choices, checklist rows that open create tasks |
| O10 | Palette "Go to" group, recents, partial IMEI search (also FU-03) |
| O11 | Quote flow shortcuts |
| O12 | Supplier combobox with inline create |
| O13 | Role-shaped Settings default for staff (partly done) |
| O14 | Remove duplicate Home tiles |
| O15 | Alt shortcuts from the Sell scan field |
| M1 | Whether a validation rejection of an exact uncertain Money retry may release the Money lock (kept locked today by design) |

### Follow-ups

| ID | Item |
| --- | --- |
| FU-01 | Period auto-select for the ~15 other period selectors (adjustments, stocktakes, transfers, journals, returns, credit notes, conversions, trade-in, Money till/expense/card) |
| FU-03 | Partial IMEI/serial and server-side product/party search (needs new endpoints) |
| FU-06 | Warranties › Policies deep link and link back to Settings › Warranty |
| FU-07 | More registers on `Empty` kinds; extra success next-actions; bare "Retry" labels in brand manager, Home figures and onboarding |
| FU-08 | `useRetainedPostingGuard` callers pass inline predicates, so the guard re-registers every render |
| FU-09 | Plain-copy guard (`frontend/src/qa/plain-copy.test.ts`) uses `typescript/unstable/ast`; may move on a TypeScript upgrade |
| INV-1 | Invoices/quotes deferred: full vs partial return state, draft retention/purge, staff alerts for declined quotes, customer reference in register search, recurring invoices |
| POS-1 | Multiple eligible tills: one open till per business is enforced by `cash_sessions_one_open`; decide whether multi-till is in scope |
| OPS-1 | `khanect-migrate-business` always rejects port 55432, where production PostgreSQL is published, so there is no approved production upgrade path for ready managed businesses (none exist yet). See [operations](operations.md#managed-business-upgrade-runbook) |
| OPS-2 | The automatic deployer's read-only GitHub token expires on 2027-10-12; replace it before then (see [operations](operations.md#automatic-deploys), "Replace the token") or deploys stop |
| REV-1 | Card refunds after the card batch was paid out are refused (staff refund as cash or bank). Full fix: signed or netted card payouts so a refund can reduce a later payout, and refunds before payout stop the refunded receipt from being paid out first. Needs a migration |
| REV-2 | Location-state advisory lock `740_017` is still database-wide: migrations 0018/0019 trigger functions take it. Scope it per business with a trigger migration, then use `lock_business_key` |
| REV-3 | Transfer stock events are stored as `adjustment`, so the Stock history "Stock correction" filter still includes transfer legs. Needs a `transfer_id` link or a new event kind (migration plus owner approval) |
| REV-4 | One purchase cannot hold two batches of the same item: purchase return and reversal match one original line per item. Needs line-level return keys first |
| REV-5 | Optional database exclusion constraint for overlapping accounting periods (creation is now serialized by a lock) |
| REV-6 | Optional login limit per client address independent of username, now that the real client address is available behind the proxy |
| REV-7 | `login_throttle` rows for public-link and redemption limits are never swept; they reset by window but accumulate one row per client address |
| TEST-1 | `invoice-editor-page.test.tsx` terms/date case can time out under heavy parallel CPU load |
| COPY-1 | Plain-wording pass (glossary in [DESIGN.md](../DESIGN.md)) is covered by component tests and the plain-copy guard only; review the renamed screens in a browser at desktop and phone sizes |
| TEST-2 | `provider_transport::live_tests::required_pdf_shared_quota_and_provider_timeout_boundaries` loopback stub read can time out (3 s) under heavy parallel load; passes alone |

## Release history

Each row is one production release from `main`. To read the evidence recorded at the time, use `git show <docs commit>:docs/<file>` (for example the removed `docs/release.md`, `docs/refinement/*` and `docs/ux-simplification/*` at `33a2506`).

| Date | App commit | Business migrations | Summary |
| --- | --- | --- | --- |
| 2026-10-11 | `9deac7b` | none | Review fixes (money, stock, login limits, client IP behind Caddy, shutdown drain, autodeploy safety), plain shop wording on every staff screen and in error messages; automatic deploys enabled |
| 2026-10-10 | `c7709e9` | 0082 | UX simplification: setup wizard and Home checklist, inline Settings, held sales, guided till, command palette, plain wording, review fixes, cashier till attribution |
| 2026-10-09 | `f205f6b` | 0075–0081 | Invoice and quote redesign (drafts, decline, presentation, follow-up, terms override, line discounts), review fixes, cashier pricing |
| 2026-10-08 | `7ec3c3e` | none | POS source refinement phases 6–15 and Gate B/C fixes |
| 2026-10-03 | `e278792` | none | IMEI intake: camera/paste/copy, optional second IMEI on receiving |
| 2026-10-03 | `7698a8a` | through 0074 | Consolidated main: identity, business isolation, documents, quotes, payments/credits, artifacts, contacts, transaction dates; 16 branches merged into `main` |
| 2026-10-01 | — | — | Infrastructure: HTTPS login and isolated database on the VPS |

Docs consolidated on 2026-10-11; the pre-consolidation documentation is at commit `33a2506`.

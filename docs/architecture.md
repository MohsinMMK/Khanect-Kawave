# Architecture

How the system is built: runtime, source maps, routes, posting model, invariants and migrations. Rules live in [policies](policies.md); HTTP shapes in [api](api.md).

## Runtime

```text
Staff browser
  React 19 + TanStack Router/Query + Base UI/shadcn + Tailwind
        │ same-origin /api; session cookie + CSRF
  Vite proxy (local development) or Caddy (production)
        │
  Rust Axum HTTP/auth layer  (backend/src/http, backend/src/auth)
        │
  Domain validation, authorization, locks and one SQL transaction  (backend/src/domain)
        │
  PostgreSQL: control plane (kawave_control) + one pinned schema per business
```

- Frontend and backend are sibling applications, not a JavaScript monorepo. Lockfiles pin exact dependencies.
- Backend: Rust 2024 edition, Tokio, Axum, SQLx, PostgreSQL 18.x. One crate with five binaries: `khanect-api` (`src/main.rs`), `khanect-bootstrap` (`src/bin/bootstrap.rs`), `khanect-migrate-business` (`src/bin/khanect-migrate-business.rs`), `khanect-shop-access` (`src/bin/khanect-shop-access.rs`), `khanect-console` (`src/bin/khanect-console.rs`).
- Frontend: Vite+, React 19, TypeScript 7, pnpm. Keep Vite+ catalog pins aligned with its bundled Vitest.
- Multi-business: the control plane (`backend/control_migrations/`, schema `kawave_control`) holds identities, external sign-in links, memberships, sessions, email outbox and capabilities. Each business has a pinned schema with its own business migration ledger; the legacy `public` schema stays compatible. Client-sent business IDs never grant authority. See [platform spec](specs/platform.md).
- Connections: request pools are the control pool (3), the legacy pool (5) and up to four cached shop pools (2 each), plus one provisioning connection and one minute-sweep connection: 18 at most. Each request connection opens with `statement_timeout` 30 s, `idle_in_transaction_session_timeout` 60 s and `jit` off (`config.rs`): compiling the large register queries took 0.4 to 1 s per call on the large shop, longer than running them; financial reports lower it to 10 s with `SET LOCAL`. Exempt: startup migrations, provisioning, `ensure_control_schema` and the local business upgrade use their own connections; the shop export claim sets 10 minutes; document delivery keeps its own 30 s. A fifth shop closes the oldest idle cached pool; when all four are busy a request waits 2 s, then answers `503 pool_saturated`. Idle shop pools close after 10 minutes. The minute sweep borrows a shop's cached pool only when it is already cached; any other shop gets a one-off connection with the same settings, closed after its work, so the sweep never adds to or empties the cache. There is no whole-request timeout, so exports and PDFs may run long.

## Backend source map

Paths are relative to `backend/src/`.

| Path | Responsibility |
| --- | --- |
| `main.rs`, `lib.rs`, `config.rs`, `db.rs` | Startup, validated configuration, connection pool, migrations |
| `error.rs`, `ids.rs`, `money.rs` | Error envelope, typed IDs, exact decimals at the shop currency's minor units (the per-request book) |
| `locale.rs`, `countries.json` | Shop location: the country list (shared with `frontend/src/lib/countries.json`) and validation of country, time zone and currency |
| `tenancy.rs` | Control plane, business provisioning, pinned schemas, session directory (a signed-in request reads the directory once, then its business schema once) |
| `seed.rs` | Built-in chart of accounts and default settings |
| `local_business_upgrade.rs`, `bin/khanect-migrate-business.rs` | Operator upgrade of existing business schemas ([runbook](operations.md#managed-business-upgrade-runbook)) |
| `auth/` | Sessions, CSRF/origin, password hashing, rate limiting, capabilities, business context, account lifecycle, managed identities, Sign in with Google (`google.rs` OIDC flow and ID token checks, `google_account.rs` link, unlink and first password), new-shop approval (`shop_access.rs` code, approve link, approver email; `bin/khanect-shop-access.rs` operator command), the Console (`console/`: `operators.rs` accounts and the command's actions, `session.rs` Console sessions, cookies and step-up, `factor.rs` sealed authenticator, `account.rs` profile, photo, email and security, `audit.rs` the append-only `console_audit`, `mail.rs` setup and alert mail, `mod.rs` shop list, detail and approval) |
| `outbound.rs` | Shared bounded HTTP client for third-party calls (mail delivery, Google, product look-ups) |
| `product_lookup/` | Scan to fill's outside sources: asking them together with timeouts, rests and kept answers (`mod.rs`, `product_lookup_answers`), merging their fields with alternatives (`merge.rs`), the sources and their settings (`providers.rs`: HiCellTek, Open Icecat, UPCitemdb, UPC Database, Open Products Facts), the server TAC file (`tac_file.rs`) and normalizing answers into Add item fields (`facts.rs`); only a retail barcode or an IMEI's first 8 digits are sent ([product lookups](development.md#product-lookups)) |
| `http/` | Axum handlers; routes are mounted in `http/mod.rs` (plus `quote_approval.rs`, `invoice_followup.rs`, `google_auth.rs`, `shop_access.rs`, `console.rs`) |
| `email/` | Encrypted outbox, Resend or spool transport, quote notifications, sanitizing |
| `document_delivery/`, `document_runtime.rs`, `document_dispatch_guard.rs` | PDF artifacts, Chrome renderer, delivery queue and transport, reminders ([spec](specs/document-delivery.md)) |
| `domain/posting.rs`, `ledger.rs`, `subledger.rs`, `reversal.rs`, `opening.rs`, `accounts.rs` | Posting, balanced journals, AR/AP, reversals, opening balances, chart |
| `domain/catalog*.rs`, `devices.rs`, `pricing.rs`, `promotions.rs` | Catalog, import, media, units/packs, device identifiers, pricing, promotions |
| `domain/purchase*.rs`, `reorder.rs`, `returns.rs`, `trade_in.rs`, `trade_in_register.rs` | Purchasing, receiving, linked returns, trade-ins and the Trade-ins register |
| `domain/sale.rs`, `commerce.rs`, `sales_work.rs`, `fulfillment.rs`, `reservations.rs`, `credit.rs` | Direct sale, quotes/orders, fulfillment, stock holds, credit exposure |
| `domain/invoice_drafts.rs`, `pos_held_carts.rs` | Server-saved invoice drafts and held sales (non-posting) |
| `domain/quote_approval.rs`, `invoice_links.rs`, `invoice_reminders.rs`, `document_activity.rs` | Quote revisions and public links, public invoice links, reminders, document activity ([quotes](specs/quotes.md)) |
| `domain/document_snapshot.rs`, `document_settings.rs` | Frozen `RenderDocument` snapshots, Invoices & quotes settings, logo ([documents](specs/documents.md)) |
| `domain/payments.rs`, `payment_credits.rs`, `cash.rs`, `card.rs`, `daily_money.rs` | Allocations, credit notes and balances, tills, card clearing, daily money ([payments](specs/payments-credits.md)) |
| `domain/money_registers.rs`, `http/money_registers.rs` | Read-only Payments, Expenses and Trade-ins [register pages](api.md#register-pages); its paging, sort and search helpers are shared with the batch register |
| `domain/transaction_date.rs` | Backdated posting and the shop's business date ([spec](specs/transaction-dates.md)) |
| `domain/stock*.rs`, `cost.rs`, `locations.rs`, `adjustments.rs`, `transfers.rs`, `lots.rs`, `lot_register.rs` | Stock, valuation, stocktakes, transfers, lots/expiry and the Batches & expiry register |
| `domain/party.rs`, `party_import.rs`, `party_notes.rs`, `party_avatar.rs`, `customer_register.rs` | Customers and suppliers: profile/contact fields, import, staff notes, profile pictures, the Customers and Suppliers registers ([parties](specs/parties.md)) |
| `domain/business_access.rs`, `business_setup.rs`, `users.rs` | Team membership, onboarding configuration, staff |
| `domain/reports.rs`, `operational_reports.rs`, `readiness.rs`, `home_summary.rs` | Financial and operational reports, readiness, Home figures |
| `domain/settings.rs`, `period.rs`, `warranty.rs` | Shop settings, accounting periods, warranties |
| `domain/calendar.rs`, `calendar_activity.rs`, `http/calendar.rs` | The shared shop calendar: staff events, read-only app dates and the shop activity read from the audit log ([api](api.md#calendar)) |
| `test_support.rs`, `live_tests*.rs` | Disposable-PostgreSQL integration tests (`#[ignore]`, listed in `scripts/ci-integration-shards.json` and run in parallel lanes, one PostgreSQL container per lane with a database per test) |

There is no `backend/tests/` folder; all tests live in `src/`.

## Frontend source map

Paths are relative to `frontend/src/`.

| Path | Responsibility |
| --- | --- |
| `routes/` | File routes; `routeTree.gen.ts` is generated, never edit it |
| `components/app-shell.tsx` | Sidebar, navigation, RTL, help, palette mount |
| `components/ui/` | Installed shadcn/Base UI primitives (add named variants here, see [DESIGN.md](../DESIGN.md)) |
| `components/kloq/` | The kloq calendar, vendored from the official `@kloq` registry (MIT) and kept close to upstream; used only by `features/calendar`. Local edits, lint and format exclusions and re-sync steps: [Vendored kloq calendar](development.md#vendored-kloq-calendar) |
| `components/` | Shared composites: `workspace-toolbar`, `form-sheet`, `step-flow`, `database/` (the one table system: register page, views, tables, peek, new record, inline and lines tables, stacked phone rows), `register-empty`, `download-more-action` (the Download submenu), `load-more-records`, `record-page` and `record-page-model` (the record full page), `record-sheet-model`, `record-profile`, `record-sheet-parts`, `record-action-picker` and `use-record-actions` (record sheets and their + Action picker), `posting-date-row`, `search-field`, `settlement-fields`, `command-palette/`, `business-switcher`, `account-page` (`AccountPage`, `AccountStep`, `AccountAlert` for every account-entry page), `shell-preview`, `sign-out-button`, `app-frame` (the sidebar and page frame of the shop app and the Console), `google-sign-in`, `toast-host` (with `lib/toast`, the one way to show a toast) |
| `features/` | accounting, auth, calendar, catalog, devices, documents, home, inventory, invoices, money, onboarding, parties, purchases, quotes, reports, sales, sales-documents (shared invoice/quote editor parts), sell, settings, trade-in, warranty |
| `features/sell/sale-workspace-provider.tsx` | One lazy global sale workspace and in-memory draft across routes; `use-new-sale.ts` opens it |
| `lib/` | Typed API client (`api.ts`, `api-registers.ts`), session and business-context fencing, transaction dates, money, documents; `export-table.ts`, `xlsx-writer.ts` and `export-print.ts` (CSV, Excel and printed PDF downloads), `shop-time.ts` (business dates and times in the shop's zone), `box-label.ts` (reads the IMEIs and serial on a scanned box label, shared by purchases, receiving and trade-ins), `shop-location.ts` (the signed-in shop's country, zone and currency, set by the session), `countries.ts` (the shared country list and a sample-format helper), `status-tones.ts` (status colours per record kind), `use-url-search-text.ts` (debounced `?q=` search), `keep-enter-from-posting.ts` (Enter in a posting sheet's field never posts); `i18n/` English and Arabic text: the shell's catalogs ship with start-up, while Settings and Console text loads with its route (`loadMessages` in the route loader) in the saved language, and after a language switch in the newly chosen one, showing the other language's text while it loads |
| `qa/plain-copy.test.ts`, `../qa/` | Copy guard; design-token check and synthetic preview harnesses (not business logic) |

TanStack Query owns server state; mutations invalidate affected queries. Every posting (sale, return, purchase, journal, opening balances, stocktake approval, transfer movement) refreshes through `postingRefreshKeys()`/`refreshAfterPosting()` in `lib/query-keys.ts`: business-scoped prefixes matched by TanStack Query's prefix rule (`inventory` covers lots and transfers), so a new query under an existing prefix is refreshed without editing the helper. Build every key with `businessQueryKey` once; never wrap an existing `keys.*` value again. Local form and cart state is a draft, never proof that something posted. Business switching retires the session generation and clears business-scoped queries and drafts.

## Frontend routes

Signed-in sidebar (role and capability restrictions apply):

| Sidebar entry | Pages |
| --- | --- |
| Home | `/` |
| Calendar | `/calendar`: full screen with no section panel (the rail icon opens the page); search `date`, `view`, `day`, `activity` |
| Sales | Invoices `/invoices` (`/invoices/new`, `/invoices/drafts/$draftId`), Quotes `/quotes` (`/quotes/new`, `/quotes/$workId`), Warranties `/warranties`. `/sales` and `/sales-planning` redirect. New sale is a global action (Alt+N); `/sell` stays for direct links |
| Purchasing | Purchases `/purchases`, Purchase orders `/purchase-orders`, Trade-ins `/trade-ins` |
| Inventory | Catalog `/catalog`, Devices `/devices` (`/devices/$deviceId`), Stock history `/stock-movements`, Stock counts `/stocktakes`, Stock corrections `/adjustments`, Transfers `/transfers`, Batches & expiry `/lots` |
| Customers | `/customers` (full page `/customers/$customerId`) |
| Suppliers | `/suppliers` (full page `/suppliers/$supplierId`). Both registers open a party in their own side sheet (`?customer=` or `?supplier=`). Old profile links `/parties/$partyId?from=customer|supplier` redirect to that sheet (`from` picks the register for a party that is both); `/parties` redirects to `/customers` |
| Money | Cash & payments `/money`, Accounting `/accounting` |
| Reports | `/reports` |
| Settings | `/settings` (section list), `/settings/$section` (shop, locations, warranty, documents, team, system, appearance, devices, capabilities, readiness); `?section=` redirects |

Other signed-in pages: `/documents/$documentId` (shared document detail, opened from Sales, Purchasing, Money and Reports) and `/check` (Technical checks).

Public pages: `/` (landing page when signed out; Home when signed in), `/login`, `/signup`, `/setup`, `/invite`, `/reset`, `/forgot-password`, `/onboarding` (owner setup wizard), `/auth/google/done` (closes the Google window after connect or confirm), `/access` (a new shop waits for approval), `/console` and `/console/$businessId` (the product owner's Console; not found for everyone else), `/approve-shop` (the product owner's emailed approve link), `/privacy` and `/terms` (Kawave's privacy policy and terms, public to everyone and linked from the Google consent screen), `/i/$businessId/$invoiceId` (public invoice link), `/quotes/$businessId/$quoteId` (public quote approve/decline).

## Posting model

1. Authenticate and authorize the actor; check Origin and CSRF for mutations.
2. Validate exact decimal input, period, identifiers, document relationships and business rules.
3. Resolve idempotency: same actor/key/payload replays the original result; a changed payload conflicts.
4. Acquire the workflow's lock order and recheck stock, credit and reservations. Constant lock names (`card_clearing`, credit, pricing, promotion, bootstrap owner) go through `domain::business_lock::lock_business_key`, which keys the advisory lock by `current_schema()` so businesses never wait on each other. Entity-keyed locks (variant, device, party, actor and key) already embed unique ids. The location-state lock is per shop too: `lock_location_state` takes `lock_business_key("location_state")` and the stock-location triggers take the same key (0094), so stock writes in one shop never queue behind another. Stock workflows lock location state, then the document header, then items sorted by id (direct purchase, opening balances and supplier return included), then devices sorted by id, then the period. Manual journals and opening balances lock their parties (sorted, `subledger::lock_parties_sorted`) before the period. Money postings lock documents, then the party, then the accounting period row, then `card_clearing`, then a till (`cash_sessions` row); paths that check a till or card clearing before posting (till movement and close, card payout, cancellation) take the period row first with `period::lock_period_row`.
5. Commit document, journal, stock effects, subledger, immutable snapshots and audit in one transaction.
6. Return the committed result; the UI refreshes affected server state.

- **Discounts** (automatic promotions, document manual discount, staff per-line discounts that replace promotions for the whole invoice) never net revenue lines: revenue posts gross, one contra-revenue debit carries the total, and each line's frozen net entitlement records its share for returns and credit notes.
- **Payment-terms override** on a direct invoice changes only that invoice's receivable due facts (`invoice_override` provenance) and frozen terms.
- **Non-posting work:** draft purchase orders, quotes/orders, invoice drafts, held sales, counts and previews post nothing. Invoice drafts and held sales are syntax-validated working state with no authority: `POST /api/sales` fully revalidates, and a linked draft or held sale is consumed by version compare-and-set in the same transaction, so a failed post leaves it open.
- **Orders:** acceptance does not reserve stock; reservation is a separate explicit action. Fulfillment posts a sale; linked returns do not reopen order demand.

## Data invariants

- Money is an exact decimal string at the shop currency's minor units (QAR 2, KWD 3, JPY 0) with half-away rounding; money columns are `NUMERIC(20, s)` at that scale (`align_money_columns()`). One currency per shop; country, zone and currency are fixed after the first posting (`shop_settings_locale_guard`). Business dates use `business_time_zone()`; instants stay UTC. Quantities have up to four decimals. No floating-point financial arithmetic.
- Posted documents and identity/pricing/pack/render snapshots are immutable. Corrections use authorized compensating workflows. The one exception is the owner's invoice correction (0084): only the customer, due date, invoice date (inside its posting window, keeping its sequence), customer reference and notes of an untouched posted sale move, inside the transaction that writes an immutable correction row and a new sealed render revision; the issue snapshot, the first render snapshot and their digests never change.
- Devices use specific identification; quantity stock uses per-location moving weighted average, and final depletion exhausts residual cents.
- A device row is the phone's identity for life: a phone the shop takes back after a sale, supplier return or write-off reuses its row (`purchase::match_known_devices`), so identifiers stay globally unique. Cancelling a document that moved a phone checks only stock events after it (`event_seq`).
- A cancelled document stays `posted` beside its posted `reversal`; every count or total of live documents must exclude both (`reversal::has_posted_reversal`, or the matching `NOT EXISTS` in SQL).
- Staff names in reads come from `users::staff_name_sql!`, which resolves a managed `managed-<id>` user to the identity's display name or email.
- Lot/FEFO identity does not change financial costing. Expired or quarantined stock is not sellable; transit is not available to promise.
- Every journal balances (debits equal credits): the posting paths check it, and since 0095 the deferred `journal_lines_balanced` trigger refuses an unbalanced journal at commit.
- Customer AR and supplier AP stay distinct, even for a dual-role party.
- Accounting reports derive only from posted facts; operational reports label unavailable dimensions instead of inventing them.
- Roles, per-person permissions, open-period checks, idempotency and audit are enforced on the server, never only in the UI. A per-person permission only narrows or (for a cashier's price changes and earlier dates) extends what a person may do; it never widens what a role can see (cost, profit and document-kind redaction stay role-based).

## Migrations

- `backend/migrations/` holds business migrations (107 files, latest `0118_made_to_order.sql`). `backend/control_migrations/` holds control-plane migrations (latest `0022_no_country_default.sql`).
- **Next free business number: 0119.** Next free control number: 0023.
- Never edit, renumber, collapse or delete an applied migration; checksums are immutable and migrations are forward-only (no down migrations).
- A change that adds a business or control migration also adds a saved shop at the production release, so the [upgrade tests](development.md#upgrade-tests) prove the new migration on a shop with records. An edited applied migration fails those tests.
- Unused gaps stay unused: business 0054–0056, 0059–0060, 0062–0064, 0066–0068; control 0007–0009.
- Reserve a number by adding it to the table below in the same change that adds the SQL. Check `backend/migrations/` first.
- API and bootstrap startup apply migrations. Never start them against the protected database (port 5433). Existing managed businesses are upgraded with `khanect-migrate-business` ([runbook](operations.md#managed-business-upgrade-runbook)).
- Render-snapshot builder replacements (`build_document_render_snapshot`) must fold in every earlier replacement and only append new optional fields, so sealed documents render byte-for-byte as before.

| Numbers | Content |
| --- | --- |
| 0001–0046 | Foundation: identity, settings/chart, parties, catalog, purchasing, sales, stock, money, lots, reservations, trims, contacts |
| 0047–0048 | Constraint repair, managed admin projection |
| 0049–0053 | Document issue snapshots, audit actor immutability, render line seal, document lines no-truncate; quote approval |
| 0057–0058 | Sale credit notes; accepted-quote due provenance |
| 0061 | Document artifacts and delivery |
| 0065 | Business configuration (onboarding) |
| 0069–0074 | Accepted-quote invoice snapshots, party profile, entity type, transaction dates, document dates, contact details |
| 0075–0077 | Invoice drafts, quote decline, sale presentation (customer reference/notes) |
| 0078–0079 | Invoices & quotes settings and numbering prefixes; business logo and issuer presentation |
| 0080 | Invoice follow-up: reminders, public invoice links, register filter index |
| 0081 | Invoice terms override, per-line discounts |
| 0082 | POS held carts |
| 0083 | Per-person staff permissions: `staff_permission_overrides`, `users.permissions_version` |
| 0084 | Owner invoice corrections: `document_corrections`, `document_render_revisions`, guarded party, due-date and invoice-date moves on the corrected sale's document, journals, stock cost events, settlements and receivable; `economic_date_window` |
| 0085 | Customer sheet: nullable `parties.contact_phone` and `parties.map_url`; `party_notes` (dated staff notes with optional follow-up, marked removed and never deleted) |
| 0086 | Party note edits: `party_notes.edited_at` and `edited_by_user_id`; the guard trigger lets the author or owner change a live note's text or follow-up date only with the edit facts recorded |
| 0087 | Party avatars: `party_avatars` (one PNG, WebP or JPEG up to 128 KiB per party, with its SHA-256 and who changed it) |
| 0088 | Extra contacts: nullable `parties.extra_phones`, `extra_emails`, `contact_extra_phones`, `contact_extra_emails` (1–10 entries each, checked by `party_phone_list_valid`/`party_email_list_valid`; never captured on documents) |
| 0089 | Replaces `guard_subledger_entry_update` so an owner correction may keep the terms source and days when the due date moves by exactly the invoice-date shift; adds nullable `party_notes.idempotency_key` and `request_hash` (set together, unique per author and key, immutable) for retry-safe note creation |
| 0090 | Adds nullable `sales_work_items.valid_until` (date), `terms` (up to 4000 characters) and `customer_reference` (up to 200) so a draft quote keeps its offer; issue falls back to them and still freezes its own copy in the revision snapshot |
| 0091 | Settings account: nullable `sessions.user_agent`; `shop_settings.business_website` (4–253), `commercial_registration` and `tax_number` (1–40); `user_avatars` (one PNG, WebP or JPEG up to 128 KiB per person, with its SHA-256); `user_notification_preferences` (four email switches per person); `user_two_factor` (legacy accounts' authenticator secret, last used step and hashed recovery codes) |
| 0092 | Shop location: `shop_settings.country_code` (default `QA`) and `time_zone` (default `Asia/Qatar`, must be a known zone); `base_currency` any ISO 4217 shape and `money_scale` 0, 2 or 3; `business_time_zone()`, `business_currency()`, `business_money_scale()`, `business_has_postings()`; `align_money_columns()` (run when the scale changes, and at the end of any migration that adds a money column); `shop_settings_locale_guard` (23514 `shop_settings_locale_locked` after the first posting); `documents_currency_guard` (a document carries the shop currency); the economic-date functions and render-snapshot builder read the shop zone and currency |
| 0093 | Lookup indexes only: `cash_session_movements` (session, document), `allocations` (source entry, target entry), `warranty_claim_events` (claim, created), `fulfillment_record_lines` (document line), `sales_work_items` (party) and `stock_cost_events (occurred_at DESC, id DESC)` for the stock movements register and an IMEI `text_pattern_ops` index for the TAC prefix lookup; drops `sales_work_lines_item_idx`, `purchase_order_lines_order_idx` and `quote_revisions_work_idx`, which repeated a unique constraint. No data, constraint or trigger change |
| 0094 | Per-shop location lock (REV-2): the 0018/0019 trigger functions take the advisory lock `(hashtext(current_schema()), hashtext('location_state'))` instead of the database-wide `740017`, the same key `locations::lock_location_state` takes, so shops no longer queue on each other's stock postings. Functions only; no table or row change |
| 0095 | Journal balance backstop (BE-1): deferred constraint trigger `journal_lines_balanced` checks at commit that each journal the transaction wrote lines for has equal debits and credits (`23514`). Existing rows are not rescanned. No `UPDATE OF` column list, so the 0092 money-scale `ALTER COLUMN TYPE` still works |
| 0096 | Shop calendar: `calendar_events` (client-made id, title and optional text, link, colour, lane person `resource_user_id`, all-day flag, `start_value`/`end_value` kept as sent, `range_start`/`range_end` instants with all-day dates at shop-zone midnight, repeat rule with `recurrence_until` (a generous upper bound on the series end from UNTIL or COUNT, `NULL` when open-ended or not safely boundable), skipped dates, reminders and guests as JSON arrays, `version`, creator, last changer, removal facts, `idempotency_key`/`request_hash` unique per author). Trigger `calendar_events_guard` refuses DELETE, any change to a removed row and changes to id, author, creation time or request key; TRUNCATE is refused. Nothing financial or stock-related reads it |
| 0097 | Calendar activity indexes only: `created_at` on parties, products and services, and a partial `audit_events (action, occurred_at)` over the actions the activity sources read. No data, constraint or trigger change |
| 0098 | `user_onboarding_marks (user_id, mark, seen_at)`: which welcome, tour and tips a person has seen, keyed `(user_id, mark)`, removed with the user, and a check on the mark's shape. Descriptive only: no money, stock or posting change |
| 0099 | Label printers: `label_printers` (brand, optional model and print width 20–120 mm, `version`, creator and last changer) and `label_printer_rolls` (width 15–120 mm, height 10–150 mm, gap 0–20 mm, `across` 1–4, a row of at most 120 mm, position; keyed by printer and size, removed with the printer). Descriptive only: nothing financial or stock-related reads it |
| 0100 | Item reference cost: `variants.reference_cost` (money above zero or null), set only by the owner and shown to every role that sells. Descriptive only: no posting, stock valuation or margin reads it |
| 0101 | Properties a shop adds itself: `custom_properties` (record kind `customer` or `catalog_item`, name 1–60 characters unique per kind ignoring case, one of ten property types fixed at creation, choices as `[{id, label}]`, position, `version`, creator and last changer) and `custom_property_values` (one JSON value per property and record id, removed with the property). Descriptive only: nothing financial or stock-related reads it |
| 0102 | Linked record properties: `custom_properties.target_kind` (`customer` or `catalog_item`, set exactly when the type is `relation`, indexed) and `relation` added to the allowed property types. A record's value is the list of linked record ids (kept in `custom_property_links` since 0109); the linked record's link back is read from the same rows, never stored. Descriptive only: nothing financial or stock-related reads a link |
| 0103 | Saved database views: `database_view_sets` holds one row per register and person (the whole ordered list of that person's views as JSON), or per register with no person for the views the owner shares with the shop; at most one personal set per person and register and one shared set per register. Holds screen arrangement only: nothing financial or stock-related reads it |
| 0104 | Custom property archive, request keys and view versions: `custom_properties.archived_at` and `archived_by_user_id` (set together), with the unique name index now over properties not archived; `idempotency_key` (1–80 characters) and `request_hash` on `custom_properties` and `label_printers`, unique per author where a key is set; `database_view_sets.version` (from 1, existing sets start at 1) for refusing a stale save. A removed property is archived and its values deleted, the audit row keeping each record's old value. It also widens the record and link-target kinds from `customer` and `catalog_item` to `supplier`, `catalog_product`, `catalog_brand`, `catalog_service` and `device`. An option's colour lives in the `options` JSON (a named Badge colour, `secondary` when absent), so it needs no column. Descriptive only: nothing financial or stock-related reads them |
| 0105 | Status, person and ID properties: the property types add `status` (each option also names its group `todo`, `in_progress` or `done` inside `options`), `person` (staff ids) and `unique_id` (a number given to every record in the order they were added, shown after `custom_properties.id_prefix`, letters and figures, at most 10; `next_number` is the next record's number); a property's type may now change, the API converting each value and clearing what does not fit. Descriptive only: nothing financial or stock-related reads them |
| 0106 | Category properties: the custom-property record kinds and linked-record target kinds gain `catalog_category`, so catalog categories carry the shop's own properties and a Linked record property may link to a category (owner approval, 15 Nov 2026). Descriptive only: no document, posting, price or stock rule reads them |
| 0107 | Empty start: `shop_settings.starts_empty` (false for every existing shop), set once when setup first completes, so a shop set up from then on opens its record registers with only the name column; `/api/auth/me` carries it as `current_business.starts_empty` (owner approval, 15 Nov 2026). Descriptive only: no document, posting, price or stock rule reads it |
| 0108 | Record stamps and shop names for built-in columns: `record_stamps (entity_type, entity_id, created_at, created_by_user_id, edited_at, edited_by_user_id)` (keyed as `audit_events` names the record; `record_kind_entity_type` maps a record kind to it), kept by an `AFTER INSERT` trigger on `audit_events` (a create sets both pairs, any later write or property-value change sets the edited pair) and backfilled from the existing history without inventing an actor (owner decisions 6 and 7, 15 Nov 2026); kept forever, never deleted with the record. `built_in_property_labels (record_kind, field, label)` holds the shop's own name for a built-in column (decision 2). An index on `audit_events` by property-value record serves a record's history. Descriptive only: no document, posting, price or stock rule reads them |
| 0109 | Linked record values in rows (owner decision 9, 15 Nov 2026): `custom_property_links (property_id, record_id, target_id, position, created_at, created_by_user_id)`, key `(property_id, record_id, target_id)`, indexed by `(property_id, target_id)` for the linked record's side. Each `relation` value's JSON list moves here in its order, each link once, and the list rows leave `custom_property_values` in the same transaction. Links go with their property; descriptive only: nothing financial or stock-related reads a link |
| 0110 | The shop's own properties on documents (DB-1, 15 Nov 2026): record and target kinds `sale`, `purchase`, `quote` and `purchase_order` on `custom_properties` and `built_in_property_labels`, and `record_kind_entity_type` maps them to `document`, `sales_work_item` and `purchase_order` so a value edit stamps the document. Values and links stay in `custom_property_values` and `custom_property_links` by the document's id, so a posted `documents` row is never written; descriptive only and never printed |
| 0111 | Field access per role (owner decisions 5 and 8, 15 Nov 2026): `custom_property_access (property_id, role, access, updated_at, updated_by_user_id)`, key `(property_id, role)`, `role` `accountant` or `cashier`, `access` `read` or `hidden`; no row means `edit`, and the owner is never limited. Removed with its property. Written only by the owner. Descriptive only: no document, posting, price or stock rule reads it |
| 0112 | Lookups and rollups (DB-1, owner decisions 11 and 18, 15 Nov 2026): `custom_properties.source` (JSON `{via, field?, aggregate?}`), with the type check adding `lookup` and `rollup` and a check that exactly those two have a source. Their values are worked out on every read and never stored, so `custom_property_values` holds none for them; money rollups read posted documents only. No formulas. Descriptive only: no document, posting, price or stock rule reads it |
| 0113 | Quote view links (owner decisions 14 and 15, 15 Nov 2026): `quote_resource_grants.recipient_email` nullable and `channel` (`email` \| `whatsapp` \| `link`, existing rows `email`), with a check that an `email` grant has a recipient and a `whatsapp` or `link` grant has `view` scope and none; the immutability trigger freezes `channel`. A view link never approves or declines |
| 0114 | Speed-up indexes (owner approval, 16 Nov 2026): stock on hand (`stock_cost_events` by location and item, sums included, accessories only), account balances (`journal_lines` by account with amounts, replacing the plain account index), delivery leases (`document_deliveries` by shop and lease end for dispatching, rendering and ready jobs), active warranty end dates, and a customer's posted documents by kind with their dates. Drops four indexes another index fully covers: `devices_variant_id_idx`, `product_trims_product_id_idx`, `subledger_entries_credit_exposure_idx` and `journal_lines_account_id_idx`. Indexes only: no row or rule changes |
| 0115 | Restaurant shop type (owner request, 2 Dec 2026): `shop_settings.business_profile` also allows `restaurant`, which can never have device tracking on (`shop_settings_restaurant_without_devices`); new `capability_table_service` switch (default off). `pos_held_carts` gains nullable `order_type` (`dine_in`, `takeaway`, `delivery`) and `table_label`, copied from held content when saved. Configuration and working state only: no posted, stock or ledger rows change |
| 0116 | Quick keys in Sell (owner away; chosen under the autonomous POS loops, 2 Dec 2026): `pos_quick_keys` holds the shop's one layout (`id` always `shop`) as `pages` JSON (`[{name, keys: [{kind, id}]}]`, `kind` `variant` or `service`), a `version` from 1 and the last changer. A save replaces the whole layout over the version it names, and each save writes a `pos_quick_keys.save` audit row. Descriptive only: nothing financial or stock-related reads it |
| 0117 | Café menu (owner decision D5, 2 Dec 2026): `catalog_categories` gains `sort_order` (the shop's menu order, 0-based; existing categories take their name order), `colour` (one of the DESIGN.md badge tones or null) and `icon` (a name from the app's menu icon list or null); `products` gains `local_name` (the name in the shop's second language, 1–200 trimmed characters or null), `station` (`none`, `bar`, `kitchen` or `counter`) and `sold_out`. Catalog description only; the sale refuses a sold-out product's items |
| 0118 | Made to order (owner decision D1, 2 Dec 2026): `variants.stock_mode` (`counted` or `made_to_order`; made to order only with `tracking_mode = 'quantity'`). Insert triggers on `stock_cost_events`, `inventory_lots`, `inventory_lot_events` and `sales_order_reservations`, and turning on lot tracking in `variant_lot_settings`, refuse a made-to-order item (23514 `variants_made_to_order_no_stock`); switching to made to order is refused while quantity or value remains at any place, a hold is active or lot tracking is on (23514 `variants_made_to_order_without_stock`). Both read the item row `FOR SHARE`, so a switch and a stock posting run one after the other. A made-to-order sale line posts revenue only, records the reference cost (0100) as its descriptive `unit_cost` and freezes `made_to_order: true` in its identity snapshot |
| Control 0010 | External sign-in: `kawave_control.identity_links` (Google subject per identity), `kawave_control.oidc_flows` (single-use sign-in flows, indexed by identity and session for the first-password proof) |
| Control 0011 | Shop access approval: `kawave_control.businesses` gains `access_status` (existing shops `approved`), hashed access code and approve link, failure lockout and approval time and route |
| Control 0012 | Account security: nullable `kawave_control.sessions.user_agent`; `kawave_control.identity_two_factor` (one authenticator factor per identity, covering every shop) |
| Control 0013 | Console accounts: `console_operators`, `console_operator_two_factor` (sealed secret, recovery hashes, lockout, a pending replacement), `console_operator_photos`, `console_sessions`, `console_setup_links`, and `console_audit` (append-only by trigger, unique idempotency key); `businesses.access_approved_via` gains `console` |
| Control 0014 | Console shop actions: `businesses.access_status` gains `declined`, with decline time, reason and re-request count (0–1), `access_info_requested_at`, `suspended_at`, `suspended_reason`, `closed_at` (only on a suspended shop), `internal` and `setup_nudged_at`; `console_shop_notes` (never deleted; a trigger lets only `pinned` change) |
| Control 0015 | Console people actions: `lifecycle_caps` purpose gains `email_change`; no new table |
| Control 0016 | Plans and limits: `console_plans`, `business_plans` (plan and optional trial end), `business_allowances` (extra for one limit, optional end); seeds `Unlimited` for every existing shop and `Starter` (3 people, 1 owner, 1 location) as the default for new shops |
| Control 0017 | Console overview: `console_daily_totals` (sign-ups, active shops, active people; internal shops left out), operator `notify_*` choices (new shop, long wait and failed email on, daily summary off), `console_notices` (each alert sent once, rows kept 90 days) and `console_audit` time and target indexes |
| Control 0018 | Nullable `email_outbox.business_id` and its index: which shop a queued email is about, so each shop has its own share of the staff notice budget and the Console shows each shop's use; routing metadata only |
| Control 0019 | Console settings: `console_settings` (one row: sign-up switches, approval, allowed countries, blocked email domains, maintenance window, version), `console_announcements` (never deleted; ended instead) and `console_announcement_dismissals`; `businesses.access_approved_via` gains `automatic` |
| Control 0020 | Console support: `support_requests` (never deleted; marked done) and `shop_exports` (one row per records download: tables, rows, size) |
| Control 0021 | Scan to fill: `product_lookup_answers` (one row per source per retail barcode or TAC: public product facts or NULL for a miss, facts layout, expiry; 30 days found, 7 missed; no shop or person data) |
| Control 0022 | No country default (O17): drops the `'Asia/Qatar'` default on `console_operators.time_zone`; every insert names the zone (the `khanect-console` command uses UTC, an invitation the inviter's zone). No row changes |

0018 departs from the [CON-7 contract](specs/platform.md#data-model), which planned no control migration for that phase: it adds one column to the email outbox for the per-shop staff notice share (EMAIL-1) and adds no table.

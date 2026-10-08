# Invoice and quotation redesign plan

Started 8 October 2026. Execution reference for redesigning how staff create, find and act on sales invoices and quotations. Detailed rules stay in [DESIGN.md](../../DESIGN.md), [policies](../policies.md) and [API](../api.md); this plan records decisions, phases and progress.

## Why

The research below found that Kawave has no invoice editor (an invoice only exists once a POS cart posts), quotations are hidden as a "Document type" inside Sales planning, the quote draft is one card per line with no total or preview, the quote detail page stacks up to eight panels with no clear next action, quotes have no URL, and the invoice list has no payment state.

## Reference study (behaviour only)

| Source | Revision studied | What we adopt |
| --- | --- | --- |
| [Meteroid](https://github.com/meteroid-oss/meteroid) | `2fda46cdc8a16668b15356e60f2a986034cdd352` | Separate Invoices and Quotes navigation; full-page create routes; split editor (form left, live paper preview right); detail page with summary column beside the document; one Actions menu whose unavailable items stay visible with a reason; separate document-status and payment-status badges; one primary action per lifecycle state; guarded finalize/convert dialogs naming the consequence. |
| [Midday](https://github.com/midday-ai/midday) | `e5f45ed0d49cdb34576373623c4579b72daa74c1` | Debounced autosave with a Saving/Saved indicator; customer combobox with inline create; search-to-add line items with live totals; URL-held filters; success state with next actions. |
| [Twenty](https://github.com/twentyhq/twenty) | local checkout under `~/Documents/OpenSRC/Twenty` | Inline relation create that returns to the record; summary header plus footer/menu actions; filter chips and contextual empty states. |

All three are AGPL or mixed-licence. Implementation is independent: no code, styles or assets are copied.

## Owner decisions (8 October 2026)

1. Scope: frontend and backend together.
2. Sidebar Sales section: **Invoices · Quotes · Warranties**. `/sales` and `/sales-planning` redirect.
3. Invoice drafts are server-saved. Owner and accountant see every open draft; a cashier sees and edits only drafts they created.
4. Customers may **decline** a pending quotation from their link, with an optional reason. Staff see the decline and can revise.
5. Direct invoices gain an optional **customer reference (PO)** and **customer-visible notes**, frozen into the posted invoice and shown on the PDF. Memo stays internal.
6. The Quotes list shows **all types** by default (quotations, sales orders, held carts) with a Type filter.
7. The POS "New sale" overlay stays as the fast walk-in counter flow.

## Target experience

- **Invoices** (`/invoices`): register with Invoices / Drafts / Returns tabs, URL-held search and filters, document and payment badges, due date and outstanding amount. Primary action "New invoice"; "New counter sale" stays reachable.
- **Invoice editor** (`/invoices/new`, `/invoices/drafts/$draftId`): customer combobox, scan/search-to-add line table, live totals, reference and notes, live draft paper preview, autosave. "Review invoice" opens a guided sheet (payment and date → review → post). Posting stays the existing atomic `POST /api/sales`.
- **Quotes** (`/quotes`, `/quotes/new`, `/quotes/$workId`): the same editor shape for drafts with autosave on the existing sales-work API; non-draft records show a summary column beside the frozen quotation paper, one primary action per state and an Actions menu. "Convert to invoice" replaces the inline fulfillment card with a guided sheet.
- **Invoice detail**: the header owns the invoice number, document and payment badges, one Print / PDF dialog and one Actions menu; due date and terms are shown; duplicates removed.
- **Customer quote page**: shows frozen business identity; adds Decline.

Posted documents stay immutable. Drafts carry no authority: every posting is fully revalidated by the server.

## Backend design

Tenant migrations reserved: **0075** invoice drafts, **0076** quote decline, **0077** sale presentation (reference and notes). Record them in [the migration registry](../specs/upgrade-migration-registry.md). Managed tenants need the migrate CLI before the frontend uses them.

### B1. Invoice register payment state (no migration)

`ledger.rs::list_documents_page` gains per-row `outstanding_amount`, `due_on`, `payment_state` (`paid | partially_paid | unpaid | overdue | not_applicable`), `reversed` and `has_returns`; `DocumentPage` gains `business_date`. A pure `derive_payment_state` holds the rules. Reversed sales are `not_applicable` even though reversal zeroes their open amount. "Paid" means the receivable is settled (receipts, deposits, credit notes, returns, trade-in offset), not proof of cash. Cashiers already see these receivable facts.

### B2. Invoice drafts (0075)

A new `invoice_drafts` table rather than `sales_work` held carts: autosave must accept incomplete lines, must not take catalog locks or write an audit row per save, needs discount/reference/notes, and needs a direct posting path. Content is syntax-validated JSON only (`deny_unknown_fields`, no period, settlements, dates, promotion tokens or override reasons). Status `open | consumed | discarded`, `version` CAS, soft discard, guard trigger (no delete, terminal states immutable). Routes `GET /api/invoice-drafts/page`, `POST`, `GET/PUT/DELETE /api/invoice-drafts/{id}`. `POST /api/sales` accepts optional top-level `draft_id` + `draft_version` (stripped before `SaleRequest` so existing idempotency hashes do not change); the draft row is locked first and consumed in the same transaction as the posting; failures leave it open; replays return the same document.

### B3. Quote decline (0076)

Revision state gains `declined`; `protect_quote_revision_snapshot()` allows pending → declined; immutable `quote_decline_receipts`. `POST /api/public/businesses/{business}/quotes/{id}/decline` mirrors customer approval (approve-scope grant, idempotency, version and snapshot binding). Work item stays `issued`; staff revision view carries the decline; `revise_quote` accepts declined revisions. The customer view does not echo the reason.

### B4. Sale presentation (0077)

`document_issue_presentations` (customer reference ≤200, notes ≤2000), inserted during sale posting before the deferred issue snapshot seal; `build_document_render_snapshot` appends a `presentation` object only when present; `RenderDocument.presentation` is optional so existing fixture digests stay unchanged; delivery facts show "Customer reference" and "Notes". New `SaleRequest` fields use `skip_serializing_if` and a golden test proves unchanged hashes. Rejected for sales-order fulfillment (the accepted offer already carries the reference).

Public quote branding needs no backend change: frozen business name and contacts are already in the snapshot. Shop logo storage is deferred.

## Frontend design

- Fix `isPublicEntry` first so staff `/quotes/*` routes keep the shell while `/quotes/{business}/{quote}` stays public.
- New folders: `features/quotes/`, `features/invoices/`, `features/sales-documents/` (shared editor parts).
- Shared parts: `DocumentEditorLayout` (split from 1280px, Edit/Preview tabs below), `LineItemsTable`, `ItemSearchField` (IMEI/serial, barcode, autocomplete), `CustomerCombobox` (shadcn Combobox + `QuickPartySheet` inline create), `DocumentTotals`, `PaperPreview` + `DraftDocumentPaper` (paper sub-components extracted from `CustomerInvoice` with identical output), `AutosaveIndicator` + `useAutosave` (wrapping the existing `lib/draft-save.ts` coordinator), leave guard, `DocumentActionsMenu` with visible disabled reasons, document/payment/quote badges.
- Sell logic is extracted incrementally (pure line/command helpers, item lookup, totals, posting hook) with `sell-workspace.test.tsx` passing unchanged at each step.
- DESIGN.md amendments: Sales navigation and dock, Document editor page family, Invoices and Quotes sections, Combobox inactive-option rule, Invoice detail header/actions/print, new repeated patterns.

## Phases

| Phase | Lane | Content | Gate |
| --- | --- | --- | --- |
| B1 | backend | Register payment state | backend lane + live paging tests |
| B2 | backend | Invoice drafts + draft-linked posting | live draft tests |
| B3 | backend | Quote decline | live quote tests |
| B4 | backend | Sale reference and notes | live sale/snapshot tests, digest unchanged |
| F0 | frontend | Public-route fix, Sell extraction, planning split, shared components, Combobox | `verify-local.sh` + Sell suite unchanged |
| F1 | frontend | Routes, redirects, navigation, links, DESIGN amendments | `verify-local.sh` + browser |
| F2 | frontend | Quote editor, detail, lifecycle actions, convert sheet | `verify-local.sh` + browser |
| F3 | frontend | Invoice detail cleanup | `verify-local.sh` + print check |
| F4 | frontend | Invoice register | `verify-local.sh` |
| F5 | frontend | Invoice editor and review/post sheet | `verify-local.sh` + browser |
| F6 | both | Wire B1–B4 into the UI: drafts tab and autosave, payment columns, reference/notes, public decline | `verify-local.sh full` + browser |

Backend phases B1–B4 and frontend phases F0–F5 are independent and may run in parallel.

## Progress

| Phase | State | Evidence |
| --- | --- | --- |
| Research and plan | Done | This document |
| B1 | Done 8 Oct | `49fe67a`: register rows carry `outstanding_amount`, `due_on`, `payment_state`, `reversed`, `has_returns`; page carries `business_date`. Unit test + `live_tests_document_paging::document_register_reports_live_payment_state`. |
| B2 | Done 8 Oct | `48a3d79`, migration 0075: `/api/invoice-drafts` CRUD, draft-linked `POST /api/sales` consumed in the posting transaction. `live_tests_invoice_drafts` (2), golden idempotency-hash test. Deviation: stored `line_count`/`estimated_gross` columns. |
| B3 | Done 8 Oct | `d6da3e8`, migration 0076: public decline, revision state `declined`, staff `decline` facts, `SalesWorkSummary.quote_state`, revise from declined. Live quote-approval decline test. Deviation: receipts also store `recipient_email`. |
| B4 | Done 8 Oct | `b4bab66`, migration 0077: `customer_reference`/`customer_notes` on sales, frozen as `render_document.presentation`, shown on the Detailed PDF (Simple receipt still hides references). Fixture digests unchanged. Full ignored suite 258/259; the failure is the renderer-dependent `chrome_renders_real_pdf` (no renderer configured locally). |
| F0 | Done 8 Oct | 13 commits `beeb63b`…`ce2afa3`: public-route fix; Sell pure/lookup/totals/posting extraction (Sell suite unchanged, 59/59); planning split into `features/quotes/` + draft-view Add customer fix; badges, Actions menu, autosave/leave guard, editor layout, paper parts (innerHTML identical on 13 fixtures), line table, totals, Combobox, CustomerCombobox, ItemSearchField. `verify-local.sh` passed (1093 tests); no browser check yet. |
| F1 | Done 8 Oct | `/invoices` (URL-held tab/q/date/returnFor) and `/quotes`, `/quotes/new`, `/quotes/$workId`; `/sales` and `/sales-planning` redirect (history replaced, `?original=` → `?returnFor=`); Sales sidebar/dock Invoices · Quotes · Warranties, dock hidden on quote subpages, dock + is a New sale / New quote menu; route tests with the real route tree (redirects, public `/quotes/{business}/{quote}` signed out). `verify-local.sh` passed (1101 frontend tests). |
| F2 | Done 8 Oct | QuotesPage (URL filters, row links), QuoteEditorPage (DocumentEditorLayout, CustomerCombobox inline create, ItemSearchField, customer-aware repricing, create on first complete change, expected-version autosave, conflict review, leave guard), QuoteRecordPage (summary column + frozen revision paper, one primary action, Actions menu), pure `quote-lifecycle.ts`, ConvertToInvoiceSheet, Hold stock sheet. `verify-local.sh` passed (1126 frontend tests). Browser on an isolated runtime (55240/18140/15240, sample data) at 1440 and 390 px: list, new quote with customer and 2 device lines, autosave, detailed issue, staff acceptance, convert to invoice (posted result), `/sales?original=` redirect into the return. Not checked: dark mode, RTL, conflict review and PDF/email delivery in the browser. |
| F3 | Done 8 Oct | Sale detail moved to `features/invoices/invoice-detail.tsx`: header h1 + document/current-payment badges, one Print / PDF dialog (print and verified PDF share style/paper; `use-document-pdf-download.ts` keeps retained-command semantics), one Actions menu with visible reasons (`invoice-actions.ts`, routes in `invoice-links.ts`), due date/terms facts, summary column beside print-hidden paper from 1280px, duplicate Start return removed, `EmailDocumentDialog` + `DeliveryHistory` for sales only. `verify-local.sh` passed; browser check on an isolated sandbox (55240/18140/15240) at 1440, 1024 and 390 px including the Print / PDF dialog. Verified-PDF download and physical print not exercised. |
| F4 | Done 8 Oct | `InvoicesPage` (`features/invoices/invoices-page.tsx`): shared `RecordsTable` over `/api/documents/page` with Load more; Invoice/Customer/Date/Due/Status (Posted/Reversed, Has returns)/Payment/Outstanding/Total and a row Actions menu (`DocumentActionsMenu trigger="row"`: View or print, Start return with reversed reason, View customer); URL-held `q`/`tab`/`date`/`payment` (client-side over loaded rows with scope wording; no aggregates); tabs from one config list; after merging F5 the Drafts tab (`tab=drafts`) renders F5's `InvoiceDraftsList` through the same tab list and `RegisterTabContent` switch; New invoice links `/invoices/new` via `invoice-links.ts`, New counter sale in More invoice actions. Quick-look receipt retired; the return moved unchanged to `sale-return-sheet.tsx` (`returnFor`). `verify-local.sh` passed (1204 + 59 frontend tests). Browser on an isolated runtime (55250/18150/15250, sample data with transactions) at 1440 and 390 px: badges, outstanding, due, Overdue filter scope, row Start return opening the sheet with focus and closing back to the register, Returns empty state, no page overflow at 390. Not checked: dark mode, RTL, reversed/returned rows with real data (component tests only). |
| F5 (+ F6 drafts, reference/notes) | Done 8 Oct | `/invoices/new` and `/invoices/drafts/$draftId`: `InvoiceEditorPage` (DocumentEditorLayout, CustomerCombobox, ItemSearchField, POS cart price rules, `useSaleTotals`, warranty, reference/notes/internal memo, draft paper), first-discrete-change create then expected-version autosave, conflict review, closed-draft state, reload hydration keeping unsellable lines as needing attention; `InvoiceReviewSheet` (period, transaction date, settlement, credit override → review → post via `useSalePosting` with `draft_id`/`draft_version` + reference/notes, identical retry); Drafts tab (`InvoiceDraftsList`, mounted with `tab=drafts`); Sales dock menu New sale · New invoice · New quote; Detailed customer paper prints frozen reference and notes (absent → identical markup). Browser on an isolated runtime (55260/18160/15260, sample data, migrations 0075–0077 applied) at 1440 and 375 px: IMEI scan + barcode add, reference/notes, autosave and reload, review → post on account and (phone) with cash, invoice detail shows reference/notes, Drafts tab list and discard. |
| R2-BA | Done 8 Oct | `d85b43b` (backend), `642b456` (frontend `lib` types/API only), migrations 0078–0079: `PATCH /api/settings/documents` (owner/accountant, `configuration_version` CAS, audit), invoice/quote number prefixes for new `sale` documents and `quotation` work items only (null keeps `KW-SI-`/`QT-`), immutable PNG/JPEG/WebP logo assets (`POST/DELETE/GET /api/settings/logo`, `GET /api/business-logos/{id}`), `issuer_presentation` frozen into new sale snapshots and quote revisions (fixture digests unchanged), public `GET …/quotes/{id}/logo`, PDFs with logo/payment details/return policy/footer and the frozen Simple-receipt reference flag. `scripts/ci-checks.sh backend` passed (305 unit tests); `live_tests_document_settings` (3) passed; full ignored suite 261/263, the two failures being the renderer-dependent `chrome_renders_real_pdf` and `chrome_renders_issuer_presentation_pdf` without a configured renderer, both of which passed with `KHANECT_DOCUMENT_RENDERER_EXECUTABLE` set to local Chrome. Frontend `typecheck` passed. Deviations: optional `issuer_presentation` type fields also added to `lib/render-document.ts` and `lib/quote-approval.ts`; the template/paper defaults are also editable via the new endpoint. |
| R2-BC | Done 8 Oct | `a0eba62` (backend), `415a602` (frontend `lib` types/API only), migration 0081: optional `payment_terms_days` or `due_on` on `POST /api/sales` for any staff (customer invoices only; walk-in, supplier-only and accepted-order fulfillment rejected), immutable `document_payment_terms_overrides`, receivable provenance `invoice_override`, frozen render terms even when paid, audit `sale.payment_terms_override`; per-line `discount_amount`/`discount_percent` for any staff (percent → money half-away at 2 dp, > 0 and ≤ line amount, no reason, audit `sale.line_discounts`) that replace automatic promotions for the whole invoice and combine with the document discount (largest remainder over post-line-discount amounts); revenue at gross with the total in `contra_revenue_discounts`; frozen `line_discount_amount`/`line_discount_percent` on render lines and "Line discount QAR …" on PDFs; promotion preview `promotions_applied`/`promotions_replaced_by`; draft content terms/discount fields; `variant_id` filter on `/api/devices` and `/api/devices/page` (index `devices (variant_id, status, id)`). Default sales keep the golden hash and 0079 builder output (live comparison). `scripts/ci-checks.sh backend` passed (315 unit tests); full ignored suite 266/266 with `KHANECT_DOCUMENT_RENDERER_EXECUTABLE` set to local Chrome, including `live_tests_invoice_terms_discounts` (2) and `chrome_renders_line_discount_pdf`. Frontend `typecheck`, `lint` and `vp fmt --check` passed. Deviations: the override row is stored for any customer invoice (also fully paid) so its frozen terms show the agreed due date; preview flags are optional in the TS type so existing mocks stay valid; if 0080 also replaces the render builder, whichever lane merges second must fold the other's changes into its copy. |
| F6 (part) | Done 8 Oct | Public quote decline (optional reason, retained anonymous command, 404/409 handling, terminal Declined), frozen business identity branding, staff Declined badge/summary and Revise as primary for owner/accountant (`quote-lifecycle.ts`), product-named item suggestions, Qatar-time expiry in issue/send dialogs. Component and unit tests only: no approval-link token is obtainable without email delivery, so the customer decline flow was not exercised in a browser. |
| R2-BB | Done 8 Oct (backend + `lib/api.ts`/`lib/types.ts`, no UI) | Migration 0080: `GET /api/documents/sales-summary` and `payment_state=open\|overdue\|paid` on `/api/documents/page` (SQL before paging, register rules); `GET /api/documents/{id}/activity` and `GET /api/sales-work/{id}/activity`; `POST/GET /api/documents/{id}/reminders` (`reminder` delivery purpose, PDF attached by the worker, one per invoice/recipient/hour, guard suppresses paid/outdated); `POST/GET /api/documents/{id}/share-links`, `…/{link}/revoke`, public `GET /api/public/businesses/{b}/invoices/{id}` and `…/pdf` (hashed fragment tokens, uniform `404 invoice_link_unavailable`, private headers, view/download counters). Live tests `live_tests_invoice_followup` (3) on disposable PostgreSQL plus non-DB route/header and unit tests. Synthetic renderer bytes only: no real PDF rendering or mailbox delivery. Deviations: replay of a share-link create returns `url: null` (secret never stored); the summary ignores `search`; quotes have no `viewed` event (not recorded). |
| R2-FS | Done 8 Oct | Settings › Invoices & quotes (`section=documents`): logo upload/replace/remove with client type/size pre-check, defaults, payment details, receipt text and flag, numbering prefixes with live examples, PDF style/paper (Business profile in Settings now points here; onboarding keeps its selects); one versioned Save of changed fields with conflict review; owner/accountant edit, others view. New invoices start with the default notes; Issue prefills Valid until (end of the Qatar day after the configured validity) and Offered terms; Send preselects the default paper; editors' Actions offer Invoice & quote settings over the editor (`SettingsDialogContext`). Papers draw the frozen logo/payment details/return policy/footer for issued invoices and revisions and the current settings for drafts (`CustomerInvoice` unchanged without `issuer_presentation`); Simple receipt honours the frozen reference/notes flag; the customer quote page loads the frozen logo with the link token. Item search closes on a choice without label fill or an empty popup. `verify-local.sh` passed (1289 + 59 frontend tests). Browser on an isolated runtime (55290/18190/15290, sample data with transactions) at 1440 and 390 px: settings saved, PNG logo uploaded, new invoice prefill and branded draft paper, posted `INV-00000006` with the frozen logo, payment details, footer and Simple-receipt reference/notes in detail and Print / PDF, `QUO-000001` issue dialog prefilled (10 days → 18 Oct 23:59, default terms) and frozen revision paper, Settings opened from the quote editor's Actions. Not exercised in a browser: the customer quote page logo (no approval-link token without email delivery; component tests only), the empty-popup report (not reproduced; fixed defensively), PDFs. |
| R2-FF | Done 8 Oct | Public invoice URLs moved to `/i/{business}/{invoice}#token=` (backend URL builder, unit and live test, API doc) so they no longer collide with `/invoices/drafts/{id}`; `isPublicEntry` admits exactly `/i/{b}/{i}`. Public invoice page (`public-invoice-page.tsx`: fragment token removed from history and kept in memory, frozen `CustomerInvoice` paper, live payment status as of the business date, Download PDF with the bearer token, browser print, expiry note, uniform unavailable state). Invoices register: server `payment_state` filter (exact paging; the loaded-rows scope wording and ToggleGroup are gone) set by Open / Overdue / Paid summary cards (`InvoiceSummaryCards`, named Button `summary-card` variant) following the date filter and failing independently. Invoice detail: Activity (`ActivityTimeline`, newest first), Send reminder (retained command, refusal handling) and Share link (create once, Copy, WhatsApp, replay without address, confirmed Revoke) in Actions; quote records show sales-work activity. `scripts/ci-checks.sh backend` and `live_tests_invoice_followup` (3) passed; `verify-local.sh` passed after merging main `a151b16` (1321 + 59 frontend tests, 314 backend unit tests; the first run hit a parallel-load flake in `purchases-workspace.test.tsx` that passed alone and on rerun). Browser on an isolated runtime (55300/18200/15300, `KHANECT_PUBLIC_APP_URL=http://127.0.0.1:15300`, sample data with transactions) at 1440 and 390 px: cards and Open filter (`aria-pressed`, no page overflow), activity on invoice and issued quote, reminder queued then `reminder_too_soon` on a second send, share link created (URL `/i/…`, WhatsApp link), public page opened signed in another tab with the fragment stripped and status/paper shown, PDF request answered 503 (no renderer configured) with the explanation, revoke then reload showed Invoice link unavailable. Not exercised: an actual PDF download (no local renderer), mailbox delivery, dark/RTL review beyond the default dark theme. Deviations: the cards replace the payment ToggleGroup; the public paper omits the frozen logo (staff-only asset route, no public invoice logo route) and shows one derived “Amount received” row because settlement detail is not public; 80 mm business defaults print on A4 in the customer's browser. Observation: the public PDF route counted a download although it answered 503. |

## Round 2 (refinement, started 8 October 2026)

Owner feedback after trying round 1: it works but is not refined; some UI and features are missing; the scanner reported "blocked" and an error; Settings has nothing for invoices and quotes.

### Diagnosis

- "Camera access was blocked" is the Claude app's embedded browser denying camera access to every page; in Chrome/Safari the camera needs site permission (and macOS Privacy & Security → Camera for the browser). The message gave no guidance or retry.
- Scanning a serialized model's box barcode in the editors showed a POS-only message ("Use the Device tab…"). The editors need a unit picker for that model instead.
- In the editors a camera scan only filled the field (no lookup), and an inline `onScan` restarted the camera on every parent render.
- Typed or keyboard-wedge IMEI/barcode entry works.

### Owner decisions (round 2)

1. New **Invoices & quotes** settings: defaults (quote validity days, default invoice notes, default quote terms, payment/bank details printed on invoices, default PDF style and paper), **numbering** prefixes for new invoices and quotes (existing numbers never change), **logo** upload used on previews, PDFs and the customer quote page, and **receipt options** (show reference/notes on the simple receipt, footer message, return-policy text).
2. Features: duplicate invoice/quote into a new draft, "new invoice/quote for this customer", send/record payment right after posting, an **activity timeline** and **payment reminder** emails, **summary cards** (Open / Overdue / Paid server totals acting as filters), and a **public invoice link** with PDF download.
3. Editor: payment terms / due date visible and editable by **any staff** (recorded as an invoice override), **per-line discounts** by **any staff** that, like the manual discount, **replace automatic promotions** (never stack), keyboard shortcuts, and better empty/first-run states.

### Round 2 lanes

| Lane | Content | Depends on |
| --- | --- | --- |
| R2-S | Scanner fixes (camera guidance/retry, stable handler, scan-then-lookup, serialized-model unit picker) | — |
| R2-BA | Backend settings (0078), numbering prefixes, logo storage (0079), frozen payment details/footer/logo in issue snapshots and PDFs | — |
| R2-BB | Backend summary totals, activity timeline, reminder emails, public invoice links (0080) | — |
| R2-FQ | Frontend quick wins: duplicate, customer-page entry points, post-success actions, shortcuts, empty states | — |
| R2-BC | Backend due-date/terms override and line discounts on sales (0081) | R2-BA |
| R2-FS | Invoices & quotes settings UI | R2-BA |
| R2-FF | Summary cards, activity, reminders, public invoice page UI | R2-BB |
| R2-FE | Editor due date/terms and line discounts | R2-BC |

R2-FQ (frontend only, existing APIs): Duplicate as new invoice / Duplicate draft / Duplicate quote (device lines never copied), New invoice and New quote in an active customer's profile menu, View / Print / Email / Record payment after posting (invoice review and Convert to invoice), editor shortcuts (`/`, Ctrl/⌘+K, Ctrl/⌘+Enter, Ctrl/⌘+S, Escape) with a desktop help popover, and first-run empty states. Rules live in [DESIGN.md](../../DESIGN.md) Invoices, Quotes and Parties. Copied prices rely on draft rehydration for confirmation; quote duplicates keep captured prices and are rechecked at issue/acceptance.

## Deferred

Full versus partial return state; draft retention/purge; shop logo; staff alerts for declined quotes; customer reference in register search; recurring or scheduled invoices.

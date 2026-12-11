# Documents

Governs: the immutable public document contract (`RenderDocument` v1), its digest, sealing, numbering and the Simple/Detailed visibility policy.
Implemented in: `backend/src/domain/document_snapshot.rs`, `backend/src/domain/ledger.rs` (`DocumentView`), `backend/src/domain/document_appearance.rs`, `backend/src/document_delivery/render_v2.rs`, migrations 0049–0052, 0069, 0073, 0077–0079, 0081, 0136; `frontend/src/lib/render-document.ts`, `frontend/src/features/documents/customer-invoice.tsx`
Related: [parties](parties.md), [transaction dates](transaction-dates.md), [document delivery](document-delivery.md), [quotes](quotes.md), [payments and credits](payments-credits.md), [architecture](../architecture.md)

## Role of RenderDocument

- Every posted document has one immutable, cost-free set of public facts: `RenderDocument`, `contract_version: 1`.
- Staff document responses (`DocumentView`) carry `render_document` and `render_document_sha256`. `DocumentView` itself stays staff-only (journal, unit costs). Never serialize it to a public route.
- `RenderDocument` is safe for customer rendering. It contains no unit costs, journal lines, internal memo, pricing reasons, live balances, permissions, delivery state or Simple/Detailed choice. The document's own look (0136) is the one presentation choice it carries: it is frozen at post or issue like any other fact.
- Live facts (residual AR, settlement state, capabilities, delivery state, artifact identity) belong in separate live responses, never in the snapshot.
- Renderers (browser and PDF) display recorded strings. They never multiply quantity × price, round, allocate missing legacy discounts, rerun promotions or read current business/party profiles.

## Shape

Field order below is the serde order used for the digest. `?` members are omitted when absent.

```ts
type DocumentIdentity = {
  entity_type?: 'person' | 'company'          // 0071; omitted when unknown
  name: string | null; address: string | null
  phone: string | null; email: string | null
  legal_name?: string; contact_name?: string   // 0070
}
type RenderDocument = {
  contract_version: 1
  document_id: string; document_type: string; document_number: string
  snapshot_version: number                     // 1 = recorded at issue; 0 = legacy unknown
  identity_provenance: 'recorded_at_issue' | 'legacy_unknown'
  issuer: DocumentIdentity
  party_id: string | null
  customer: DocumentIdentity | null            // null = walk-in or no party
  currency: string                             // the shop's ISO 4217 code at issue ('QAR' for existing shops)
  issued_at: string | null                     // actual issue/posting instant
  tax_status: string                           // tax_treatment, 'not_configured' or 'legacy_unknown'
  tax_applied: boolean                         // false in the current non-tax scope
  lines: Array<{
    line_no: number; line_kind: string
    quantity: string; unit_price: string
    gross_amount: string
    net_amount: string | null                  // null = no recorded entitlement (not zero)
    identity: {
      recorded_at_posting: boolean
      brand, product_name, variant_name, sku, service_name,
      base_unit_name, base_unit_symbol, pack_name, pack_symbol,
      transaction_quantity, transaction_unit_price: string | null
      imeis: string[]; serial: string | null
    }
    line_discount_amount?: string              // 0081; included in net_amount
    line_discount_percent?: string             // 0081; only when entered as a percent
    options?: Array<{ group: string; name: string; price: string }>  // 0119; only on a line with options
  }>
  amounts: { subtotal: string; discount: string; tax: string; total: string }
  original_on_account: string                  // original signed AR/AP; never current residual
  terms: { payment_terms_days: number | null; due_on: string | null; provenance: string }
  references: { originating_document_id: string | null; linked_document_id: string | null }
  accepted_offer?: {                           // 0069; accepted-quote fulfillment only
    business_id: string; quote_id: string; revision_id: string; snapshot_hash: string
    offered_terms: string | null; customer_reference: string | null
    payment_terms_days: number | null }
  transaction_date?: string                    // 0073; YYYY-MM-DD
  transaction_date_source?: 'explicit' | 'server_today'   // 0073
  presentation?: {                             // 0077; direct sales only
    customer_reference: string | null; customer_notes: string | null }
  issuer_presentation?: {                      // 0079; sales and quote revisions
    logo?: { asset_id: string; sha256: string
             mime: 'image/png' | 'image/jpeg' | 'image/webp'; width?: number; height?: number }
    payment_details?: string; footer_text?: string; return_policy?: string
    receipt_shows_reference_notes?: true       // sales only; omitted when false
  }
  service?: {                                  // 0120; table-service sales only
    order_number: number                       // 1, 2, 3… per business date
    order_type: 'dine_in' | 'takeaway' | 'delivery'
    table_label: string | null; guests: number | null }
}
```

- Money is an exact decimal string at the document currency's minor units (2 for QAR, 3 for KWD, 0 for JPY). A document's currency always equals the shop currency (`documents_currency_guard`). Quantities have scale ≤ 4.
- `amounts.discount` is the single document discount total (line discounts included). For returns, `total` is recorded refund settlements plus the absolute original AR/AP credit.
- `terms.provenance` values: `captured_at_posting`, `legacy_unknown`, `accepted_quote_revision`, `invoice_override`, `recorded_at_quote_issue` (quote documents, whose terms were recorded when the revision was issued), or `not_applicable` when no AR/AP entry exists.
- The frontend type in `frontend/src/lib/render-document.ts` mirrors this. It reads optional members as `?: … | null` for old responses.

## Identity capture

- `capture_issue_identity` runs right after the document header insert, inside the posting transaction. It reads current settings and party once.
- Issuer: `shop_name` plus business address/phone/email from settings (blank becomes null).
- Customer: from the saved party. Captured and never-captured fields are listed in [parties](parties.md#document-snapshot-capture).
- Accepted-quote fulfillment uses `capture_issue_identity_with_override`. The quoted issuer/customer identity, `party_id`, tax status and `accepted_offer` are copied from the verified accepted revision; the party is not reread. Direct sale requests cannot supply an override.
- Legacy documents (no snapshot row) have `snapshot_version: 0` and `identity_provenance: 'legacy_unknown'` with null identity. A version 0 snapshot cannot support a claim of original issuer/customer identity. Any staff fallback to current profiles must be labelled and never persisted.

## Digest

- `render_document_sha256(&RenderDocument)` is SHA-256 over `serde_json` bytes of the typed struct, in declared field order. Hashing a frontend object with arbitrary key order is not equivalent; always use the server digest.
- The digest does not include the business ID. Artifact and cache identities bind the authorized business ID separately.
- Fixture: `backend/src/domain/fixtures/render_document_v1.json` with digest `dc3e959b2f02d7e7dbe60cbdde11641d576e61602ecfd0932c4792ebc699f801` (`render_document_v1.sha256`). Test `canonical_v1_checksum_fixture_is_stable` gates it. `render_document_v1_transaction_date.json` covers the dated variant.
- Compatibility rule: every extension after the base shape is serde-defaulted and omitted when absent. Documents without the new fact keep byte-identical JSON and digests. New members are only appended; existing order never changes.

## Sealing and storage

| Migration | Effect |
| --- | --- |
| 0049 | `document_issue_snapshots` (header identity), `document_render_snapshots` (sealed JSON), `document_event_outbox`, `document_number_series`. A deferred constraint trigger builds and seals the render JSON after lines, pricing, settlements and subledger writes; failure aborts the whole posting. The snapshot, render and outbox tables reject UPDATE, DELETE and TRUNCATE. |
| 0050 | Append-only audit with preserved actor ID/name/role. |
| 0051 | Seals document lines once the render snapshot exists. |
| 0052 | Rejects statement-level TRUNCATE of document lines. |
| 0069 | Nullable `accepted_offer` header column; builder appends `accepted_offer`. |
| 0073 | Builder appends `transaction_date` / `transaction_date_source`. |
| 0077 | `document_issue_presentations` (immutable; insert only for an issued, unsealed sale); builder appends `presentation`. |
| 0078 | `invoice_number_prefix`, `quote_number_prefix` settings. |
| 0079 | `business_logo_assets` (immutable) and `document_issue_snapshots.issuer_presentation`; builder appends `issuer_presentation`. |
| 0081 | `document_payment_terms_overrides` (immutable); builder reads overrides and line discounts. |
| 0084 | `document_corrections` and `document_render_revisions` (both immutable); the loader returns the newest revision. |
| 0120 | `document_issue_service_facts` (immutable; insert only for an issued, unsealed sale) and per-date `service_order_counters`; builder appends `service`. The PDF and the browser paper print an Order section on every template only when it is present. |
| 0136 | `document_issue_appearances` (immutable; insert only for an issued, unsealed sale); builder appends `title` and `appearance`. Template version 2 draws documents that carry a look. |

- Each builder migration replaces `build_document_render_snapshot` with the previous builder plus one trailing optional member.
- `load_render_document(tx, document_id)` is a pure read: stored `render_document`, or the builder for unsealed/legacy rows. GET never backfills.
- The loader takes the trusted schema-pinned transaction. No request input selects the business or schema.
- The seal enqueues one `document.issued` outbox event (document ID, snapshot version, contract version). It is durable internal work, not permission to send email. No consumer reads it yet; it is reserved for future delivery work and is kept at one small row per issued document.
- Triggers protect against ordinary SQL. Table owners, superusers and migration roles can still disable them; this is not cryptographic tamper evidence.

## Extensions

### Accepted offer (0069)

- Present only on sales posted from an accepted quote. Binds business, quote, revision, offer `snapshot_hash`, offered terms text, customer reference and agreed term days.
- No quote ID is used as `references.originating_document_id`.
- Terms: `payment_terms_days` from the offer; `due_on` from the receivable entry; provenance `accepted_quote_revision`. Unknown agreed days stay unknown; there is no fallback to current party terms. A fully paid invoice still shows the agreed days.

### Transaction date (0073)

- `transaction_date` is the frozen shop business date (shop time zone) of the economic event; `issued_at` stays the actual posting instant. One is never derived from the other.
- Deserialization rejects anything but strict calendar `YYYY-MM-DD`. Sources: `explicit` (entered by staff) or `server_today` (server date in the shop's zone at posting).
- Both fields are absent on legacy (version 0) snapshots, old sealed headers without a recorded date, and all quote snapshots. A fulfilled invoice records its own date, never the quote's.
- Live `DocumentView` fallbacks (`COALESCE(transaction_date, posted_at in the shop's zone)` with source `legacy_recorded`) are never written into `RenderDocument`. Rules for choosing dates: [transaction dates](transaction-dates.md).
- Display: "Date" (the transaction date) is shown separately from "Saved at". Missing dates show as unavailable; no midnight timestamps are invented.

### Sale presentation (0077)

- `POST /api/sales` accepts optional `customer_reference` (≤ 200 chars, single line) and `customer_notes` (≤ 2,000 chars). Either one creates one immutable presentation row before the seal.
- Accepted-order fulfillment rejects these fields; the accepted offer already carries the reference. The internal memo is never part of `presentation`.

### Issuer presentation (0079)

- New `sale` issues (direct and fulfillment) freeze current `payment_details_text`, `receipt_footer_text`, `return_policy_text`, the current logo reference and `receipt_shows_reference_notes`. Other document types never capture it.
- Quote revisions freeze the same object without the receipt flag (`QuotePublicSnapshot.issuer_presentation`) and project it into the quote `RenderDocument`.
- Limits: payment details and return policy ≤ 2,000 chars, footer ≤ 500 chars; no control characters except newline, carriage return or tab.
- Logo: an immutable `business_logo_assets` row by id and SHA-256; PNG/JPEG/WebP only, ≤ 256 KiB, never SVG. Removing the business logo only clears the settings pointer.
- Renderers load exactly that asset, verify hash and type, and embed it as a data URL. A missing or altered asset fails the render. PDF CSP allows `img-src data:` only for documents with a frozen logo; all others keep `img-src 'none'`.
- Snapshots never fall back to current settings.

### Terms override and line discounts (0081)

- A direct customer sale may carry a staff `payment_terms_days` or `due_on` override. One immutable override row is inserted before the seal, and only when `due_on` = invoice business date + days (0–3,650). Accepted-offer sales cannot use it.
- `terms` then uses provenance `invoice_override`. An on-account receivable records the same days, due date and provenance.
- Staff line discounts live in each line's pricing snapshot and are included in `net_amount`. The builder adds `line_discount_amount` (and `line_discount_percent`) only to discounted lines.

### Owner corrections (0084)

- An owner correction of a posted sale ([policy](../policies.md#owner-invoice-corrections)) seals a new render revision with `snapshot_version` 2, 3, … instead of changing the first one. The revision rebuilds `party_id`, `customer`, `terms` (provenance `owner_correction` when the due date changed other than by the invoice-date shift; a due date that only moves with the invoice date keeps its terms and their source), `transaction_date` (source `explicit` when it moved) and `presentation`; everything else is carried over unchanged.
- `load_render_document` returns the newest revision, so the document view, PDFs, public links and email use it. The issue snapshot, the first render snapshot and their digests stay byte-for-byte. PDFs are stored per snapshot version and digest, so the next request renders the new revision, and a queued email built from an earlier revision is refused at dispatch.
- Each revision is tied to one `document_corrections` row (actor, reason, before and after facts) written in the same transaction, which is the only time the sale's party, invoice date and the receivable's due date may move.

### Title and look (0136)

- `title` (1–200 characters, trimmed) and `appearance` `{layout: classic|split|ledger, accent, spacing: roomy|tight, show_logo, show_line_details, show_discount, show_terms}` are optional trailing members of `RenderDocument`. `accent` is one of `#171717`, `#005f7a`, `#2a6fdb`, `#1f8a5b`, `#b03060` (lowercase; requests may send uppercase, stored values are lowercase). Absent members are omitted, so every document without a look keeps byte-identical JSON and digest.
- Capture, once, before the seal: an invoice posted from an invoice draft takes the draft's `title` and `appearance`, else the shop's `appearance_default`; an invoice made from a sales order takes what its accepted quote version froze, else the order's own title and look, else the shop default (so an order without a quote also gets the shop default). Counter sales, POS, hotel and held-cart sales and every other document type capture nothing and stay on version 1.
- Quote versions freeze `title`, `appearance` and, with a look, `prepared_by` (the quote creator's display name for the signature; omitted when there is only a login name or email), `issued_on` and `valid_until` (shop dates) in `QuotePublicSnapshot`, and project `title`, `appearance` and `prepared_by` into the quote `RenderDocument`.
- Owner corrections carry `title` and `appearance` into the new revision unchanged. Changing the shop default never touches issued documents.
- Template rule: the server chooses the template version from the snapshot, never from the request. A snapshot with `appearance` renders with template version 2; one without renders exactly as version 1, byte for byte. `ArtifactSelection.template_version` accepts 1 or 2 and is replaced by the snapshot's version before hashing and storage.

#### Version 2 paper (for the browser paper)

The PDF renderer (`document_delivery/render_v2.rs`) draws, in order, on `<body class="paper layout-{layout} spacing-{spacing}" style="--accent:{accent}">`:

| Section | Class | Content |
| --- | --- | --- |
| Heading | `.paper-top` > `.paper-intro` > `.paper-head` | `.paper-kind` ("Invoice" or "Quote", accent colour), `.paper-title` (title, when set); `.paper-brand` with `.paper-shop` and `.paper-logo` (when `show_logo` and a frozen logo) |
| Meta | `.paper-meta` (`dl`) | Invoice no., Issued, Due ("30 days · 9 Jan 2027") / Quote no. ("QT-000011 · v2"), Issued, Valid until |
| Parties | `.paper-parties` > `.paper-from`, `.paper-to` | From: shop name and frozen identity; Bill to (invoice) or Prepared for (quote): customer name ("—" when none) and identity |
| Order | `.paper-service` | Café sale facts, when present |
| Lead line | `.paper-amount` | "QAR 4,899.00 due 9 Jan 2027" or "QAR 6,400.00, valid until 17 Dec 2026"; only the amount when there is no date |
| Lines | `.paper-lines` (heavy top rule) | Description (+ `.line-detail` identity when `show_line_details`; a frozen line discount always prints), Qty, Price, Amount |
| Totals | `.paper-totals`, last row `.total` | Frozen total facts; `show_discount` off hides only a zero discount row |
| References | `.paper-references` | Customer reference, notes and other frozen references; always printed |
| Terms | `.paper-terms` | When `show_terms`: offered terms and payment days (not due date, validity or provenance, nor days already in the Due row) |
| Payment | `.paper-payment`, `.paper-returns` | Frozen payment details and return policy |
| Signature | `.paper-signature` | Quotes only: "Accepted by" with a `.signature-line` ("Name and date"); "For {shop}" with `prepared_by` when the quote's creator has a display name (never a login name or email) |
| Footer | `.paper-footer` | Quote note, footer text, "QAR · Non-tax document", document, snapshot and "Template {simple|detailed} v2" |

`split` puts the meta beside the parties under an accent rule; `ledger` grids and stripes the lines and colours the total; `tight` and `roomy` set the gaps. Paid and balance rows are never printed: a snapshot holds no live balance. Simple/Detailed does not change the version 2 paper.

### Sale credit note

- `document_type: 'sale_credit_note'` is a non-stock allowance linked to the original sale through `references.originating_document_id`.
- Lines keep the original identity with quantity and unit price `0` and positive gross/net allowance amounts. Renderers use recorded amounts.
- `original_on_account` is negative for an on-account allowance and zero when disposed to a customer deposit. See [payments and credits](payments-credits.md).

## Numbering

- `allocate_document_number(tx, doc_type, prefix)` keeps one series per document type in the pinned business schema. The series row is locked until commit, so rollback releases the allocation. There is no fiscal reset.
- Default format: `KW-{prefix}-{sequence:08}`. Existing numbers are never renumbered.
- Prefix aliases are normalized per type: `customer_receipt` → `CR`, `supplier_payment` → `SP`, `inventory_adjustment` → `IA`.
- `sale` uses `{invoice_number_prefix}-{sequence:08}` when that setting is set (0078). The sequence continues across prefix changes.
- Quotations use `{quote_number_prefix}-{sequence:06}` when set, otherwise `QT-`; held carts `HC-`, sales orders `SO-`. They share `sales_work_number_seq`.
- Prefix format: `^[A-Z0-9]([A-Z0-9-]{0,10}[A-Z0-9])?$`, no `--`.
- A number that already exists is skipped under the same lock. The `(doc_type, doc_number)` unique constraint is the final guard.
- Idempotent replays with the same actor/key/hash return the existing document before allocation. A mismatched hash returns 409 `idempotency_mismatch` before any financial effect.

## Simple and Detailed visibility

Template choice (`simple` | `detailed`) changes presentation only. It never changes the snapshot, digest, amounts or settlement behavior. Paper (A4/A5/80 mm thermal) does not change field visibility. The browser `CustomerInvoice` (preview and offscreen print) and the server PDF renderer apply the same policy to sales invoices.

| Recorded field | Simple receipt | Detailed invoice |
| --- | --- | --- |
| Issuer/customer display name, document number, dates | Show (walk-in and unavailable fallbacks) | Show |
| Identity provenance and non-tax disclosure | Show | Show |
| Line identity, quantity, unit price, net amount, line discount | Show | Show |
| Subtotal/discount/total, recorded payments, original on-account amount | Show with "recorded at sale" note | Show; never current AR |
| Issuer/customer legal name, contact, address, phone, email | Omit | Show facts present in the snapshot |
| Payment terms days and due date | Omit | Show recorded values |
| Accepted offer reference and terms | Omit | Show recorded values |
| Sale `presentation` reference and notes | Show only if `receipt_shows_reference_notes` | Show recorded values |
| Originating document reference | Omit | Show recorded value |
| Frozen logo, payment details, return policy, footer | Show | Show |
| Costs, journal, internal memo, staff actions | Omit | Omit |

- Detailed never substitutes a current profile for a missing historical field.
- Default choice: the staff member's saved browser preference for the business, then the shop defaults (`document_template_default`, default `simple`; `document_paper_default`, default `a4`), then Detailed for a named customer and Simple for walk-in.
- Quotations keep their rich frozen identity, offered terms, validity and reference in both templates. Other document kinds (supplier, receipts, credit notes) keep their existing Simple presentation on the server.
- Tests: `frontend/src/features/documents/sales-invoice.test.tsx`; server `document_delivery` tests with `fixtures/template-visibility-v1.json`.

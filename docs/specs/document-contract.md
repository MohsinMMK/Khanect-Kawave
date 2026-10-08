# Document contract v1

Frozen S2 interface, 2 October 2026. This is additive to existing `DocumentView`.
No financial posting path is replaced. Implementation lives in
`backend/src/domain/document_snapshot.rs`, publicly exported through
`domain::ledger::document_snapshot` and `domain::ledger::RenderDocument`.

## Public render facts

`DocumentView.render_document: RenderDocument` and `render_document_sha256: string`
are mandatory in new server responses. The digest is of canonical typed render facts,
not the staff accounting view; the authorized business ID is additionally bound
in the enclosing resource/artifact identity.
`DocumentDetail` means the existing accounting `DocumentView` plus this field;
it is not a second financial engine or a public/customer accounting response.
`RenderDocument` is safe for customer rendering; never serialize `DocumentView`
to a public token route because its journal and unit costs are staff-only.

```ts
type Identity = { name: string | null; address: string | null;
  phone: string | null; email: string | null;
  legal_name?: string; contact_name?: string }
type RenderDocument = {
  contract_version: 1
  document_id: string
  document_type: string
  document_number: string
  snapshot_version: number // 1 recorded issue; 0 legacy unknown
  identity_provenance: 'recorded_at_issue' | 'legacy_unknown'
  issuer: Identity
  party_id: string | null
  customer: Identity | null // null = walk-in, no email requirement
  currency: 'QAR'
  issued_at: string | null
  tax_status: string // legacy_unknown when historical setting missing
  tax_applied: boolean // current QAR non-tax scope remains false
  lines: Array<{
    line_no: number; line_kind: string; quantity: string; unit_price: string
    gross_amount: string; net_amount: string | null
    line_discount_amount?: string; line_discount_percent?: string // 0081; discounted lines only
    identity: {
      recorded_at_posting: boolean
      brand: string | null; product_name: string | null; variant_name: string | null
      sku: string | null; service_name: string | null
      base_unit_name: string | null; base_unit_symbol: string | null
      pack_name: string | null; pack_symbol: string | null
      transaction_quantity: string | null; transaction_unit_price: string | null
      imeis: string[]; serial: string | null
    }
  }>
  amounts: { subtotal: string; discount: string; tax: string; total: string }
  original_on_account: string // original signed AR/AP; never current residual
  terms: { payment_terms_days: number | null; due_on: string | null;
    provenance: string } // recorded subledger due facts, accepted_quote_revision or invoice_override (0081)
  references: { originating_document_id: string | null;
    linked_document_id: string | null }
  accepted_offer?: { business_id: string; quote_id: string; revision_id: string;
    snapshot_hash: string; offered_terms: string | null;
    customer_reference: string | null; payment_terms_days: number | null }
  presentation?: { customer_reference: string | null;
    customer_notes: string | null } // 0077; direct sales only
  issuer_presentation?: { // 0079; sales and quote revisions; members omitted when unset
    logo?: { asset_id: string; sha256: string;
      mime: 'image/png' | 'image/jpeg' | 'image/webp'; width?: number; height?: number }
    payment_details?: string; footer_text?: string; return_policy?: string
    receipt_shows_reference_notes?: true // sales only
  }
}
```

All money uses exact scale-2 decimal strings, quantities scale <=4. The server
uses persisted posted item gross, document discount and original entitlements.
For returns, total is recorded refund settlements plus absolute original AR/AP
credit, including rounding remainders. Renderers do not multiply quantity/price,
allocate missing legacy discounts, rerun promotions or consult current profiles.
`net_amount:null` explicitly means no recorded line entitlement, not zero.
No unit costs, internal memo/pricing reasons or journal information are included.

New ordinary issues capture `shop_name` and available S1 business address/phone/email
from settings; pre-configuration schemas and missing fields stay null.
New customer issue capture includes saved display name/address/phone/email plus
optional legal_name/contact_name from the shared party profile. Legal name remains
declared profile text, not verified registration. New optional identity fields are
serde-defaulted and omitted when absent, preserving previous typed snapshot digests. Legacy identity stays null
and `legacy_unknown`; any staff current-profile fallback must be separately
labelled and never persisted as original. Snapshot version 0 cannot support a
claim that an artifact contains original issuer/customer identity.

## Services and ownership

`load_render_document(&mut Transaction<Postgres>, document_id) -> RenderDocument`
is a pure read. `render_document_sha256(&RenderDocument) -> Result<String>`
provides stable SHA-256 of the typed public facts; use it as `snapshot_sha256`
in S1's resource identity. `snapshot_version` uses Rust `i32` to match the
shared revision contract. The loader takes the trusted schema-pinned transaction supplied by S1,
never a schema/business input from a request. S1's authorized business ID belongs
in the enclosing response/cache/artifact identity alongside document ID/version;
RenderDocument itself has no user-supplied business selector. Cross-business
authorization remains a separate required integration test.

S3 can produce the same struct from its immutable sent revision snapshot. Its
version is the frozen commercial revision; acceptance must use that same revision.
Public approval projection excludes accounting detail and current-party fallback.
S4 may use the struct for original-linked allowance credits with correct posted
amounts; credit issue does not prove a refund and has no stock effect.
S5 owns artifact and delivery state separately. Financial posting inserts
`document_event_outbox` in the same transaction as snapshot/audit. The event is
`document.issued`, with document ID, snapshot version and contract version; it is
durable internal work, not permission to send email. S5 tracks consumption/leases
and delivery requests independently and must authorize recipient/audience.

Live residual AR, settlement state, permissions/capabilities, expected revision,
delivery states, template version/checksum and artifact identity belong in an
authorized live envelope. Do not put them in an immutable financial snapshot.
Existing `{error:{code,message}}`, 409 `idempotency_mismatch` and workflow conflict
responses stay compatible. Expected revision guards remain on editable workflows;
posted documents have no editable revision or issue-again action.

## Persistence and numbering

0049 captures issue header identity in both existing ledger posting helpers;
a deferred constraint trigger seals complete public facts after lines, pricing,
settlements and subledger writes. Failure aborts the entire financial transaction.
GET never backfills. Audit and event insertion failures must propagate.
0050 enforces append-only audit and preserved actor ID/name/role snapshots.
0051 seals new-document line mutation after the render snapshot exists.
0052 independently rejects statement-level line TRUNCATE, including when all
referencing fulfillment tables and sufficient mutation grants are present.

Number series is per trusted pinned business schema/document type and locked
through commit: `KW-{existing prefix}-{sequence, minimum 8 digits}`. Existing
numbers are retained. A conflicting pre-existing reserved number is skipped
under the same series lock; the existing unique constraint is the final guard.
There is no fiscal reset. Prefix is stable per type; rollback includes allocation. Existing source aliases
are normalized: customer receipts (including deposit allocations) use CR,
supplier payments (including advance allocations) use SP, inventory adjustments
(including stocktakes) use IA. This avoids introducing a failure when an existing
workflow uses a different prefix for the same document type.
Same normalized actor/key/hash replays the existing document before allocation;
a mismatched hash conflicts before financial effects.

Audit triggers protect ordinary SQL update/delete/truncate. Table owners,
superusers and privileged migration roles can disable triggers or change schema;
this is not cryptographic tamper evidence or protection from a DB administrator.
Production least-privilege and independent review remain release gates.

## Deterministic fixture

`backend/src/domain/fixtures/render_document_v1.json` freezes one public typed
serialization. SHA-256 (excluding its trailing newline) is
`dc3e959b2f02d7e7dbe60cbdde11641d576e61602ecfd0932c4792ebc699f801`.
The Rust helper serializes typed fields in declared order; hashing a frontend
object with arbitrary key order is not equivalent. Use the server digest in
artifact/cache identities. The fixture test proves both repeatability and that
an identity change alters the digest.

## Allowance credit extension (S4)

`document_type: sale_credit_note` is an original-sale-linked non-stock price
allowance, using S4's existing ledger services. Lines retain original public
identity with quantity/unit price zero and positive gross/net allowance amounts.
`references.originating_document_id` binds the sale. The renderer uses recorded
allowance amounts, never quantity × unit price. Negative receivable amount with
journal `on_account` is preserved in `original_on_account`; customer-liability
(disposition to deposit) has original_on_account zero. Live settlement/disposition
facts come from S4 `document_balances` in the separate envelope. S4 owns the new
DB document-type constraint and acceptance/credit-cap tests. S2's baseline suite
cannot issue that type before S4's migration is integrated.

## Accepted quote fulfillment extension (source checkpoint)

The optional `accepted_offer` is additive to v1 and omitted when absent. Existing
v1 fixture bytes/digest and direct/legacy behavior are preserved. It binds accepted
business/work/revision/offer hash, offered public text/reference and agreed term
days; it contains no staff costs/notes. These are immutable output references,
not authority to select a business. Invoice number/date/amounts/stock effects stay
those of the existing actual sale posting. No quote ID is fabricated as a financial
originating-document ID.

`post_sale_tx_with_reservation_owner` now server-loads S3's exact accepted facts
only when the internal fulfillment path supplies its work ID, before location /
credit / pricing / party / stock locks. S3 verifies its revision/receipt hash;
S2 additionally checks work ID, party, quotation type, recorded identity, QAR and
non-tax scope. Direct sale requests cannot supply an override. Both ordinary and
zero-effect posting capture accepted issuer/customer and offer metadata at the
initial immutable header insert. A transactional
`sale.accepted_quote_fulfillment` audit event records the same accepted evidence.

Original receivable insertion calls S4's
`insert_entry_with_accepted_terms(..., AcceptedQuoteTerms::new(days)?)` with
`entry_kind="receivable"`. Due date uses the invoice UTC posting date plus agreed
days, with source `accepted_quote_revision`. Unknown agreed days stay unknown;
there is no fallback to today's party/group terms. Current eligibility/exposure
and credit-limit checks remain intact. For fully paid invoices, recorded agreed
days and offered text/reference still survive without creating an AR row.

**Combined validation is pending.** S1 assigned migration 0069, now installed as
[0069_accepted_quote_invoice_snapshots.sql](../../backend/migrations/0069_accepted_quote_invoice_snapshots.sql).
It adds a nullable accepted-offer header column and extends the SQL projection;
reviewed 0049–0052 are unchanged. S4 separately owns migration 0058 widening due
provenance. S3 `1dccab6` initializes `accepted_offer:None` in its quotation DTO literal;
S5/S6 must display the offered text and customer reference from this new field.
No live renderer or browser completion is asserted by this S2 source checkpoint.
The combined dependency head and scheduled checks are required before integration.

## Party commercial profile extension (0070)

[The additive profile contract](party-profile-contract.md) defines nullable saved
legal_name/address/contact_name, Unicode character limits and omitted/null/blank
PATCH semantics. New issues capture these facts in the immutable customer identity;
profile rename/edit/archive never mutates an existing document or inserts missing
history. Supplier/customer/both share this descriptive profile while AR/AP remain
separate. No customer email/address/legal name is required for a walk-in sale.
New fields do not introduce tax identifiers or legal verification claims.

## Sale presentation extension (0077)

A new direct sale may send optional `customer_reference` (≤200 characters, single
line) and `customer_notes` (≤2000 characters) on `POST /api/sales`. When either is
present the posting transaction inserts one immutable `document_issue_presentations`
row before commit; the deferred seal then freezes `presentation` into the stored
render document. The 0077 builder is the 0073 builder plus a trailing optional
`presentation` object, appended only when a row exists, so documents without one
keep byte-identical JSON and digests (fixture `render_document_v1.sha256` and the
golden sale idempotency hash are unchanged). An insert guard admits rows only for an
issued, not yet sealed sale; update, delete and truncate are rejected. Accepted-order
fulfillment rejects the fields because the accepted offer already carries its
reference. Delivery facts add "Customer reference" and "Notes" references. Memo
remains internal and is never part of this object.

## Invoices & quotes issuer presentation (0079)

New `sale` issue snapshots (direct and accepted-order fulfillment) capture the
current `payment_details_text`, `receipt_footer_text`, `return_policy_text`,
current logo reference and `receipt_shows_reference_notes` into the new nullable
`document_issue_snapshots.issuer_presentation` column inside the posting
transaction (the same header insert as the issuer identity). The 0079 builder is
the 0077 builder plus a trailing optional `issuer_presentation` object, appended
only when that column is non-null, so every existing document and every new
issue without these settings keeps byte-identical JSON and digests (fixtures
unchanged). Members are omitted when unset and the flag only when true. Other
document types never capture it. Quote revisions freeze the same object, minus
the sales-only flag, into `QuotePublicSnapshot.issuer_presentation` (omitted when
empty, so earlier revision hashes are unchanged) and project it into the quote
`RenderDocument`. Snapshots never fall back to current settings.

The logo member references an immutable `business_logo_assets` row by id and
SHA-256 (PNG/JPEG/WebP, ≤256 KiB, never SVG). Rows cannot be updated, deleted or
truncated; removing the business logo clears only the settings pointer. Renderers
load exactly that asset, verify hash and type and embed it as a data URL; a
missing or altered asset fails the render instead of silently dropping it. The
PDF Content-Security-Policy allows `img-src data:` only for a document with a
frozen logo; all other documents keep `img-src 'none'` and identical markup. PDFs
add Payment details and Return policy sections and the footer line; with the
frozen flag the Simple sales receipt also shows Customer reference and Notes.

Numbering: `invoice_number_prefix` (0078) changes only the text before the
sequence of newly allocated `sale` numbers: `{prefix}-{sequence:08}` instead of
`KW-SI-{sequence:08}`. The per-type series, its lock, the skip-on-existing loop
and the `(doc_type, doc_number)` unique constraint are unchanged, and the
sequence continues across prefix changes. Sales-work quotations use
`quote_number_prefix` the same way (`{prefix}-{sequence:06}`).

## Invoice terms override and line discounts (0081)

A new direct customer sale may carry a staff `payment_terms_days` or `due_on`
override. The posting transaction inserts one immutable
`document_payment_terms_overrides` row (kind, days, effective due date, actor)
before the deferred seal; an insert guard admits it only for an issued, unsealed,
non-accepted-offer sale to a customer and only when `due_on` equals the invoice
business date plus the days, and update, delete and truncate are rejected. The
0081 builder reads that row for `terms` (provenance `invoice_override`) before
the subledger fallback, so a fully paid invoice still shows the agreed terms; an
on-account receivable records the same days, due date and provenance.

Staff line discounts are recorded in each line's pricing snapshot as
`line_discount_amount` (and `line_discount_percent` when entered as a percent),
already included in `discount_entitlement`/`net_entitlement`; `amounts.discount`
remains the single document discount line (total of all discounts). The 0081
builder adds those two members to a render line only when its pricing snapshot
has `line_discount_amount`. Everything else is the verbatim 0079 builder, so every
existing document and every new issue without an override or line discount keeps
byte-identical JSON and digests (fixtures unchanged; live tests compare the 0081
and 0079 builders on default, walk-in and promoted sales). Delivery `RenderLine`
gains an optional `discount` display string (`"12.50 (12.50%)"`), omitted when
absent, and the HTML/PDF line cell adds "Line discount QAR …" under the unit
price; the amount column stays the frozen net entitlement.

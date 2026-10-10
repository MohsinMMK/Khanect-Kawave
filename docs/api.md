# API contract

Business/auth contract for UI writers. Probe OpenAPI at `GET /api/openapi.json` lists health/ready only. This file is authoritative for auth and posting.

Default local API: `http://127.0.0.1:8080`; default frontend proxy: `http://127.0.0.1:5173`, `/api` → `8080`. These ports and the existing database are protected on this workstation. Use alternate ports and a disposable database for newer-code testing, as described in [Development](development.md). Paths below are independent of the chosen port.

## Shapes

| Kind | JSON |
| --- | --- |
| Identifiers | string (UUID text). Never numbers. |
| Money | decimal **string**, QAR, scale 2 (`"25.00"`). JSON numbers rejected. |
| Quantity | decimal string, scale ≤ 4. |
| Date | `YYYY-MM-DD` |
| Date-time | RFC3339 UTC |
| Booleans | JSON booleans |
| Role | `"owner"` \| `"accountant"` \| `"cashier"` |

Rounding: half away from zero at money scale. Extra money fractional digits are rejected, not silently rounded.

Sale/purchase totals and settlements must match exactly as decimal strings. Tax is not applied while `tax_status=not_configured`. Responses on posted documents include `tax_status` and `tax_applied` (false). Not legal guidance. Not a compliance certification.

## Sales-work pack fulfillment

`GET /api/sales-work/page?search=&kind=&stage=&cursor=&limit=` returns `{items, next_cursor}` for Sales planning, newest update first. Search, kind and stage apply before paging; the default page is 50 and the maximum is 200. Continue with the returned cursor and unchanged filters. The legacy `GET /api/sales-work` remains capped at 200 for existing callers. Each summary also carries nullable `quote_state`: the state of the work item's current frozen quotation revision (`pending`, `accepted`, `declined`, ...), or `null` when none is current (never issued, or returned to draft by a revision).

Frozen quotation revisions, scoped customer links, approval and decline are specified in [quote approval](specs/quote-approval.md). `POST /api/public/businesses/{business}/quotes/{id}/decline` lets the customer decline the current pending revision with an approve-scope bearer link and `{idempotency_key, expected_version, revision_id, snapshot_hash, recipient_email, reason?}` (reason optional, at most 1000 characters). It returns `{decline_id, business_id, quote_id, revision_id, snapshot_hash, version, declined_at}`. The work item stays `issued`; the revision becomes `declined`, and staff revision views carry `decline: {declined_at, reason, recipient_email}`. The customer view gains `declined_at` but never echoes the reason. `GET /api/public/businesses/{business}/quotes/{id}/logo` returns the logo frozen in the revision the link is bound to, behind the same bearer proof and checks as the view (no cookie, uniform `quote_link_unavailable`, private no-store/no-referrer/nosniff headers); 404 when that revision froze no logo. A separate route was chosen over embedding a data URL so the JSON view stays small and the image keeps an enforced raster `Content-Type`.

`POST`/`PUT /api/sales-work` accessory line accepts optional `pack_version_id`. With pack, draft `quantity` and `unit_price` are transaction-unit facts; accepted response `quantity`, `fulfilled_quantity`, and `remaining_quantity` stay stock quantities. Acceptance freezes pack/version/ratio, transaction quantity, immutable line amount, pricing, and identity. Superseded pack versions remain fulfillable through frozen identity.

## Sales-order reservations

`POST /api/sales-work/{id}/reservations` (owner/accountant only) holds exact device IDs or quantity units from an accepted (`accepted`/`partially_fulfilled`) sales order at the current location (or an explicit selectable location; never TRANSIT, never services). Each request is all-or-fail and may cover less than the order remainder. Optional `expires_at` is a future RFC3339 instant persisted as UTC and displayed in Asia/Qatar time; there is no default TTL. Available-to-promise is physical on-hand minus active unexpired holds; expired holds stop blocking at the instant even before cleanup marks them.

Direct sales, transfer dispatches, supplier returns, and negative adjustments/transfers respect other orders' holds; own fulfillment excludes only its own order and consumes its holds atomically (partial fulfillment leaves the remainder held; quantity holds split, device holds consume exactly). Quantity consumption is scoped to the issue (current) location: a remote hold is never consumed for local fulfillment. After each fulfillment, remote holds left in excess of remaining demand are atomically released with a system reason so no phantom hold outlives demand. Exact idempotent retries resolve before lifecycle validation and return the prior result after cancel, fulfillment, or expiry. Reservation row locks (including the expiry sweep) always come after location state, matching release ordering. Reconcile split audit rows are keyed by fulfillment identity so repeated partial splits never collide. Expiry predicates use wall-clock `clock_timestamp()` (never frozen `now()`); extend revalidates the hold and the new deadline under its row lock. Dispatch enforces sellable-minus-reserved, not just physical ATP. Supplier returns and negative adjustments (standalone and stocktake, via the shared resolver) enforce unreserved-sellable-plus-expired, and purchase/opening reversals block on physical, sellable (net of the intake's own identified lots), and exact-device holds: takes consume identified lots FEFO expired-first, so unreserved expired removal stays allowed while quarantined-inflated physical quantity can no longer mask removal of held sellable units. Reserve and fulfillment share one lock order (order row, then location state, then variant/device locks). Exact idempotent replays resolve before new-request deadline validation, so a retry after expiry returns the prior result. Sale returns never reopen demand or holds. Frontend `datetime-local` expiry input is parsed explicitly as Asia/Qatar wall time. `POST /api/sales-work/reservations/{id}/release` and `/extend` (owner/accountant only) require a reason; release is idempotent per reason, extend replaces or clears the deadline. `POST /api/sales-work/reservations/sweep` (owner/accountant) runs the idempotent expiry audit/cleanup also executed on every inventory access and every 60s by the server. Cancelling an eligible order atomically releases only that order's holds; cashiers keep cancellation authority but gain no general release power. No customer messages are sent.

`POST /api/sales-work/{id}/fulfillments` accepts stock-unit quantities. Delivery notes live alongside: `GET/POST /api/documents/{id}/fulfillments`, `GET /api/fulfillments/{id}/preview`, `POST /api/fulfillments/{id}/transition` — authenticated staff; idempotent create, version-checked status transitions with notes, read-only preview. A packed accepted line may fulfill any exact stock-unit remainder. If inverse transaction quantity cannot be represented within four decimals, the invoice omits that decimal field and marks immutable `partial_pack_fulfillment`; frozen pack/version/ratio plus document stock quantity remain exact. New accepted lines return `fulfillment_value_mode: "allocated_entitlement"`; each fulfillment allocates from its remaining immutable amount by stock quantity and final fulfillment exhausts residual cents. Pre-entitlement rows return `"legacy_per_movement"`; their fulfillment amount is independently half-away rounded from requested quantity × captured unit price, preserving historical semantics. UI/API clients must use this mode for settlement preview. Fulfillment never reruns current prices or discounts. Linked sale reversal remains unavailable; returns remain separate and do not reopen order quantity.

## Purchase-order pack receipts

`POST`/`PUT /api/purchase-orders` line accepts optional `pack_version_id`. With pack, `quantity` and `unit_cost` mean transaction-unit quantity and cost; response line `quantity`, `received_quantity`, and `remaining_quantity` remain authoritative stock quantities. Response includes immutable `pack_*`, `transaction_quantity`, and `transaction_unit_cost` snapshots.

`POST /api/purchase-orders/{id}/receipts` continues to accept stock-unit `quantity`. Packed receipt value is server-allocated from remaining immutable line value in proportion to receipt stock quantity; final receipt exhausts remaining cents. Settlement must match server preview/posted total. Superseded immutable pack version remains valid; missing or mismatched snapshot conflicts. Reversal of linked receipt remains unavailable.

## Error envelope

Every failed business/auth response:

```json
{
  "error": {
    "code": "validation_failed",
    "message": "safe message"
  }
}
```

No stack traces, SQL, or secrets.

| code | HTTP |
| --- | --- |
| `unauthenticated` | 401 |
| `forbidden` | 403 |
| `csrf_rejected` | 403 |
| `validation_failed` | 400 |
| `unbalanced_journal` | 400 |
| `not_found` | 404 |
| `conflict` | 409 |
| `idempotency_mismatch` | 409 |
| `period_closed` | 409 |
| `rate_limited` | 429 |
| `database_unavailable` | 503 |
| `internal` | 500 |

Mutating business posts are transactional: journal + stock + subledger + document either all commit or all roll back.

## Auth and CSRF

- Session cookie `khanect_session`: HttpOnly, SameSite=Lax, Path=/, Secure only if `COOKIE_SECURE=true`.
- CSRF cookie `khanect_csrf`: **not** HttpOnly, SameSite=Lax. Send header `X-CSRF-Token` matching cookie on every mutating request except login.
- Mutating requests (including login) require `Origin` (or Referer origin) in `ALLOWED_ORIGINS`.
- Session token is high-entropy; only SHA-256 hash is stored.
- Logout revokes the server session.
- Passwords are Argon2id hashes. No default owner password.

Login throttle: 8 failures / 15 minutes per IP+username (case-insensitive username) in `login_throttle`. Recording a failure that cannot be persisted fails closed (`internal` 500), not open. The 8th failure in the window returns `rate_limited` 429.

Body limit: 256 KiB.

Idempotency: mutating business posts take `idempotency_key` (1–80 chars). Bound to actor + key + payload hash. Replay returns the original document. Same key/different body → `idempotency_mismatch`.

## Permission matrix

| Action | Owner | Accountant | Cashier |
| --- | --- | --- | --- |
| `GET /api/auth/me` | Y | Y | Y |
| `POST /api/auth/logout` | Y | Y | Y |
| `GET /api/settings` | Y | Y | Y |
| `PATCH /api/settings` (policy) | Y | N | N |
| `PATCH /api/settings/documents`, `POST/DELETE /api/settings/logo` (Invoices & quotes) | Y | Y | N |
| `GET /api/settings/logo`, `GET /api/business-logos/{id}` | Y | Y | Y |
| `GET /api/readiness` | Y | N | N |
| `GET/POST /api/users`, `PATCH /api/users/{id}` | Y | N | N |
| `GET /api/accounts` | Y | Y | Y |
| `POST /api/accounts` | Y | Y | N |
| `GET/POST /api/periods`, close/reopen | Y | Y | N |
| `GET /api/periods/open` | Y | Y | Y |
| `POST /api/journals`, `GET` journal | Y | Y | N |
| Party CRUD | Y | Y | Y |
| Party pricing/terms controls | Y | Y | N |
| Catalog read | Y | Y | Y |
| Catalog write | Y | Y | N |
| Pricing groups and item pricing write | Y | Y | N |
| Sales, sale returns, customer receipts/deposits | Y | Y | Y |
| Invoice drafts: every open draft | Y | Y | N (own drafts only) |
| Sales summary cards, invoice/quote activity | Y | Y | Y |
| Payment reminders, public invoice links (create/list/revoke) | Y | Y | Y |
| Purchases, purchase returns, trade-ins, supplier payments/advances | Y | Y | N |
| Expenses, opening balances, reversal, card settlement, write-off, identifier correction, hold release | Y | Y | N |
| Cash sessions | Y | Y | Y |
| Financial reports / party statement | Y | Y | N |
| Warranty policies write | Y | Y | N |
| Warranty claims notes | Y | Y | Y |
| Device list/get | Y | Y | Y |
| Stocktake drafts, counts, rebase | Y | Y | N |
| Stocktake approve and post | Y | N | N |
| Standalone inventory adjustments | Y | N | N |
| Transfer drafts, dispatch, receive, return, cancel | Y | Y | N |
| Transit loss approval | Y | N | N |
| Credit limit maintenance / promotion configuration | Y | Y | N |
| Reasoned transaction credit override | Y | N | N |
| Lot settings / legacy attribution | Y | Y | N |
| Reserve / release / extend / sweep reservations | Y | Y | N |
| `GET /api/pos/bootstrap` | Y | Y | Y |

Roles are enforced on the server.

## Endpoints

### Probes (unauthenticated)

- `GET /api/health` → `{ "status":"ok","service":"khanect-api" }`
- `GET /api/ready` → 200 `{ "ready":true,"database":"ok" }` only if Postgres answers and `shop_settings` exists; else 503 `missing` \| `unreachable`

### Auth

`POST /api/auth/login` `{ "username","password" }` → 200 + Set-Cookie + `{ "id","username","role" }`.

`POST /api/auth/signup` `{ "name","email","business_name" }` → 202 `{ "accepted": true }` (does not claim the account was created or the email delivered). `business_name` is trimmed and must be 1–120 UTF-8 bytes, the same rule as the shop name: empty → 400 "business name is required"; longer → 400 validation "Use a shorter name: up to 120 English letters or about 60 Arabic letters." Settings `PATCH /api/settings` `shop_name` uses the same rule and message.

`POST /api/auth/logout` → 204

`GET /api/auth/me` → `{ "id","username","role" }`

`GET/POST /api/users` owner only. Cannot create a second owner. First owner is CLI bootstrap (`pg_advisory_xact_lock` plus unique owner index). Concurrent bootstrap with different usernames still yields one owner.

`PATCH /api/users/{id}` owner only. `{ "is_active"?: bool, "password"?: string }`. Disable/enable staff. Password reset (min 12) revokes that user's sessions. Create, disable, and password reset each run in one transaction with audit (and revocation when required); a failed audit or revoke rolls the user/session change back. Successful login session insert shares an advisory lock with password reset/disable and re-checks hash/active before insert, so a concurrent old-password login cannot keep a valid session after reset. Owner cannot be disabled. Password is never logged or returned.

### Settings, chart, periods, journals

Owner `PATCH /api/settings` may change shop name, tax treatment flags, warranty text/days, and the persisted retail profile. `business_profile` is `"electronics"` or `"general_retail"`; it returns with `capabilities`: `{ device_identity, trade_ins, warranties, immediate_services }` booleans. Electronics requires device identity; trade-ins and warranties require device identity in either profile. Changing profile/capabilities only changes future workflow visibility/configuration: it does not rewrite posted documents, stock, device records, balances, warranty snapshots, or accounting policy. Tax remains not legal guidance. No automatic recosting. Manual journals still cannot post to control accounts.

#### Invoices & quotes settings (0078/0079)

`GET /api/settings` also returns `quote_validity_days` (int 1–365 or null), `invoice_default_notes` (≤2000), `quote_default_terms` (≤4000), `payment_details_text` (≤2000), `receipt_footer_text` (≤500), `return_policy_text` (≤2000), `receipt_shows_reference_notes` (bool, default false), `invoice_number_prefix` / `quote_number_prefix` (null or `^[A-Z0-9]([A-Z0-9-]{0,10}[A-Z0-9])?$` without `--`) and `logo` (`null` or `{asset_id, sha256, mime, byte_size, width, height, uploaded_at}`; width/height null when the header is not understood). Character limits count Unicode characters; text may contain line breaks and tabs but no other control characters. Validity days, default notes and default terms are UI prefills only; the server does not apply them.

Owner/accountant `PATCH /api/settings/documents` takes `{expected_version, ...fields}` with any of those text/number/prefix fields plus `receipt_shows_reference_notes`, `document_template_default` (`simple`/`detailed`) and `document_paper_default` (`a4`/`a5`/`thermal`). Unknown fields are rejected. Omitted fields keep their value; `null` or a blank string clears a nullable field; text is trimmed and prefixes are uppercased. `expected_version` must equal the current `configuration_version` (409 `version_conflict` otherwise). Success bumps the version, writes one `settings.documents.patch` audit event (changed field names, prefixes and versions only) and returns the full settings. The acting user's role and active state are rechecked under lock. The owner-only `PATCH /api/settings` and onboarding payloads are unchanged.

Numbering: a configured `invoice_number_prefix` applies to newly posted `sale` documents (direct and accepted-order fulfillment) as `{prefix}-{sequence, 8 digits}`; returns, credit notes, receipts, purchases and every other type keep `KW-{type prefix}-…`. A configured `quote_number_prefix` applies to newly created `quotation` sales-work items as `{prefix}-{sequence, 6 digits}`; held carts keep `HC-` and sales orders `SO-`. Null keeps exactly today's `KW-SI-00000042` / `QT-000042`. Existing numbers never change (a later kind change also keeps the number). The per-type document sequence and the shared sales-work sequence continue across prefix changes, so the digits after the last hyphen are never reused; existence checks plus the `(doc_type, doc_number)` and `work_number` unique constraints remain the final guards.

Logo: owner/accountant `POST /api/settings/logo` `{expected_version, logo_base64, logo_mime}` accepts PNG, JPEG or WebP only (no SVG), at most 256 KiB decoded; the bytes are magic-sniffed and must match `logo_mime`. It stores an immutable `business_logo_assets` row (reused when identical bytes already exist, keyed by SHA-256), points the current logo at it, bumps the version and audits `settings.logo.upload`. `DELETE /api/settings/logo` `{expected_version}` clears only the pointer (404 when none) and audits `settings.logo.remove`; assets are never updated or deleted. Staff `GET /api/settings/logo` returns the current bytes (`Content-Type` from the stored type, `ETag` = SHA-256, `Cache-Control: private, no-cache`, `nosniff`, 304 on matching `If-None-Match`, 404 when none). Staff `GET /api/business-logos/{asset_id}` returns any immutable asset (for logos frozen in issued documents) with `Cache-Control: private, max-age=31536000, immutable`.

Freezing: a new `sale` issue snapshot captures `payment_details_text`, `receipt_footer_text`, `return_policy_text`, the current logo reference and `receipt_shows_reference_notes` as `render_document.issuer_presentation` `{logo?: {asset_id, sha256, mime, width?, height?}, payment_details?, footer_text?, return_policy?, receipt_shows_reference_notes?}` (members omitted when unset, object omitted when nothing is set). A new quote revision freezes the same object (without the receipt flag) into `snapshot.issuer_presentation` and its `render_document`. Issued invoices and revisions never read live settings again; see [document contract](specs/document-contract.md#invoices--quotes-issuer-presentation-0079). PDFs show the frozen logo, Payment details and Return policy sections and the footer line; with the frozen receipt flag the Simple sales receipt also shows Customer reference and Notes.

`GET /api/periods/open` is authenticated staff read. It returns only open periods as `{id, name, starts_on, ends_on}`; it exposes no status, closure metadata, or period controls. Full period list and writes remain owner/accountant-only.

`GET /api/pos/bootstrap` is authenticated staff read. One payload for till screens: `{ settings, open_periods, parties, variants, services, cash_sessions, warranty_policies, products }`. Same shapes as the individual list GETs. Cashiers receive every open till and their own past tills; owners and accountants receive the shop-wide list. Existing list endpoints stay the source of truth after a mutation.

`GET /api/pos/sell-bootstrap` is authenticated staff read with every currently open till, whoever opened it, for all staff roles. Slimmer sell payload: `{ open_periods, customers, variants, services, cash_sessions }`.

`GET /api/readiness` is an owner-only, read-only local-pilot inventory. It reports observed or missing profile-specific catalog, staff, current-date open-period, unreversed stock/document, partial-receipt, and zero-variance till facts; return history is explicitly optional. Audit-row existence never means an audit was reviewed, and unrelated historical records never prove one linked pilot run. `recorded_facts_require_review` means only that the required facts were observed and an owner must still inspect a coherent linked run; there is no automatic ready/accepted state. The read creates no sample data, stock, balance, document, session, attestation, or audit event.

Catalog variants may include an optional `barcode`. `POST /api/products/{id}/variants` and `PATCH /api/variants/{id}` persist it after trimming outer whitespace; non-empty values are unique, retain leading zeroes, and reject control characters. Authenticated staff can resolve one exact barcode through `GET /api/catalog/barcodes/{barcode}`. A missing barcode returns `404`; duplicate barcode writes return `409`.

`GET/POST /api/brands` — staff list (`id`, `name`, `has_logo`, `is_active`); owner/accountant create `{name, logo_base64?, logo_mime?}` (base64 PNG/WebP/JPEG/SVG, 512 KiB max; raster signatures validated, SVG upload strips scripts, styles, SMIL animations, event handlers, JavaScript URLs and external DOCTYPEs; internal DTDs and unknown entities are rejected).

`GET/POST /api/products/{id}/trims` — staff list, owner/accountant create `{name}` (case-insensitively unique per product, auto-positioned). `PATCH/DELETE /api/products/{product_id}/trims/{trim_id}` — rename/activate or delete (delete nulls variant links via `ON DELETE SET NULL`). Variants carry `trim_id`/`trim_name`; create/PATCH accepts `trim_id` (null clears) validated against an active trim of the same product. Products are the model-family level: Brand › Product (model, e.g. iPhone 17) › Trim (edition, e.g. Pro Max) › Variant (color/storage SKU).

`GET /api/variants/{id}/suppliers` — owner/accountant read, returns `{supplier_id, supplier_name, receipt_count, last_received_at}[]` from non-reversed posted supplier purchases for that existing SKU, newest first. Counts distinct receipts (not individual device lines); draft orders and customer buybacks are excluded. Names are current party labels. A per-variant document index supports the lookup; no catalog/supplier records or reorder preferences are written by this read.

New document line identity snapshots also capture `brand`, `trim_name` and `attributes: {name,value}[]` from Catalog. Sales planning freezes them at acceptance and copies them at fulfillment; order receiving retains the extra receiving-time facts alongside its confirmed order identity. Returns/reversals copy source snapshots. Historical documents without these fields return null/empty facts and never fetch current catalog values to fill them.

`GET/PATCH /api/brands/{id}` — staff detail; owner/accountant update `{name?, is_active?, logo_base64?, logo_mime?}`; `logo_base64: null` clears logo, omission preserves it; names case-insensitively unique.

`GET /api/brands/{id}/logo` — authenticated binary logo with ETag; SVG is sandboxed and attachment-only for `<img>` embedding.

`GET/POST /api/variants/{id}/images` — staff list image metadata; owner/accountant create `{bytes_base64, mime, position?, is_primary?}` (PNG/WebP/JPEG, 1 MiB max), one active primary per nonempty gallery.

`GET/PATCH/DELETE /api/variants/{id}/images/{image_id}` — staff binary GET with ETag; owner/accountant PATCH `{bytes_base64?, mime?, position?, is_primary?, is_active?}` or DELETE; metadata comes from list or PATCH, not binary GET.

Products include `brand_id`, `brand_name`, `brand_has_logo` without embedding bytes. Create requires a nonempty brand name or active `brand_id`; PATCH cannot clear a brand or set a blank brand. Free-text brand writes auto-link only to active matching managed brands. Supplying both `brand_id` (including null) and `brand` in one product create/PATCH is rejected. The staff UI requires a selected active managed brand for new models and for correcting historical unlinked models; older brandless products remain visible for correction.

`GET /api/catalog/categories` is an authenticated staff read. Owners and accountants can create a flat reusable category with `POST /api/catalog/categories`; its trimmed name is case-insensitively unique. Products include nullable `category_id` and `category_name`; product create/update validates that a supplied category exists and is active.

Products also include `attributes: [{name, value}]`. Create accepts up to 20 unique, non-empty product-level attributes; PATCH preserves omitted product fields, trims supplied attribute names/values, and accepts `category_id: null` to clear the category. Attributes organize and search products only; sellable combinations remain variants, and catalog edits never rewrite posted document identity snapshots.

Owners and accountants can import products, variants, trims, prices and services with `POST /api/catalog/imports/preview` followed by `POST /api/catalog/imports/commit`. Both accept at most 500 structured rows plus an optional services list; preview returns a payload-integrity token, create/use-existing actions, and row/field errors without catalog writes. Commit requires the same rows, preview token, and an `idempotency_key` of 1–80 characters. It revalidates under a transaction lock, applies every row or none, records an audit event, returns a stored result on a same-key/same-payload replay, and returns `409 idempotency_mismatch` for a same-key/different-payload retry. Import creates catalog products/variants/trims/services only—never stock, costs, opening balances, or documents. Every variant row requires a nonempty brand; inactive brand names are rejected, and new brand names become managed active brands in the same transaction. Existing matching products without a `brand_id` are linked to the managed brand. Variant rows accept `trim` (auto-created per product) and `base_selling_price` (positive amount, written to the variant); service rows accept `name`, `notes`, `base_selling_price`. Categories must already exist and be active; duplicate file/database SKUs, barcodes and service names are rejected. CSV clients should keep barcode cells as text because spreadsheet software can remove leading zeroes before Khanect reads the file. Current CSV templates may also set `stock_precision_class` (`whole` or `measured`) for quantity variants with an active `base_unit_symbol`; blank keeps legacy-unconfigured semantics. Optional `pack_name`, `pack_symbol`, `stock_numerator`, and `stock_denominator` must be supplied together, use positive integer ratios, and create one immutable active pack version with the new variant. Invalid rows prevent every catalog, precision, and pack write.

`POST /api/periods/{id}/reopen` owner/accountant. Closed periods reject posting (`period_closed`). Reopen clears close metadata and allows posting again. Period close is not a cash-shift close.

### Parties and catalog

`POST /api/parties` may set both `is_customer` and `is_supplier` (trade-in). Purchase and sale values stay separate; there is no net-only revenue API.

Party `entity_type` is `person`, `company` or `unknown`, independent of Customer/Supplier/Both roles. `display_name` is the required billed buyer name (person/company name); `legal_name` and human `contact_name` never replace it. Missing/null type on POST creates unknown; missing/null on PATCH preserves classification; explicit unknown clears it. Legacy rows remain unclassified, and no existing document/hash is changed. [Entity contract](specs/party-entity-contract.md). Separate optional `contact_email` and plain-job-title `contact_role` are nullable profile fields beside `contact_name`. Omitted PATCH preserves; null/blank clears. Primary email and delivery defaults stay unchanged. Omitted/null PATCH notes preserves existing text; supplied text is verbatim and explicit empty clears. [Contact contract](specs/party-contact-contract.md). Party identity includes optional `phone` (7–15 digits when supplied), `email`, and `notes`, plus nullable `legal_name`, `address` and `contact_name`. Legal/contact names allow at most 200 Unicode characters and addresses at most 2,000; values are trimmed, names reject control characters, and addresses allow LF/CR for multiple lines. Omitted rich fields preserve saved values on PATCH; explicit null or blank clears them. New profiles default these fields to null. They are descriptive identity available to existing staff roles, with books controls unchanged. New document issues freeze available rich identity; profile changes never rewrite historical snapshots. No legal verification or tax identifier is implied. [Full contract](specs/party-profile-contract.md). `source_context` records whether a profile was created in the directory, sale, purchase, trade-in, or import. `GET /api/parties` and `GET /api/parties/{id}` return these fields plus `created_at`. In-flow creation uses the same party API and does not post a transaction. `PATCH /api/parties/{id}` updates identity, contacts and roles; it cannot change archival state or creation source.

`POST /api/parties/{id}/archive` is owner-only with `{ expected_name, reason }` (10–500 characters). It marks the record inactive after checking its current name, audits the reason, and retains all linked transactions. `POST /api/parties/{id}/restore` is owner-only and audited. There is no permanent party deletion endpoint. Archived parties remain searchable in the directory and readable in historical documents but are excluded from active transaction choices and posting.

`GET /api/parties/{id}/activity?offset=0` returns `{ rows, has_more }` with 20 posted or reversed documents per page, newest first. Unlike the books-only statement, this includes linked paid sales and purchases. Staff may read it; cashier results are limited to the document types cashiers may open. The current unposted cart is not part of a party's history.

Party responses include nullable `customer_group_id`, group name, customer/supplier term overrides, and effective term-day values. Owners/accountants may set these controls; cashiers may still maintain basic identity/roles but control fields in cashier writes are rejected. Customer terms fall back from party override to customer-group default to `0` (due immediately); supplier terms fall back to `0`. These fields also carry nullable customer credit limits. A party-specific `customer_credit_limit` overrides its customer group's `credit_limit`; absent both means unlimited and explicit `"0.00"` allows no new on-account amount. Owner/accountant may configure and view limits; cashier responses redact configured limits. Cashier identity/role changes that would implicitly clear existing books-only party controls are forbidden.

`POST /api/sales` and `POST /api/sales-work/{id}/fulfillments` enforce positive posted open receivable AR plus the proposed on-account amount inside their posting transaction. Accepted orders, reservations, supplier AP, and unapplied deposits are excluded. A breach returns `409` with available-credit information. Only an owner may send `credit_override_reason` (1–500 chars) for an actual breach; override rows and audit facts retain limit, prior exposure, proposed amount, actor, reason, and posted document. Overdue receivables remain warning-only; they do not add a second block.

Authenticated staff may read `GET /api/pricing/groups`, `GET /api/customer-groups`, `GET /api/pricing/items/{variant|service}/{id}`, and `GET /api/pricing/resolve?party_id=&item_kind=&item_id=`. Owners/accountants may create or patch pricing/customer groups and replace item pricing with `PUT /api/pricing/items/{kind}/{id}`. Prices are positive scale-2 decimal strings. Resolution order is the party's active customer-group price, active default-group price, item base price, then `manual` with a null price. Pricing-group, customer-group, item-pricing, and party-policy writes lock and record actor plus authoritative before/after policy state in the same transaction; concurrent item replacements serialize on the item, default-group selection uses an advisory transaction lock, and every implicit prior-default demotion has its own audit event. An audit failure rolls the policy write back. Removing a party role clears controls that are no longer compatible with that role.

When a saved price resolves, cashiers must post that exact value; the server rejects overrides with `403`. Owners/accountants may override. When no saved price resolves, the existing positive manual-price workflow remains available to every role that may post a sale. Discount behavior is unchanged; no promotion stacking or new rounding policy is implied.

`GET/POST /api/promotions`, `GET/PATCH /api/promotions/{id}`, `POST /api/promotions/preview` — staff read; owner/accountant writes. Deterministic automatic promotions with a no-write preview; automatic promotions cannot coexist with manual document discounts.

Preview body: `{party_id, lines: [{item_kind, item_id, gross, discount_amount?, discount_percent?}], manual_discount_amount?}`. Response `{discount, net, token, promotions_applied, promotions_replaced_by}`: `discount`/`net`/`token` always describe what the active promotions would give (so an owner/accountant manual replacement can still send the token); `promotions_applied` is `false` and `promotions_replaced_by` is `"line_discount"` when any line discount is positive (promotions will not apply and no token is needed) or `"manual_discount"` when only a manual discount is positive (replacement rules apply); both are `true`/`null` otherwise.

Variant `tracking_mode`:

- `serialized` requires `required_identifier_kind` `imei` or `serial`
- `quantity` forbids identifier kind (accessories)

IMEI unique globally (string digits, leading zeros preserved). Serial unique per `manufacturer_scope`. Dual IMEI = two `imei` rows on one device.

### Unit conversion

`GET /api/catalog/unit-profiles` returns quantity-variant base-unit profiles and immutable pack versions. `POST /api/catalog/conversions/validate` accepts `{ "pack_version_id", "quantity" }` and previews exact stock quantity for an active pack; it rejects unconfigured variants and nonrepresentable whole/measured quantities.

`GET/POST /api/catalog/base-units`, `PATCH /api/catalog/base-units/{id}` — staff read; owner/accountant writes. `POST /api/variants/{id}/packs` and `POST /api/catalog/packs/{id}/versions` — owner/accountant; packs are immutable versions. `GET/POST /api/services`, `GET/PATCH /api/services/{id}` — staff read; owner/accountant writes.

Sales and purchases may send optional `pack_version_id` on quantity accessory lines. Omission keeps stock-unit entry. With a pack, `quantity` and entered unit price/cost belong to transaction unit; document `quantity` remains exact stock quantity and `line_amount` remains rounded entered transaction quantity × entered transaction unit price/cost. A superseded immutable pack version remains postable. Posted identity exposes pack ratio, transaction quantity, posting-time `stock_precision_class`, and for sales `transaction_unit_price`; sale/purchase return entry remains stock-unit quantity and does not expose original transaction quantity. Returns enforce precision from original immutable identity, not current variant configuration: missing/null legacy precision remains returnable to original remaining entitlement, while new whole-stock originals require integral returns.

### Documents

`GET /api/home-summary` returns `sales_total` (QAR money string), `transactions`, and `available_devices` for staff Home. Sales are sale documents with `posted` status from the current Asia/Qatar business day, after line discounts; reversed documents and sale returns are excluded. Devices count only `available` units. The aggregate is not limited by the document or device list-page caps.

`GET /api/documents?doc_type=` list (limit 200).

`GET /api/documents/page?scope=&search=&date_from=&date_to=&oldest_first=&offset=&limit=` returns `{rows: DocumentSummary[], has_more}` for the Sales and Purchasing registers. Scope is `sale`, `sale_return`, `purchases` (supplier purchases plus individual buybacks), `supplier_purchase`, `customer_purchase`, or `purchase_return`. Search covers document number, current party name, walk-in customers and frozen line identity; inclusive dates use the Asia/Qatar business day. The default page is 50, maximum 100, and offsets start at zero. Filters and sort apply before paging; clients should reset offset when these change. Cashiers may use only sale scopes. The existing list endpoint remains capped for legacy callers.

The page also returns `business_date` (`YYYY-MM-DD`, Asia/Qatar), the day used to classify overdue rows. Every `DocumentSummary` (register page, legacy `GET /api/documents` and party activity) carries live receivable state:

| Field | Meaning |
| --- | --- |
| `outstanding_amount` | Money string: the sum of open receivable `open_amount` for a sale (`"0.00"` when settled or never on account); `null` for every other document type. |
| `due_on` | Earliest receivable due date of an on-account sale; otherwise `null`. |
| `payment_state` | `paid`, `partially_paid`, `unpaid`, `overdue` or `not_applicable`. |
| `reversed` | A posted reversal references this document (or its status is `reversed`). |
| `has_returns` | At least one posted sale return references this sale. |

`payment_state` rules, in order: non-sale, reversed or zero-total documents are `not_applicable` (reversal zeroes the original open amount, so a reversed sale is never `paid`); a sale with no receivable entry or a fully settled one is `paid`; an open receivable past `due_on` is `overdue`; an open amount at least the sale total is `unpaid`; otherwise `partially_paid`. "Paid" means the receivable is settled by receipts, deposits, credit notes, returns or trade-in offsets, not proof of cash. These are live facts, unlike the frozen `render_document`. Cashiers receive the same values.

`GET /api/documents/page` also accepts `payment_state=open|overdue|paid` (sale scope only; any other scope or value is `400 validation`). The filter runs in SQL before `OFFSET/LIMIT`, so pages and `has_more` are exact slices of the filtered register. `open` is `unpaid` plus `partially_paid` (never `overdue`); reversed and zero-total sales match no filter. Migration `0080` adds a partial index on open receivables by document for this predicate.

`GET /api/documents/sales-summary?date_from=&date_to=` returns the invoice register cards: `{business_date, currency: "QAR", date_from, date_to, open: {count, amount}, overdue: {count, amount}, paid: {count, amount}}`. Buckets follow the `payment_state` rules above with the same inclusive Asia/Qatar date filter as the register (search is not applied). `amount` is the summed outstanding for `open`/`overdue` and the summed invoice totals for `paid`; reversed and zero-total sales are excluded. Requires `sales_document_read`; cashiers receive the same values.

#### Activity timelines

`GET /api/documents/{id}/activity` (sale invoices only; other types are `404`) and `GET /api/sales-work/{id}/activity` (quotes and orders; held carts are `404`) return `ActivityEvent[]` oldest first: `{at, kind, label, actor_name?, detail?, document_id?}`. Events are derived from existing records, never stored separately:

| Invoice `kind` | Source |
| --- | --- |
| `draft_created`, `posted` | Consumed invoice draft; document posting (detail: total, "from a saved draft", "from quote Q-…") |
| `pdf_generated`, `emailed` | Staff artifact requests; document deliveries with purpose `document` (detail: Queued/Sent/Delivered/Bounced/Failed/Not sent) |
| `reminder_sent` | Payment reminders (detail: outstanding at request and delivery state) |
| `public_link_created`, `public_link_viewed`, `public_pdf_downloaded`, `public_link_revoked` | Share links and their view/download counters |
| `payment_received`, `deposit_applied`, `credit_applied` | Allocations against this invoice's receivable |
| `return_posted`, `credit_note_issued`, `reversed` | Posted returns, issued credit notes and the reversal linked to this invoice |

Quote kinds are `created`, `issued` (detail `Revision n`), `sent` (quote approval deliveries), `accepted` ("Accepted by customer" for a customer receipt), `declined` (staff see the recipient and reason), `revised`, `link_revoked`, `cancelled`, `converted` (with the invoice number) and `pdf_generated`. Customer views of a quote link are not recorded, so there is no quote `viewed` event. No cost, journal, internal memo or audit payload is returned. `document_id` links a related document only when the viewer's role may open it (cashiers get no link to credit notes or reversals). Requires `sales_document_read`.

#### Payment reminders

`POST /api/documents/{id}/reminders` `{idempotency_key, recipient_email, message?}` queues one reminder email for a posted, unreversed sale invoice with an open receivable. It returns `201` with `PaymentReminder` `{id, document_id, delivery_id, recipient_email, outstanding_amount, due_on, message, created_at, created_by_name, delivery_status, replayed}`; an exact replay returns `200` with `replayed: true`, and a changed payload under the same key is `409 idempotency_mismatch`. The recipient is normalized to lower case; `message` is trimmed, at most 1000 characters, newlines only. Refusals: `409 reminder_not_eligible` (paid, reversed, unposted or no receivable) and `409 reminder_too_soon` (a reminder to the same recipient for this invoice within the last hour). `GET /api/documents/{id}/reminders` lists the latest 100. Both require `sales_document_read` and `delivery_request` (all roles).

The reminder is an ordinary document delivery with purpose `reminder`: the invoice PDF (business default template and paper) is rendered and attached by the existing worker, and nothing is sent synchronously. The frozen plain-text body names the invoice number, the outstanding amount and the due date (with the optional staff message and shop name). Immediately before the provider call the dispatch guard rechecks the invoice and suppresses the delivery (`invoice_paid`, `reminder_outdated` when the outstanding amount changed since the request, or `document_no_longer_eligible`).

#### Public invoice links

`POST /api/documents/{id}/share-links` `{idempotency_key, expires_in_days?}` (1–90, default 30) creates a bearer link for a posted, unreversed sale invoice and returns `201` with `InvoiceShareLink` plus `url` = `{KHANECT_PUBLIC_APP_URL origin}/i/{business}/{invoice}#token={secret}` and `replayed: false`. The secret is returned only once: an exact replay returns `200`, the same link and `url: null` (revoke and create a new link if the response was lost); a changed payload is `409 idempotency_mismatch`. Reversed or non-sale documents are `409 share_link_not_eligible`; a missing or invalid public app URL is `503`. `GET /api/documents/{id}/share-links` lists the latest 100 `{id, document_id, state: active|expired|revoked, created_at, expires_at, created_by_name, revoked_at, revoked_by_name, first_viewed_at, last_viewed_at, view_count, last_downloaded_at, download_count}`; `POST /api/documents/{id}/share-links/{link}/revoke` (no body) revokes permanently and is idempotent. All three require `sales_document_read` and `delivery_request` (all roles, including cashiers, who can already read and email sale invoices).

Public routes (no staff cookie or CSRF; exactly one `Authorization: Bearer {secret}`):

- `GET /api/public/businesses/{business}/invoices/{id}` → `{business_id, invoice_id, document_number, render_document, render_document_sha256, payment_state, outstanding_amount, due_on, business_date, currency, link_expires_at, pdf: {template, paper}}`. `render_document` is the frozen issued snapshot (no staff memo, costs, journal or settlement detail); payment fields are live. Each call increments the view counter.
- `GET /api/public/businesses/{business}/invoices/{id}/pdf` → the verified immutable PDF artifact for the business default template and paper (`attachment; filename="invoice-{number}.pdf"`), rendered once through the shared bounded renderer (with the invoice's frozen logo, loaded by id and exact hash like the delivery worker) and reused afterwards; `503 document_delivery_unavailable` when no renderer is configured and no artifact exists. Each call increments the download counter.
- `GET /api/public/businesses/{business}/invoices/{id}/logo` → the logo frozen in the issued snapshot the link is bound to (`render_document.issuer_presentation.logo`), loaded by its frozen asset id and exact SHA-256, never the business's current logo. It mirrors the public quotation logo route: same bearer proof and link checks as the view, but verify-only, so neither the view nor the download counter changes. The image carries its stored raster `Content-Type`, an `ETag` of the hash and `Content-Security-Policy: default-src 'none'; sandbox`. A valid link to an invoice that froze no logo returns a plain `404 not_found` (not `invoice_link_unavailable`).

Unknown, malformed, duplicate, expired, revoked, other-business or other-invoice tokens, and invoices reversed after the link was created, all return the same `404 invoice_link_unavailable`. Expiry and revocation are decided again on the database clock after the invoice lock is taken, so a link that expires while a request waits is neither served nor counted. Every public response, including errors, carries `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`.

`GET /api/documents/{id}/returns` returns every posted return linked to a sale or purchase origin as full document views, newest first. This is the source for return-form remaining-quantity previews; a capped register page must never be used to infer that an origin has no prior returns. Staff may read sale returns; purchase-origin history remains unavailable to cashiers. As with posting, the server revalidates entitlements transactionally.

`GET /api/documents/{id}` full view: lines, journal_lines, settlements, `original_on_account`, `tax_status`, `tax_applied`.

`original_on_account` is a money string: the posted on-account AR/AP subledger `amount` when the journal recorded `on_account`. It keeps that original signed credit after receipts, allocations, and trade-in offset. Returns and reversals are negative. It is not current `open_amount` and not line total minus tender (discounts and trade-in offsets would make that wrong). Documents that did not post on-account credit, including receipts/payments, return `"0.00"`. Cashiers receive this field; `unit_cost` and `journal_lines` stay redacted. Recorded `settlements` still omit `on_account` (subledger, not cash tender).

Each line includes `identity`: `{ recorded_at_posting, product_name, variant_name, sku, imeis, serial, serial_manufacturer_scope, service_name, stock_precision_class? }`. New origin posts freeze catalog/identifier text and applicable stock precision at posting. Sale/purchase returns and linked reversals copy the source line `identity_snapshot` verbatim, including SQL NULL (`recorded_at_posting=false`). They do not recapture current catalog or identifiers. `recorded_at_posting=false` means no snapshot (pre-`0008` rows or copied NULL); clients must not treat current catalog as original. Identity has no cost or GL fields. Cashiers still receive identity on allowed documents. Receipt party names are live catalog values labeled as current.

New sale lines also include nullable `pricing`: `{ source_type, source_label, price_group_id, configured_price, final_unit_price, overridden }`. This immutable snapshot records the server-selected source and override decision at posting; changing later pricing configuration does not alter old documents. Historical and non-sale lines may return null.

Cashiers may list/get only `sale`, `sale_return`, `customer_receipt`, `customer_deposit`, `customer_deposit_refund`, `cash_movement`, `warranty_claim`. Other types, including `?doc_type=` filters they cannot view, return `forbidden`. Cashier document JSON (GET list/detail, POST create, and idempotent replay of those posts) omits `unit_cost` (`null`) and returns empty `journal_lines`.

Posted documents are immutable. Corrections are new linked documents. Do not backfill identity onto historical lines.

### Purchase

`POST /api/purchases`

```json
{
  "idempotency_key": "po-1",
  "period_id": "…",
  "party_id": "…",
  "source": "supplier",
  "memo": "",
  "devices": [{
    "variant_id": "…",
    "condition": "new",
    "unit_cost": "2000.00",
    "identifiers": [
      {"identifier_type": "imei", "value": "356938035643809"},
      {"identifier_type": "imei", "value": "356938035643817"}
    ]
  }],
  "accessories": [{
    "variant_id": "…",
    "quantity": "2",
    "unit_cost": "60.00"
  }],
  "settlements": [
    {"method": "on_account", "amount": "2120.00"}
  ]
}
```

`source`: `supplier` (party must be supplier) or `individual` (buyback; on-account requires `is_supplier`).

Settlements must equal line total. Methods: `cash`, `card_terminal` (requires `terminal_reference`, never PAN), `bank_transfer`, `on_account`. Optional `cash_session_id` only for `cash`.

Posts device rows + identifiers, stock_cost_events, inventory GL, AP/cash/card/bank, in one transaction. Device cost is specific identification.

### Sale

`POST /api/sales`

```json
{
  "idempotency_key": "si-1",
  "period_id": "…",
  "party_id": "…",
  "discount_amount": "0.00",
  "warranty_policy_id": null,
  "customer_reference": "PO-1234",
  "customer_notes": "Deliver to gate 2",
  "lines": [
    {"kind": "device", "device_id": "…", "unit_price": "3000.00"},
    {"kind": "accessory", "variant_id": "…", "quantity": "1", "unit_price": "200.00", "pack_version_id": "…"},
    {"kind": "service", "service_id": "…", "unit_price": "100.00"}
  ],
  "settlements": [
    {"method": "cash", "amount": "1000.00"},
    {"method": "card_terminal", "amount": "500.00", "terminal_reference": "TERM-9"},
    {"method": "on_account", "amount": "1800.00"}
  ]
}
```

On-account requires a customer party. Discount is explicit contra-revenue; settlements equal gross − discount. Pack accessory prices never reuse stock-unit price groups. No pack-specific saved-price contract exists yet, so a cashier pack-price request fails `403` before any document, stock, journal, or settlement write. Owner/accountant may enter an authorized transaction-unit price; its immutable pricing snapshot is `transaction_unit_manual`, `overridden: true`, and document posting records actor audit. Accessory COGS uses **provisional** moving weighted average (review before real business use). Device COGS uses the device `current_cost`. Services do not move stock. Sold devices snapshot warranty text/duration from settings or `warranty_policy_id` (not legal guidance). Concurrent double-sale of one device is rejected (`conflict`). Duplicate `device_id`, accessory `variant_id`, or `service_id` in one sale request is `validation_failed`. Accessory issue that exhausts on-hand quantity posts the remaining aggregate value as COGS/stock (not rounded average × qty).

**Customer reference and notes.** Optional `customer_reference` (customer PO or reference, at most 200 characters, single line) and `customer_notes` (customer-visible, at most 2000 characters, newlines allowed) are trimmed; blank means none. When either is present the sale captures them once into an immutable presentation row before commit, and the issued `render_document` gains `"presentation": {"customer_reference": "…" | null, "customer_notes": "…" | null}`; the detailed PDF lists them as "Customer reference" and "Notes" under references (the simple receipt template does not show references). `memo` stays internal and never reaches the customer document. Omitted fields leave the request hash, render JSON and digest exactly as before. Accepted-order fulfillment rejects these fields (`400`); its accepted offer already carries the customer reference. Trade-in sales accept them as direct sales.

**Payment terms / due date override (0081).** Optional top-level `payment_terms_days` (integer 0–3650) or `due_on` (`YYYY-MM-DD`, from the invoice's business `transaction_date` up to 3650 days later), never both, overrides the customer's effective terms for this invoice. Any staff role may send it. It requires a customer party (walk-in or supplier-only `400`) and is rejected on accepted-order fulfillment (`400`; the accepted offer carries terms). The days and the effective due date (date + days, or the explicit date and its day count) are captured once in immutable `document_payment_terms_overrides` (with `override_kind` and actor) and audited as `sale.payment_terms_override` with the customer's replaced effective terms. An on-account receivable gets `payment_terms_days_snapshot`, `due_on` and `payment_terms_snapshot_source: "invoice_override"`; the issued `render_document.terms` is `{payment_terms_days, due_on, provenance: "invoice_override"}` even when the invoice is fully paid. Omitted fields keep the request hash, receivable terms (`captured_at_posting`) and render JSON exactly as before.

**Line discounts (0081).** A direct sale line may carry `discount_amount` (money, > 0 and ≤ the line amount) or `discount_percent` (> 0 and ≤ 100, at most two decimals; converted to money as line amount × percent / 100 with half-away rounding at 2 decimals, and rejected when that rounds to zero), never both; `"0.00"` is rejected, so omit the field for no discount. Any staff role may send them; no reason is required and the actor and lines are audited as `sale.line_discounts`. Any line discount replaces automatic promotions for the whole invoice: promotions are not evaluated, `promotion_preview_token` is not needed (ignored if sent) and `manual_discount_reason` is rejected. Top-level `discount_amount` may be combined and is allocated by largest remainder over each line's amount after its line discount. The cashier saved-price rule is unchanged (a changed saved `unit_price` is still `403`). Each line's pricing snapshot records `discount_entitlement` (line discount plus its share of the document discount), `net_entitlement`, `line_discount_amount` and, for a percent, `line_discount_percent`; `render_document.lines[]` gain `line_discount_amount`/`line_discount_percent` only on discounted lines, `amounts.discount` is the total of all discounts, and the detailed and simple PDFs print "Line discount QAR …" under the unit price. Journal: revenue at gross, one debit to `contra_revenue_discounts` for the total discount (same as the manual discount); COGS and stock unchanged. Accepted-order fulfillment rejects line discounts (`400`). Returns and credit notes use the discounted net entitlement. Omitted fields keep hashes and render JSON unchanged.

**Posting an invoice draft.** The body may also carry top-level `"draft_id": "…"` and `"draft_version": 3` (both or neither; otherwise `400 invoice_draft_link_invalid`). They are removed before the strict `SaleRequest`, and they join the idempotency payload only when present, so unlinked requests keep their existing hashes. Order inside one transaction: idempotency lock (an exact replay returns the original document before any draft check), then the draft row lock with visibility, open status and version checks, then date admission and the full sale validation, then the draft consume. A missing or out-of-scope draft is `404`; a posted or discarded draft is `409 invoice_draft_closed`; a different version is `409 invoice_draft_changed`. Any failure (price, credit, stock, period, date) rolls back and leaves the draft open. The draft carries no authority: the submitted sale is what posts, and the server never reads draft content while posting.

### Invoice drafts

Server-saved, non-posting working state for the invoice editor. Owner and accountant see and edit every draft; a cashier sees and edits only drafts they created, and other drafts are `404`. Reads need `SalesDocumentRead`; writes need `SalesDocumentWrite`. Only create, discard and consume are audited; autosave updates are not.

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/invoice-drafts/page?mine=&search=&cursor=&limit=` | `{items: InvoiceDraftSummary[], next_cursor}`; open drafts only, newest save first; default 50, max 100; `mine=true` narrows owner/accountant lists; search covers party name, customer reference and creator username |
| POST | `/api/invoice-drafts` | `{idempotency_key, content}` → `201 InvoiceDraftView`; same creator + key + content replays, changed content is `409 idempotency_mismatch` |
| GET | `/api/invoice-drafts/{id}` | `InvoiceDraftView` (any status) |
| PUT | `/api/invoice-drafts/{id}` | `{expected_version, content}` → `InvoiceDraftView` with `version + 1`; stale version `409 invoice_draft_changed`, closed draft `409 invoice_draft_closed` |
| DELETE | `/api/invoice-drafts/{id}?expected_version=` | Soft discard → `204`; repeating a discard is `204`; a consumed draft is `409 invoice_draft_closed` |

`content` (unknown fields rejected; every field optional except a line's `kind`):

```json
{
  "party_id": "…", "memo": "internal", "discount_amount": "5.00",
  "manual_discount_reason": null, "warranty_policy_id": null,
  "customer_reference": "PO-1234", "customer_notes": "Deliver to gate 2",
  "payment_terms_days": 45,
  "lines": [{"client_line_id": "l1", "kind": "service", "service_id": "…",
             "device_id": null, "variant_id": null, "quantity": "1",
             "unit_price": "100.00", "pack_version_id": null,
             "discount_percent": "10"}]
}
```

Validation is syntax only: ids are non-empty, money/quantity strings parse, memo ≤500, customer reference ≤200 (single line), notes ≤2000, at most 200 lines, content ≤256 KiB. Optional `payment_terms_days` (0–3650) or `due_on` (`YYYY-MM-DD`), not both, and per-line `discount_amount` (non-negative money) or `discount_percent` (0–100), not both, are saved for the editor (0081); a zero line discount is accepted while editing, and the due date and positive discounts are checked only when the sale posts. These fields are omitted from stored content when absent, so earlier content hashes hold. Any line with both quantity and unit price, and the running estimate of complete lines, must fit the stored `NUMERIC(20,2)` estimate (at most 999999999999999999.99); a larger amount is `400 invoice_draft_amount_too_large`. There are no catalog, price or stock lookups; `party_id` must exist. Drafts never store period, settlements, `transaction_date`/`backdate_reason`, promotion tokens or credit override reasons; those are chosen at review and sent with the sale.

`InvoiceDraftView`: `id, status (open|consumed|discarded), version, party_id, party_name (current), content, line_count, estimated_gross (sum of complete lines before discount, null while any line is incomplete), created_by_user_id, created_by_name, updated_by_user_id, created_at, updated_at, consumed_document_id, consumed_document_number, consumed_at, discarded_at`. `InvoiceDraftSummary`: `id, status, version, party_id, party_name, customer_reference, line_count, estimated_gross, created_by_user_id, created_by_name, created_at, updated_at`. Continue a page with the returned cursor and unchanged filters.

### POS held carts

Server-saved Sell working state in `pos_held_carts` (0082), separate from invoice drafts and legacy `sales_work.held_cart`. Authenticated staff use their tenant pool; reads require `SalesDocumentRead`, writes require `SalesDocumentWrite`. Cashiers access their own carts; owner/accountant access all. Missing and out-of-scope IDs return `404`. Holding, editing, fetching/resuming and discarding have no stock, ledger, receivable, settlement or reservation effect. Only create/discard/consume are audited, with metadata and no tender contents.

| Method | Route | Request → response |
| --- | --- | --- |
| POST | `/api/pos-held-carts` | `{idempotency_key, content}` → `201 PosHeldCartView`; same creator/key/canonical creation content returns the current View even after edits/closure; changed creation content → `409 idempotency_mismatch`; service quantity must be absent/null or equal to 1; another nonnegative decimal quantity → `400 pos_held_cart_service_quantity_invalid`; card-number runs (13–19 digits, including spaces/dashes) in memo, manual-discount reason or terminal reference → `400 validation_failed` |
| GET | `/api/pos-held-carts/page?mine=&search=&cursor=&limit=` | `{items: PosHeldCartSummary[], next_cursor}`; open only; default 50, range 1–100; `mine=true` narrows owner/accountant scope; literal customer/creator search applies before paging |
| GET | `/api/pos-held-carts/{id}` | `200 PosHeldCartView`, including closed states |
| PUT | `/api/pos-held-carts/{id}` | `{expected_version, content}` → `200 PosHeldCartView`, version +1; stale CAS → `409 pos_held_cart_changed`; closed → `409 pos_held_cart_closed`; service quantity and card-number validation/errors match held-cart POST |
| DELETE | `/api/pos-held-carts/{id}?expected_version=` | Soft discard → `204`; stale open-cart version → `409 pos_held_cart_changed`; repeating discard → `204` without another version/audit; consumed → `409 pos_held_cart_closed` |

Strict versioned content (unknown fields rejected at every level):

```json
{
  "schema_version": 1, "party_id": "…", "memo": "internal",
  "discount_amount": "5.00", "manual_discount_reason": null,
  "warranty_policy_id": null,
  "lines": [{"client_line_id": "l1", "kind": "accessory", "variant_id": "…",
             "quantity": "2", "unit_price": "100.00", "pack_version_id": "…",
             "discount_percent": "10"}],
  "tender_intent": [{"method": "cash", "amount": "50.00", "cash_session_id": "…"},
                    {"method": "card_terminal", "amount": null, "terminal_reference": "REF-1"}]
}
```

Require schema version 1 and 1–200 lines. Each line requires a unique nonempty `client_line_id` (≤64 bytes), kind (`device|accessory|service`) and saved decimal-string `unit_price`. Optional IDs are nonempty and ≤128 bytes; device lines retain device/variant IDs, accessory lines variant/pack IDs, service lines service IDs. Missing item IDs remain editable; unavailable IDs are preserved for client rehydration/correction. Money is nonnegative with ≤2 decimals; optional device/accessory quantity is nonnegative with ≤4 decimals; a service quantity must be absent, null or 1, otherwise `400 pos_held_cart_service_quantity_invalid`; line discount amount/percent are mutually exclusive and percent is ≤100. Memo and manual-discount reason are ≤500 characters (memo allows newlines) and must not contain a card number (13–19 digits, spaces/dashes allowed): `400 validation_failed`. Content is ≤256 KiB. Estimated gross uses complete lines before discounts, null while an item/quantity is missing; overflow or estimates beyond `NUMERIC(20,2)` return `400 pos_held_cart_amount_too_large`. Validation is syntax only, without stock/price/catalog locks; a supplied party must exist.

Tender intent is optional and may be incomplete or unbalanced: at most one entry each for `cash`, `card_terminal`, `bank_transfer`, `on_account`; planned amounts may be absent/null or nonnegative money strings. `terminal_reference` is card-only, ≤80 bytes without control characters; `cash_session_id` is cash-only. Intent proves no payment. Never persist PAN, payment credentials, cash received/change, credit authorization, promotion tokens, accounting period, transaction date/backdate reason or location. On resume the client must refresh item labels/serials, pack conversion and price-confirmation flags and review payment; retain a saved till only after checking that it is currently open and permitted, otherwise require selection. Hold does not validate a till or reserve any resource.

`PosHeldCartView` uses the same fields as `InvoiceDraftView`, with the content above. `PosHeldCartSummary`: `id,status,version,party_id,party_name,line_count,estimated_gross,created_by_user_id,created_by_name,created_at,updated_at`. Paging uses descending `(updated_at,id)` cursors and `limit+1`; continue with unchanged filters and reset the cursor when filters change. Invalid JSON/content/query input returns `400`; expected versions must be positive.

**Completion through `POST /api/sales`:** top-level `held_cart_id` and `held_cart_version` are both present or both absent (nonempty bounded ID and positive integer), and mutually exclusive with `draft_id`/`draft_version`; invalid linkage is `400 pos_held_cart_link_invalid`. Link fields join the idempotency hash only when present, preserving existing unlinked hashes. In one transaction: idempotency lock/replay, visible open cart `FOR UPDATE` and version check, all existing date/period/price/promotion/credit/stock/tender validation, exactly one consume CAS with document/actor/time and audit, then commit. Any failure rolls back everything and leaves the cart open. Exact replay returns the original document before cart-state checks and does not consume again; another command receives `409 pos_held_cart_closed`. Submitted sale content remains authoritative. Resume alone does not consume; GET after an uncertain post exposes the consumed invoice. Legacy sales-work carts retain their existing rows, authorization, APIs and lifecycle without conversion or consumption changes.

### Returns

`POST /api/sales/returns` — original sale id, devices/accessories/services from that invoice only. Quantity and invoice remaining gross are capped. Accessory precision comes from original immutable identity; legacy missing/null precision does not acquire later whole-stock restrictions. Duplicate `device_id` / `variant_id` / `service_id` in one request is `validation_failed`. Returned net is cumulative rounded entitlement minus prior entitlement so partial discounted returns cannot exceed original net. On-account settlement cannot exceed remaining open AR on the original sale (`conflict`); remainder must be cash/card refund tender. Device status becomes `return_hold` (not available). Inventory/COGS reverse at **original line cost**. Hold is not a write-off.

`POST /api/devices/{id}/release-hold` — available, no GL.

`POST /api/devices/{id}/write-off` `{idempotency_key, period_id, memo}` — from `available` or `return_hold`; Dr opex Cr inventory.

`POST /api/purchases` duplicate accessory `variant_id` in one request is `validation_failed`.

`POST /api/purchases/returns` — devices must still be `available`. Accessory returns lock the variant and cannot exceed current on-hand. Accessory precision comes from original immutable identity; legacy missing/null precision does not acquire later whole-stock restrictions. Inventory is relieved at current pooled book value (`accessory_issue_value`); supplier settlement stays the original purchase entitlement; any valuation difference posts to `cogs_accessory`. Duplicate device/variant IDs in one request are rejected. On-account return cannot exceed remaining open payable; otherwise settle/refund explicitly.

### Trade-in

`POST /api/trade-ins`

Party must be customer **and** supplier. Nested `purchase` (individual buyback) and `sale` with **separate** valuations. `offset_amount` must be covered by on-account payable on the purchase and on-account receivable on the sale. Remaining cash/card is on each nested document. Offset posts Dr AP Cr AR and allocates subledgers. Sale revenue is not netted.

Replay key is on the sale document; `linked_document_id` points at the purchase.

### Receipts, payments, deposits, advances

`POST /api/receipts` — customer; Dr cash/bank/card Cr AR. `allocations[].document_id` = open sale/receivable for **that party** (document + kind + party). Does not create revenue.

`POST /api/payments` — supplier; Dr AP Cr cash/bank/card.

`POST /api/deposits` — Dr cash Cr customer deposits (liability). Not revenue. Optional allocations apply deposit to a receivable (Dr deposits Cr AR).

`POST /api/deposits/refunds` — reverse unallocated deposit to cash/bank. Refund is capped at the party's positive unallocated deposit (locked). Allocations must equal the refund amount; omitted allocations auto-apply FIFO. Concurrent refunds of the same balance: one posts, the rest `conflict`.

`POST /api/advances` / `POST /api/advances/refunds` — supplier advance asset; allocate to payable without double expense. Advance refunds use the same unallocated cap, allocation, and concurrency rules as deposit refunds.

Money documents cannot use `on_account`. Allocation cannot exceed open amounts (`conflict`).

`GET /api/parties/{id}/statement` — subledger lines for that party (owner/accountant). Includes original `amount` and `open_amount`.

`GET /api/parties/{id}/open-documents?entry_kind=` — party-scoped documents with **positive `open_amount` only** (subledger, not original gross). `entry_kind`: `receivable` | `payable` | `customer_deposit` | `supplier_advance`. Staff may call it. Cashiers are limited to `receivable` and `customer_deposit` (receipt/deposit allocation). Does not include journal/GL lines or original `amount`. Server allocation guards stay authoritative.

### Devices

`GET /api/devices?imei=&serial=&status=&variant_id=`

`GET /api/devices/page?imei=&serial=&status=&variant_id=&cursor=&limit=` returns `{items: DeviceView[], next_cursor: string | null}` ordered by device ID. `limit` defaults to 50 and must be 1–100; pass the returned cursor with the same filters to continue. An exact IMEI or serial filter, status filter and exact `variant_id` (model) filter apply before paging; the invoice and quote editors' unit picker uses `variant_id` with `status=available`. An empty or longer than 128-byte `variant_id` is `400`; an unknown one returns no items. Index `devices (variant_id, status, id)` (0081) serves it. The device register uses this route; the older list route remains available with its 200-device cap for existing workflows.

`GET /api/devices/{id}` includes `warranties[]` snapshots (`not_legal_guidance=true`). Cashier list/detail responses set `acquisition_cost` and `current_cost` to null. Owner/accountant receive both cost fields.

`GET /api/device-warranties` staff legacy list of device snapshots for claim notes, capped at 200 records.

`GET /api/device-warranties/page?search=&status=&cursor=&limit=` is a staff read against the authenticated selected-business pool. It returns `{items: [{snapshot: DeviceWarrantyView, device: {id, identifiers}}], next_cursor}` with saved coverage/status/dates and cost-free device identity. It has no global or per-device 200-record cap. `limit` defaults to 50 and must be 1–100; `status` is `none`, `active`, `expired` or `voided`. Trimmed, case-insensitive literal substring search (up to 200 UTF-8 bytes) matches saved coverage or identifier type/value/manufacturer scope, not the current policy text. `%` and `_` are literal, not wildcards. Filters apply before newest-first `(created_at, id)` cursor paging; identifier context is fetched in one batch, not per record.

Pass a URL-encoded returned cursor with unchanged search/status; reset it when filters change. Page size may change without resetting that position. Invalid status, cursor or limit receives 400. Device context omits acquisition/current costs for every role. The legacy endpoint and claim posting/active-warranty validation remain unchanged; snapshot reads retain `not_legal_guidance=true`.

`POST /api/devices/{id}/identifier-corrections` `{identifier_id, new_value, manufacturer_scope, reason}` — audit row; uniqueness still enforced.

### Cash sessions and card settlement

One open till at a time.

`GET /api/cash-sessions` and the POS bootstrap include every open till plus the cashier's own past tills; another person's closed tills stay hidden. The Sell bootstrap includes every open till for all staff. Any staff member may attribute cash settlements to the open till, whoever opened it. Cashier detail and reconciliation reads, cash movements and close remain limited to tills they opened; another person's till returns `404`. Owners and accountants retain the shop-wide view. The list response fields are unchanged; counted cash, expected cash and variance remain null until close.

`POST /api/cash-sessions` `{opening_cash}` — operational opening; no GL.

`POST /api/cash-sessions/{id}/movements` `{idempotency_key, period_id, kind: "in"|"out", amount}` — in: Dr cash Cr bank; out: reverse.

`POST /api/cash-sessions/{id}/close` `{idempotency_key, period_id, counted_cash, notes?}` — expected = opening + ins − outs + cash settlements on the session, including `purchase_return` and `supplier_advance_refund` inflows. Posted linked reversals of settlements **and cash movements** are excluded. Zero-variance close is still idempotent (payload includes `notes`; nullable document link). Replay with a different payload is `idempotency_mismatch`. Non-zero variance posts `cash_variance` to opex. Cash-settled documents and cash movements cannot be reversed after the till is closed (`conflict`). Close and reverse lock the related cash session so they serialize.

`GET /api/cash-sessions/{id}/reconciliation` — source-backed daily breakdown of opening cash, separately reported cash movements, signed session-linked cash settlements, expected/count/variance state, and drill-through source documents. Terminal settlements cannot carry a cash-session ID, so owner/accountant responses expose card collected, allocated settlement, and outstanding clearing as a separately labelled `shop_all_posted_history` scope with separate card sources; those values are never attributed to the till. Cashiers may read only their own session and receive `card_scope: unavailable_for_role` plus explicit `unavailable` card fields rather than protected accounting values or a misleading zero. A pending count/variance is returned as `pending`, not zero. This operational endpoint never closes an accounting period or posts an additional adjustment.

`POST /api/card-settlements` `{clearing_amount, fee_amount, bank_amount, terminal_reference}` — `bank + fee = clearing`. Allocates against locked inbound `card_terminal` settlements (matched by `terminal_reference` when supplied), capped by both remaining receipt sources and the current card-clearing ledger balance so card returns cannot be settled as new receipts. Records `card_settlement_sources`. Duplicate `terminal_reference` or over-settlement is `conflict`. Status `reconciled` only after source allocation. Card-settlement documents cannot be reversed until a source-unwind workflow exists (`conflict`). No PAN. No provider charge.

### Expenses, opening, reports

`GET/POST /api/expense-categories`, `PATCH /api/expense-categories/{id}` — owner/accountant-managed active category names mapped to active manual-posting operating-expense accounts. Names are case-insensitively unique. Rename, account change, or deactivation affects future selection only.

`POST /api/expenses` `{amount, settlements, category_id?, account_id?}` — default opex. An active category supplies its account; a supplied `account_id` must match it. Posted category name and account are snapshotted in `expense_document_categories`, so later category edits do not rewrite history. Control accounts remain forbidden.

`GET /api/due-queue?entry_kind=receivable|payable` — current positive subledger `open_amount` after allocations and reversals, with posted document/party drill-through, terms/due date, and `payment_terms_snapshot_source`. New postings return `captured_at_posting` (`accepted_quote_revision` for accepted-order fulfillment, `invoice_override` when staff overrode the terms on the invoice); pre-Phase-8 rows return `legacy_unknown` with null terms/date rather than a date inferred from later party policy. Cashiers may read receivables only; supplier payables remain owner/accountant-only. The queue is read-only and uses the existing receipt/payment allocation paths; it creates no revenue, expense, write-off, settlement, or balancing entry.

`POST /api/opening-balances` — extra GL `lines` plus optional devices/accessories. Inventory amounts come from stock intake, not extra inventory lines. AR/AP/customer-deposit/supplier-advance lines **require** `party_id` with matching customer/supplier role; those amounts are aggregated into subledger entries so GL and subledger stay reconcilable. Must balance after inventory is added. Quantity opening/purchase cannot be reversed after inbound qty was consumed, including when later negative stock events exist even if aggregate on-hand was replenished (`conflict`).

Reports (owner/accountant). Facts from posted journals only:

- `GET /api/reports/trial-balance?as_of=&format=csv`
- `GET /api/reports/general-ledger?account_id=&from_date=&to_date=`
- `GET /api/reports/profit-and-loss?from_date=&to_date=` (`format=csv`)
- `GET /api/reports/balance-sheet?as_of=` (`format=csv`) — `current_result` is unclosed P&L so the sheet balances; not a fabricated KPI
- `GET /api/reports/stock-valuation?format=csv` — available + return_hold + in-transit devices at current cost (in-transit rows carry the TRANSIT location so per-location reconciliations still sum to the global total); accessories remaining stock qty/value plus an optional exact active-pack equivalent only when exactly one active pack exists accessories remaining stock qty/value plus an optional exact active-pack equivalent only when exactly one active pack exists
- `GET /api/reports/ar` `GET /api/reports/ap` (`format=csv`)

Date filters are inclusive on `posted_at::date`.

Operational reports (all staff, with server-side role filtering):

- `GET /api/reports/operational/{sales|purchases|returns|dues|shifts|audit|stock_age}?from_date=&to_date=&location_id=&entry_kind=&cursor=&limit=` — returns `definition`, `availability` (`available`, `empty`, or `unavailable`), explicit `unavailable_fields`, applied filters, deterministic rows, and an opaque continuation cursor. Purchases and audit are owner/accountant-only; cashiers receive sale-return-only returns, receivable-only dues, their own shifts plus the shop's currently open till (date filters and pagination still apply), and no cost/margin/current-cost fields. Another person's closed till stays hidden from the cashier's Shifts report.
- `format=csv` exports the complete filtered result rather than the displayed page, rejects a supplied cursor, preserves the same role redaction, neutralizes spreadsheet formulas, and fails with `conflict` above 5,000 rows so filters must be narrowed.
- Sale and sale-return net values come from the posted revenue and contra-revenue journal effect, allocated proportionally across immutable item lines before location filtering, pagination, or export. Deterministic largest remainder uses immutable line order for cent ties. They are not cash collected. Category, stock unit, and optional pack/version/ratio/transaction-quantity facts come from immutable posting snapshots; location is the persisted stock-event location and is never inferred from today's shop selection.
- `GET /api/operational-alerts` — one-statement current snapshot of supported persisted conditions. Home's "Till is closed" alert appears only when no till is open in the shop, regardless of staff role or who opened it. Returned links open existing till, due, reorder, sales/fulfillment, or warranty workspaces. No forecast, automatic state change, provider call, or external notification occurs.
- `stock_age` reports exact serialized-device age only. Quantity-batch age and expiry remain explicitly unavailable until a lot/expiry model exists.

CSV (`format=csv`) uses RFC 4180 quoting (comma, quote, CR, LF) and prefixes formula-like text fields (`=`, `+`, `-`, `@`, tab) with `'`.

### Warranty

Configurable terms only. Not a workshop. Not legal guidance.

`GET/POST /api/warranty-policies`

`GET/POST /api/warranty-claims` `{warranty_id, notes}` — status `open`. `PATCH /api/warranty-claims/{id}` `{status: open|noted|closed, notes}`.

`GET /api/warranty-claims/page?search=&status=&cursor=&limit=` returns `{items, next_cursor}` newest first, with filters applied before paging. The default page is 50, maximum 100. Each item contains the claim, its saved device-warranty snapshot, and that device's identifiers so older claims remain identifiable beyond the legacy 200-row device/claim lists. Pass the returned cursor with unchanged filters to continue.

### Stocktakes, adjustments, transfers

`GET /api/stocktakes`, `POST /api/stocktakes`, `GET /api/stocktakes/{id}`, `PUT /api/stocktakes/{id}/counts`, `POST /api/stocktakes/{id}/rebase` — owner/accountant drafts, counts, and rebases; cashiers locked out. Drafts never post.

`POST /api/stocktakes/{id}/approve` `{expected_version, period_id, reason_code, note?, idempotency_key, surplus_costs?}` — owner only. Approval and posting are atomic in an open period. Rejects stale snapshots (rebase plus confirmed recount first) and repeat approval. Shortages debit dedicated `inventory_loss` (6200); surpluses credit dedicated `inventory_gain` (4200). Quantity shortages exhaust pool value through the established issue rule; surpluses use the current average, or an owner-supplied documented unit cost when no positive pool exists. Device shortages write off known devices; unknown serialized surplus is rejected and must enter through identifier-validated intake. Zero-variance approval records an audited approval with no stock or ledger effect. No generic reversal of the posted `inventory_adjustment` document.

`GET/POST /api/inventory/adjustments` — owner only. Standalone reasoned adjustments under the same valuation, reason-code (`count_correction`, `damage`, `loss`, `found_stock`, `other` with mandatory note), idempotency, lock-order, and audit rules as stocktake posting.

### Lots and expiry (opt-in, quantity variants only)

`GET/PUT /api/variants/{id}/lot-settings` `{lot_tracking, expiry_tracking, alert_window_days?}` — owner/accountant. Expiry tracking requires lot tracking. Cannot disable while identified or quarantined balances exist (plain legacy stock with no lot events does not block). The flag gates new-intake lot requirements only: quarantine and historical return identity persist from lot history after opt-out, and quarantined/expired stock can never be sold or dispatched (post-opt-out sellable excludes quarantined and expired identified balances). Attribution of quarantined stock appends a bounded quarantine-release event with no document or financial effect. Mixed identified/legacy transfer legs move scoped identity plus financial remainder without touching other transfers' lots.

Quantity intake (`POST /api/purchases`, `POST /api/opening-balances`, PO receipts, surplus adjustments/stocktakes) on lot-tracked variants requires real supplier lot facts (`supplier_lot_code`, plus `expiry_date` for expiry-tracked variants); missing facts are rejected, never fabricated. Existing stock stays legacy-unattributed.

`GET /api/variants/{id}/lot-balances` — identified lot balances plus quarantined (legacy/expired) pools. `POST /api/variants/{id}/lot-attribution` `{idempotency_key, location_id, supplier_id, supplier_lot_code, expiry_date?, quantity, reason}` — same key + same payload replays the original lot (200); same key + different payload conflicts (409); retries never double-attribute — audited legacy → real-lot attribution with no aggregate stock/value change. `GET /api/inventory/lot-alerts` — expiring (configurable 30-day window) and expired lots.

Sales and dispatches consume sellable-only FEFO (earliest expiry first, no-expiry lots last); legacy stock on expiry-tracked variants is quarantined from sale and expired lots can never be sold (no override; sellable through the Asia/Qatar end of the expiry date). Transfer receipt, return, and loss consume only the lots that transfer dispatched (transfer-scoped, including lots that expired in transit — non-sale movements preserve identity and expiry quarantine). Sale returns inherit only unambiguous quantities: a full return of everything outstanding restores each lot, and a partial return restores a lot only for a single identified lot beyond what legacy stock could cover; multi-lot partial returns enter NULL-lot quarantine pending identification. Lots without expiry are never treated as expired; expired lots return to their actual lot, quarantined by expiry. Shortages and losses consume identified lots (including expired); surpluses require real lot facts. Generic reversal compensates identified lots atomically (intake reversal removes its lots, blocked after lot consumption; sale reversal restores issue lots) and rejects reversals that would leave identified stock above physical stock after subsequently attributed legacy stock. In-transit stock cannot be attributed to lots; receive or return the transfer first. Balances show identified lots plus a derived legacy/quarantine residual (physical stock minus identified). Lot-settings changes and legacy attribution hold the shared variant lock through commit. Financial costing stays per-(location, variant) moving weighted average.

`GET/POST /api/inventory/transfers`, `GET /api/inventory/transfers/{id}` — owner/accountant. Drafts between two active non-transit locations; drafts are cancellable and move nothing. `POST .../dispatch` moves the full draft source → `TRANSIT` at exact carried source value. `POST .../receive` and `POST .../return` move partial quantities TRANSIT → destination (absorbed into the destination moving average) or back to source at carried value; the final leg exhausts residual cents. Dispatch/receive/return legs post stock events only — no journal, no revenue, no P&L — inside the existing inventory control accounts. `POST .../loss` is owner-only with mandatory reason and posts the dedicated loss account. Received legs are final: moving stock back needs a new reverse-direction transfer. In-transit stock is unavailable for sale or reservation; negative stock and duplicate device identity are rejected. `TRANSIT` can never be selected, set current, or deactivated, and locations bearing stock or devices cannot be deactivated.

`GET/POST /api/inventory/locations`, `PATCH /api/inventory/locations/{id}` — staff list (cashier included); owner/accountant writes; TRANSIT rules as above. `GET /api/inventory/stock-movements` — owner/accountant filtered, cursor-paged read with CSV. `GET /api/reorder-planning`, `PUT/DELETE /api/reorder-policies/{variant_id}` — owner/accountant suggestions and per-variant policies.

### Reversal semantics

`POST /api/documents/{id}/reverse` `{idempotency_key, period_id}`

- Original posted document and journal rows stay immutable. A new `reversal` document flips the journal and sets `reversal_of_journal_id`.
- Rejected when: already reversed; period closed; allocations exist; dependent sale_return / purchase_return / receipt / payment exist; purchase devices are no longer `available`; sale devices are no longer `sold`; subledger is partially settled; card settlement (no source unwind yet); document type requires return/refund instead (including sale_return / purchase_return / trade_in_offset).
- Do **not** blindly reverse consumed stock or settled bills. Use return, refund, or allocation workflows. Accessory inbound reverse is rejected if any later negative quantity event exists for that variant.
- Failed reverse rolls back local state.

Allowed examples: unallocated cash expense, unallocated receipt, unused purchase (devices still available, no payments).

## Not authorized

Payment-provider charging. PAN storage. Offline mode. Multi-shop tenancy. NestJS/desktop. Payroll, FX, tax filing. Guessed Qatar tax. Automatic retrospective recosting or backdated posting.

Standalone terminal payments store `terminal_reference` only.

## Local bootstrap

See [Development](development.md). CLI `khanect-bootstrap` with `KHANECT_BOOTSTRAP_USERNAME` and `KHANECT_BOOTSTRAP_PASSWORD`. Fails if any user exists. `BIND_ADDR` must be a loopback address; IPv4/IPv6 wildcards and LAN binds are rejected at startup.

### Customer and supplier imports

`POST /api/parties/imports/preview` and `/api/parties/imports/commit` require owner or accountant and normal CSRF protection. The preview body is `{ rows }`; each row has `row_number`, `display_name`, `is_customer`, `is_supplier`, and optional `notes`. Batches contain 1–500 rows. Names must be 1–200 bytes, notes at most 2,000 bytes, and at least one role must be true. Matching trimmed, case-insensitive names within the file or already in parties are reported as issues; imports never overwrite records.

Preview returns `preview_token`, `row_count`, and row-numbered `issues`. Commit adds the same `preview_token` and an `idempotency_key` (1–80 characters). It revalidates under a transaction/table lock, creates all parties with audit events, and records the result in `party_import_commits`. Any invalid row aborts the batch. Repeating an actor/key/payload returns the original count with `replayed: true`; changing the payload for a used key returns conflict.

The browser accepts UTF-8 CSV and one-sheet XLSX up to 5 MB. Party columns are `display_name,role,notes`, with role `customer`, `supplier`, or `both`. Catalog Excel imports use the existing catalog template and preview/commit API. Keep SKU and barcode cells as text; numeric Excel identifiers are rejected to prevent loss of leading zeroes. Legacy XLS, multi-sheet workbooks and arbitrary file formats are unsupported.

The shared browser CSV parser accepts a leading UTF-8 BOM, escaped quotes and quoted multiline values. It rejects trailing characters after a closing quote, including a bare-CR bypass; CRLF remains valid. Blank records do not consume the 500-data-row limit, and diagnostics retain physical source-line numbers across blank/multiline records. The parser bounds nonblank records while reading rather than silently truncating an oversized batch. This is client parsing only; preview/commit validation and atomic server writes remain authoritative.


## Managed business access upgrade (S1)

These backend contracts are implemented in the isolated upgrade branch. Exact-commit test evidence and final integration acceptance are separate; frontend onboarding/cache controls are S6-owned. Legacy username login and owner/accountant/cashier APIs remain compatible. Managed canonical `admin` maps to domain `owner`; additional business admins are coequal within that business.

Staff requests obtain business authority from the current server session and use its lease-pinned pool. No endpoint accepts a schema. Switching a business rotates the session and CSRF token; revoking or changing membership revokes that member's sessions in the selected business. Managed `/api/users` list/create/patch returns 403; use the canonical team APIs, preventing local-password and role-projection bypass. Legacy public `/api/users` behavior remains owner-controlled.

`GET /api/auth/me` adds `capabilities` as snake_case strings. They describe presentation availability; server business/role/resource checks remain authoritative. Customer payment and sale document work are staff capabilities. Supplier payment, financial export and standalone correction issuance require owner/accountant. Member management, business configuration and credit override require owner/admin. Export and delivery additionally check document kind and redact protected supplier/cost/financial fields.

| Method and route | Body | Result / authority |
| --- | --- | --- |
| `GET /api/business/team` | none | Admin-only `{members, invitations}` scoped to current business |
| `PATCH /api/business/members/{identity_id}` | `{role?, status?, expected_membership_version, idempotency_key, current_password}` | Admin plus password step-up; updated safe member record |
| `POST /api/business/leave` | `{expected_membership_version, idempotency_key, current_password}` | Current member plus password step-up; revoke own membership |
| `POST /api/business/invitations` | `{email, role, idempotency_key, current_password}` | Admin plus password step-up; safe invitation record; encrypted link queued atomically |
| `POST /api/business/invitations/{id}/resend` | `{expected_version, idempotency_key, current_password}` | Admin; old token invalidated; new 48-hour link queued atomically |
| `POST /api/business/invitations/{id}/revoke` | same as resend | Admin; token invalidated; no mail prerequisite |
| `POST /api/auth/invitations/inspect` | `{token}` | Token-bound preview with purpose/status/masked email/business name/role/expiry/password_ready |
| `POST /api/auth/invitations/accept` | `{token, current_password?, new_password?, display_name?}` | Pre-auth token redemption; `{accepted:true, signed_out:true}`; no automatic login |

Roles are `admin`, `accountant`, `cashier`; membership status is `active`, `suspended`, `revoked`. At least one role/status field is required for patch. Member records contain identity ID, email, display name, role, status and membership version. Invitation records contain invitation ID, email, fixed role, status, version and expiry. They never contain raw token, token hash, credential hash or encrypted envelope. Leave/remove/demote and admin grants acquire sorted identity-auth locks then one business row lock. Counting other active, verified, password-ready admins with active owner projections and the mutation happen in the same transaction. Projection update, session revocation, safe receipt and audit commit atomically.

Versions use integer `i32`. Request keys are trimmed 1–80 characters and scoped by business, actor and operation. Repeating an authorized key and normalized command returns the committed safe response; changed command returns 409 `idempotency_mismatch`. Current password and live session authority are rechecked before replay, so a revoked actor cannot use a cached result. Password/token values are excluded from receipt hashes. Stale resource version returns 409 `version_conflict` with optional `error.details.current_version`; loss of the last usable admin returns 409 `last_active_admin`. Foreign scoped IDs return 404. KDF saturation remains 503 for authenticated operations.

Invitation acceptance binds the recipient identity/email, business, fixed role, recipient credential version and issuing admin membership version. Expiry uses database wall-clock time after lock waits and conditional single consumption. Revocation, resend, issuer access/version loss, recipient credential change and business suspension reject redemption. Existing password-ready recipients prove their current password and cannot replace it through an invite. A new recipient chooses their password after token proof; existing setup/reset caps and pending signup intents are invalidated. Acceptance adds only membership and role projection, never sales, stock or balances. Suspended-business failure rolls back so the same still-valid token can be retried after readiness is restored.

Authenticated commands retain Origin/CSRF protection. Inspect/accept are pre-auth with Origin and per-IP cooldown before expensive work; fragment tokens are posted in bodies and must be cleared from browser history by S6. Mail creation/resend requires configured lifecycle mail; direct token delivery and real external email remain gated separately.

See [upgrade contract v1](specs/upgrade-contract-v1.md) for shared capability, crypto, cache, migration and document boundaries. The notification contract does not replace the lifecycle mail transport or create a second financial engine.


### Saved business configuration

GET/PUT `/api/business/onboarding` and POST `/api/business/onboarding/complete` are managed-admin endpoints with Origin/CSRF for writes. GET returns `{business_id,settings}`. PUT/complete take `{expected_version,idempotency_key,settings}` using the existing settings patch fields plus optional business address/phone/email and `document_template_default` (`simple`/`detailed`) / `document_paper_default` (`a4`/`a5`/`thermal`). Settings now exposes `configuration_version` and `onboarding_completed_at`; the first completion timestamp persists through later saves. Initial version is 1, contacts/completion null, defaults simple/a4. Omitted fields preserve values; empty contact strings clear them. Customer email remains optional.

A successful write atomically saves validated settings, increments the version, synchronizes the business directory name and writes audit/receipt. Current authority is rechecked under credential/business locks before replay. Concurrent same-version edits yield one success and a 409 conflict. Existing PATCH `/api/settings` stays payload-compatible and now performs locked read/merge/write/audit atomically for both managed and legacy owner paths. Setup saves create no financial or stock records. Managed me/login/switch now report actual completion with `onboarding.managed=true`. Full details and limits are in [contract v1](specs/upgrade-contract-v1.md#essential-business-configuration-api-s1-frozen).

### Business context assertion

Auth Me/login/switch include `business_context` with canonical business/identity, nullable credential/membership versions and opaque `context_key`. New clients assert this key in `X-Kawave-Business-Context` on authenticated calls. Current session/authority resolves the pool first; the header only compares. A malformed, duplicate or mismatched assertion is409 `business_context_changed` before handler writes. Older callers omitting it retain compatibility. Bootstrap Me omits it; switch sends old key then adopts successful response's new key. Discard late responses/cache/drafts from an old key. See [frozen context contract](specs/upgrade-contract-v1.md#server-context-assertion-and-ui-cache-contract-s1s6-frozen).

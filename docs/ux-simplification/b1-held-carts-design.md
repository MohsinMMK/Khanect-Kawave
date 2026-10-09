# B1 held-cart design (Codex, 10 Oct 2026, run p4-b1-design-codex)

Accepted by the orchestrator: option (a), migration 0082. No existing financial/stock invariant or migration contract changes.

**Summary:** Recommend a dedicated, non-posting `pos_held_carts` table, following invoice drafts’ visibility, CAS and retention guards. Complete held carts through the existing sale transaction, atomically linking one posted invoice and preventing a second consumption.

Paths: **B** = `backend/src`, **M** = `backend/migrations`, **F** = `frontend/src/features`. Recommendations below are design inferences.

**Storage comparison**

| Requirement | (a) `pos_held_carts` — recommended | (b) Invoice drafts + origin | (c) Legacy `sales_work.held_cart` |
|---|---|---|---|
| Device/serial, quantity, saved price | Store IDs; rehydrate serials/display | Already supports IDs/prices | Supports IDs and captured identity |
| Packs | Version ID + transaction quantity/price | Already supported | Already supported |
| Line discounts | Explicit amount or percent | Already supported | Absent from write payload |
| Customer | `party_id` | Already supported | Already supported |
| Manual discount + reason | Explicit fields | Already supported | Absent from write payload |
| Warranty, internal memo | Explicit fields | Already supported | Already supported |
| Tender intent, terminal reference, till | Optional intent, described below | Explicitly excluded; requires extension | Absent |
| Cashier-own; owner/accountant-all | Mirror draft scope | Already matches | Staff-wide; needs changed authorization |
| Discard, never delete | Mirror lifecycle/SQL guards | Already matches | Cancellation exists; retention guards differ |
| Atomic consume-on-post | Add sale linkage | Already implemented | Held kind permits only draft/cancelled |
| Hold/resume effects | No stock, ledger or reservation effects | Same | Non-posting/non-reserving |
| Register/UX | Sell › Held | Appears in Invoices › Drafts unless filtered | Existing Quotes filter |
| Migration/policy | New 0082; additive policy | Possibly no DDL, but changes content/register contract | New migration plus lifecycle/authorization changes |

Evidence: [invoice content, exclusions and scope](</Users/mohsinkhan/Documents/khanect-kawave/backend/src/domain/invoice_drafts.rs:31>) (`31–88`, `149–160`); `M/0075_invoice_drafts.sql:5–83`; `B/domain/sales_work.rs:31–62`; `B/http/sales_work.rs:27–72`; `M/0025_sales_lifecycle.sql:1–32`; `docs/api.md:29`.

**Invoice-register inference:** today’s draft query has no origin predicate (`B/domain/invoice_drafts.rs:740–750`; `F/invoices/invoice-drafts-list.tsx:65–75`). An origin marker alone would mix POS carts into Invoices › Drafts and route them toward the invoice editor. Separating them requires filtering, editor routing and contract changes; that is confusing and unnecessary for B1.

Reserve `0082_pos_held_carts.sql` before implementation. Mirror 0075’s creator/key uniqueness, immutable creation hash/identity, positive version, bounded JSON, lifecycle facts, unique consumed-document FK, open-row updates, version increments, no-delete/no-truncate guards and open/recent indexes. `0082` is absent from current migrations; coordinate with F5 (`docs/ux-simplification/program-plan.md:25,70,94`).

**Content and minimum tender intent**

Persist strictly typed, versioned JSON:

```text
{schema_version:1, party_id?, memo?, discount_amount?,
 manual_discount_reason?, warranty_policy_id?, lines,
 tender_intent?}
lines: [{client_line_id, kind, device_id?, variant_id?, service_id?,
 quantity?, unit_price, pack_version_id?,
 discount_amount?, discount_percent?}]
tender_intent: [{method, amount?, terminal_reference?, cash_session_id?}]
```

Use existing decimal-string rules, 1–200 lines, 256 KiB maximum, bounded IDs/text, unique client keys and mutually exclusive line-discount forms. Device IDs identify serialized units; refresh identifiers, labels, pack conversion and price-confirmation flags. Missing/unavailable items remain visible for correction.

**Store tender intent optionally**, because Sell currently contains split amounts, one terminal reference and till selection (`frontend/src/lib/settlement.ts:4–53`). Minimum: at most one entry per `cash|card_terminal|bank_transfer|on_account`; nullable nonnegative planned amounts; terminal reference only for card, maximum 80 bytes; till only for cash (`B/domain/commerce.rs:173–185,247–250`). Incomplete intent need not balance or have a reference until posting.

Never store PAN, payment credentials, cash-received/change, credit authorization or promotion tokens. Do not persist period, transaction date/backdate reason or location. Resume requires payment review; retain a till only if currently open and permitted, otherwise require selection. Saved intent proves no payment.

**Exact API**

Tenant-scoped authenticated staff; `SalesDocumentRead` for reads, `SalesDocumentWrite` for writes, following `B/http/invoice_drafts.rs:42–109`. Cashiers access only their own carts; owner/accountant access all. Unauthorized IDs return `404`.

| Method/route | Contract |
|---|---|
| `POST /api/pos-held-carts` | `{idempotency_key,content}` → `201 View`; creator/key/canonical creation-content replay returns current View; changed content → `409 idempotency_mismatch` |
| `GET /api/pos-held-carts/page?mine=&search=&cursor=&limit=` | `{items:Summary[],next_cursor}`; open only; default 50, range 1–100 |
| `GET /api/pos-held-carts/{id}` | `200 View`, including closed states |
| `PUT /api/pos-held-carts/{id}` | `{expected_version,content}` → `200 View`, version +1 |
| `DELETE /api/pos-held-carts/{id}?expected_version=` | Soft discard → `204`; repeated discard → `204`; consumed → `409 pos_held_cart_closed` |

`View` uses the draft-view fields in `docs/api.md:419`, replacing its content type with the schema above. `Summary` contains `id,status,version,party_id,party_name,line_count,estimated_gross,created_by_user_id,created_by_name,created_at,updated_at`.

Search customer/creator; apply scope/search before paging. Use descending `(updated_at,id)` keyset cursors and fetch `limit+1`; reset cursors when filters change. Invalid input → `400`; stale CAS → `409 pos_held_cart_changed`; closed writes → `409 pos_held_cart_closed`. Audit create/discard/consume, without tender contents.

**Exactly-once posting and UX**

Extend `POST /api/sales` and `SaleCommand` with paired `held_cart_id,held_cart_version`; reject incomplete/invalid pairs (`400 pos_held_cart_link_invalid`) and simultaneous invoice-draft linkage. Add link fields to the hash only when present, preserving existing hashes.

Mirror [invoice-draft consumption](</Users/mohsinkhan/Documents/khanect-kawave/backend/src/domain/sale.rs:386>): idempotency lock/replay → visible open cart `FOR UPDATE` → version check → existing full date/period/price/promotion/credit/stock/tender validation → consume CAS with document/actor/time and audit → commit. Check exactly one updated row. Failure rolls everything back; competing commands cannot consume twice. Submitted sale content remains authoritative.

Resume does not consume. Hold appears only with items; clear the active cart only after acknowledged save. Flush resumed edits with CAS before review. During pending/unknown posting, block hold/discard/replacement and retry the frozen command (`F/sell/use-sale-posting.ts:62–72`). After reload, GET exposes the consumed invoice; an open cart may retry safely. Preserve definite-rejection editing and desktop/phone, RTL, dark and keyboard behavior.

**Legacy compatibility**

Keep Quotes’ existing “Held carts” filter readable (`F/quotes/quotes-browser.tsx:79–88`), with clarification that new POS holds live in Sell. Preserve legacy rows, access and APIs; no automatic conversion, deletion or new consume semantics. Legacy fulfillment currently requires accepted-order status (`B/domain/sales_work.rs:1438–1441`).

**Policy addition**

Add after invoice drafts in `docs/policies.md:20`:

> POS held carts are server-saved working state without authority. Cashiers access their own; owner/accountant access all. Hold, edit, resume and discard create no stock, ledger, receivable, settlement or reservation effect. Discard never deletes history. Optional tender intent is not payment evidence; PAN is never stored. Posting fully revalidates the submitted sale and consumes the cart atomically once; failure leaves it open. Legacy sales-work carts retain their existing contract.

**Existing financial/stock invariant changed: No.** Normal posting retains all controls (`docs/policies.md:7–9,51–60,109–122`). **Existing migration contract changed: No.** Add 0082 only; preserve historical checksums and existing rows (`docs/specs/upgrade-migration-registry.md:3,21`).

**Test plan**

- Unit: `held_content_round_trip`, `held_content_rejects_secrets_and_authority`, `held_link_pair_validation`, `sale_hash_preserves_unlinked_golden`.
- Ignored live: `live_tests_pos_held_carts_scope_cas_discard`, `live_tests_pos_held_carts_no_business_effects`, `live_tests_pos_held_carts_atomic_failure_and_replay`, `live_tests_pos_held_carts_concurrent_consume_and_sql_guards`; include different actors/keys, discard races, paging and tenant isolation.
- Frontend: round-trip every field; reload/resume; missing serial/pack; closed till; lost save/post responses; stale CAS; retained-command guards; register separation and legacy readability.

**Files changed:** None. New environment variables/packages: none proposed.

**Checks run:** `rg`, numbered source reads and Graphify query completed; graph coverage is stale/incomplete and was source-checked. `git diff --check` passed; `git status --short` showed an unrelated modified progress document. Tests/lint/full verification were skipped under the read-only/no-install rules; this is a design, not implementation acceptance.

**Open questions for the orchestrator:** None requiring the owner; D4/B1 already authorize the recommended storage and lifecycle.


## Frontend implementation notes (Codex, run p4-b1-frontend-codex)


Hold (button or Alt+H outside editable fields and other dialogs) explicitly saves server working state. Close/Escape still preserves only the in-memory draft while the app stays open. Holding clears that draft only after acknowledgement and remounts Sell to obtain a fresh sale retry key.

The held-content allowlist excludes received cash/change, credit overrides, promotion tokens, period, date and location. Optional tender entries are planned payments. Resume rereads catalog and prices, keeps unavailable items visible for removal, validates pack conversions, clears received cash/credit approval, and requires payment review. A closed or unavailable saved till requires an explicit open-till selection or replacement of the cash payment.

Resumed edits use one explicit CAS PUT immediately before Review (including the effective planned payment), and posting uses its acknowledged version. A validation rejection retains editable local state; stale/closed or unknown CAS outcomes require Reload with replacement confirmation. Unknown CAS is never blindly retried. POST Hold and POST sale retain identical requests after uncertainty; pending/uncertain posting prevents hold, discard and replacement. Business/session generations gate delayed results and cache writes.

Held paging relies on server scope: cashier-own versus owner/accountant-all. Estimated subtotal is the server's gross before discounts. Discard asks for confirmation and soft-discards the reviewed version; discarding the active held sale also clears its local workspace. No posting or settlement serialization changes apply to unlinked sales.

Verification: Sell tests cover hold acknowledgement/retry, reload/resume/CAS/linked completion, frozen linked sale retries, scope labels, paging, confirmation, unavailable items and content exclusions. The worker environment cannot bind a frontend listener, so desktop/phone, dark/RTL visual review and disposable backend integration remain orchestrator acceptance checks.

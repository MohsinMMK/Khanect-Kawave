# Transaction dates

Governs: the economic business date of postings, backdated (historical) entry, chronology and the shop-date fallback. The shop's zone comes from [Shop location](../policies.md#shop-location).
Implemented in: `backend/src/domain/transaction_date.rs`, `backend/src/http/mod.rs` (`reject_unmounted_transaction_dates`), `backend/src/http/business.rs`, `backend/migrations/0072_transaction_dates.sql`, `frontend/src/lib/transaction-date*.ts`, `frontend/src/lib/use-transaction-date.ts`
Related: [policies](../policies.md), [api](../api.md), [documents](documents.md), [payments and credits](payments-credits.md)

## Concepts

- **Transaction date**: the shop's business date of an economic commit, in the shop's time zone (`business_time_zone()`, `Asia/Qatar` for existing shops). It is separate from real clock values (`posted_at`, `occurred_at`, `created_at`, `issued_at`, audit timestamps), which always keep actual time.
- **Transaction sequence**: one increasing number per root economic commit. Nested documents, journals, stock legs, settlements and allocations inherit the root's date and sequence.
- **Source**: `explicit` (client sent a date), `server_today` (omitted; server today in the shop's zone), or on reads `legacy_recorded` (row predates 0072).
- **Historical**: date earlier than server today (shop zone) at admission. The classification is fixed for the transaction, even across midnight.

## Request envelope

Only these seven POST routes accept the date keys:

| Route | Historical allowed when |
| --- | --- |
| `/api/sales` | direct sale; tenders `bank_transfer` or `on_account` only |
| `/api/purchases` | `source == "supplier"`; tenders `bank_transfer` or `on_account` only |
| `/api/opening-balances` | always, but no `cash` / `card_clearing` account lines |
| `/api/receipts` | `customer_receipt`, `bank_transfer` only |
| `/api/payments` | `supplier_payment`, `bank_transfer` only |
| `/api/deposits` | `customer_deposit`, `bank_transfer` only |
| `/api/advances` | `supplier_advance`, `bank_transfer` only |

- Add optional `transaction_date: "YYYY-MM-DD"` and `backdate_reason: string` at the command root. Omit unused keys; never send `null`.
- `DatedRequest<T>` strips the two keys, validates them strictly, then passes the rest to the existing strict DTO. Date keys nested anywhere inside the body reject with `transaction_date_invalid`.
- `/api/sales` also accepts the draft link (`draft_id`, `draft_version`) via `DraftLinkedSale`; held-cart posting embeds the same `DatedRequest<SaleRequest>`.
- Every other JSON route rejects a top-level `transaction_date` or `backdate_reason` with 400 `validation_failed` ("not enabled for this workflow").
- Omitted keys are omitted from the canonical payload, so old request hashes stay unchanged. Omission stays omission across retries.

## Validation rules

Checked in `validate_date` after the cursor lock wait:

- Date in the future (shop zone) -> 400 `transaction_date_future`.
- Past date requires the person's effective `backdate` permission (owner and accountant by default; otherwise 403 `forbidden`), in addition to the route's existing permission.
- Past date on an ineligible operation -> 400 `transaction_date_unsupported`.
- Past date needs `backdate_reason` with non-whitespace text and at most 500 Unicode scalar values (Rust `.chars().count()`, JS `[...reason].length`, whitespace counted, not trimmed). Otherwise 400 `transaction_date_reason_invalid`.
- A reason with a today/omitted date -> 400 `transaction_date_reason_invalid`.
- Date earlier than the chronology watermark -> 409 `transaction_date_before_activity`.
- Date outside the selected period -> 400 `transaction_date_outside_period`; closed period -> 409 `period_closed`.
- Date earlier than a consumed source or allocation target document -> 400 `transaction_date_before_source`.

Additional historical rejections (all 400 `transaction_date_unsupported`):

- Any configured promotion (including ended or inactive rules), or accepted-order fulfillment.
- Device sale with a selected warranty policy or any shop default warranty text/duration, while warranties are turned on.
- Lot/expiry tracking enabled, retained lot history, or intake lot fields (`supplier_lot_code`, `expiry_date`, `supplier_id`).
- Cash, card or till-session tenders.

Historical sale prices are recorded with `source_type: "historical_explicit"`; today's price-override policy still applies. Customer purchase, trade-in, corrections, credit notes, returns, expenses, refunds and order fulfillment are always posted with today's date. The owner's in-place invoice correction may move a posted invoice's date only inside its date window ([Owner invoice date moves](#owner-invoice-date-moves)).

## Owner invoice date moves

An owner correction ([policy](../policies.md#owner-invoice-corrections), [API](../api.md)) may change a posted sale's `transaction_date` without a new posting:

- The window comes from `economic_date_window(sequence, date, period)`: from the latest date posted before the invoice's `transaction_sequence` (documents, journals, stock cost events, cash sessions and legacy unsequenced journals) to the earliest date posted after it, clamped to the open period and today. A closed period or an empty window means the date cannot move.
- The sequence never changes, so the chronology order holds. The document, its journals, stock cost events and recorded settlements move together to the new date with source `explicit`; database triggers allow that only under the transaction's own correction row and only to a date inside the window.
- The correction takes the transaction-date cursor lock before the credit lock; moving the newest invoice to today advances the cursor's `last_date`.

## Readiness endpoint

`GET /api/transaction-date` (authenticated, current business):

```json
{
  "timezone": "Asia/Qatar",
  "today": "YYYY-MM-DD",
  "earliest_transaction_date": "YYYY-MM-DD | null",
  "can_post_historical": true,
  "historical_posting_enabled": true,
  "reason_max_length": 500,
  "reason_length_unit": "unicode_scalar_values",
  "historical_money_operations": ["customer_receipt", "supplier_payment", "customer_deposit", "supplier_advance"]
}
```

- `timezone` is the shop's IANA zone and `today` the current date there.
- `earliest_transaction_date` is the cursor watermark (`last_date`); `null` means no economic history yet.
- `can_post_historical` comes from the person's effective `backdate` permission on the server (owner and accountant by default; a cashier only when the owner grants it), never a client field.
- The UI bounds a selectable date to the inclusive intersection of the open period, the watermark and server `today`. It never computes today from the browser clock, refuses a readiness whose `timezone` differs from the session's shop zone, and refreshes readiness after a posting or business switch.

## Admission, cursor and lock order

Root lock order:

1. Authenticated authority and capability checks (route).
2. Request idempotency / advisory replay (replay returns before admission).
3. Sales only: invoice draft or held cart row lock.
4. `admit`: active local actor `users` row `FOR SHARE`.
5. `transaction_date_cursor` singleton `FOR UPDATE`; then read `clock_timestamp()` in the shop's zone.
6. Existing location, policy, work, party, stock and period ordering.

- `admit(tx, actor, &DateInput, historical_supported)` writes the admitted date, sequence (`last_sequence + 1`), source, reason, actor and today against `txid_current()`.
- `admit_today(tx, actor)` is used by undated economic roots (for example credit-note issue).
- Nested operations call `require(tx)` and never admit again. A second `admit` in the same transaction with a different actor/date/reason fails with `conflict`.
- Period close takes only the period lock, so it cannot invert this order.

The cursor (`transaction_date_cursor`) is created once by migration 0072, initialized from existing economic facts (journals, stock cost events, allocations, recorded settlements, nonzero till openings and an explicit economic document-type allowlist, including reversed documents). Warranty claims and quote, delivery, catalog, party, profile and settings metadata do not count.

## Database triggers

`bind_economic_transaction_date()` runs on insert into `documents` (and draft -> posted/reversed status update), `journals`, `stock_cost_events`, `allocations`, `recorded_settlements` and nonzero-opening `cash_sessions`. It:

- Fails (SQLSTATE 23514) when the transaction has no admission, the date precedes the watermark, the date is in the future, or a document/journal period is not open or does not contain the date.
- Requires document `posted_by_user_id` to match the admitted actor and copies `backdate_reason` onto the document.
- Requires child rows to carry their parent document's date and sequence.
- Requires allocations to have a command document dated on or after both consumed entries' documents.
- Stamps date, sequence and source, writes one `transaction_date.post` audit event per root, and advances `last_date` / `last_sequence`.

Drafts and warranty claims are skipped. A rollback removes admission and effects together. An admission with no economic insert does not advance the watermark. Separate triggers make the three date columns immutable after insert.

## Chronology rule

- Entry is nondecreasing by date: once any economic fact exists for a date, nothing can be posted earlier. This keeps moving-average and specific-identification costing valid without recosting.
- An unrelated today posting blocks later backdated entry before it.
- Every economic writer, including today-only commands, admits before cost, stock or balance reads.

## Reads and fallback

- Effective date: `COALESCE(transaction_date, (posted_at AT TIME ZONE business_time_zone())::date)`; legacy rows report source `legacy_recorded` and make no historical claim.
- Live document/report DTOs expose `transaction_date`, `transaction_date_source`, nullable `transaction_sequence` and actual `posted_at`.
- Financial lists, sales/purchase/return reports, GL, P&L, trial balance, due queues and party statements filter and order by effective date, then sequence, then record identity.
- Opaque v1 operational cursors keep the recorded timestamp and ID; the server resolves the anchor to date/sequence. Unknown anchors return `validation_failed` asking for a refresh.
- New `due_on` = effective date + frozen terms days; existing due snapshots are untouched.
- Due reports order by due date and show current residual balances, not month-end balances. Date filters on current AR mean invoice transaction date.
- Stock age uses the latest inbound effective date; `stocked_at` stays recorded evidence. Audit and till reports keep actual clock time with explicit shop-day bounds.
- Immutable `RenderDocument` snapshots carry optional `transaction_date` / `transaction_date_source` only for new issuance; see [documents](documents.md). Rendering labels the transaction date separately from `issued_at`.

## Client rules

- Default-today drafts omit both keys, even if readiness crosses midnight.
- Send the selected date and reason verbatim; the reason stays visible whenever it is nonempty.
- Keep the edited date and reason on every rejection. Never silently fall back to today or retry with a changed idempotency key.

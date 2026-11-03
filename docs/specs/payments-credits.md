# Payments and credit notes

Governs: sale credit notes (retained-item allowances), document balances, allocation lock order and accepted-quote / invoice payment terms.
Implemented in: `backend/src/domain/payment_credits.rs` (exported as `domain::payments::credits`), `backend/src/domain/subledger.rs`, `backend/src/domain/payments.rs`, `backend/src/domain/reversal.rs`, `backend/src/http/credit_notes.rs`, `backend/migrations/0057_sale_credit_notes.sql`, `backend/migrations/0058_accepted_quote_due_provenance.sql`, `frontend/src/lib/credit-notes.ts`, `frontend/src/lib/document-balances.ts`
Related: [policies](../policies.md), [api](../api.md), [transaction dates](transaction-dates.md), [quotes](quotes.md), [documents](documents.md)

## Scope

- Receipts, payments, deposits, advances, refunds, returns and allocations stay in the existing subledger. There is no invoice "paid" flag and no second ledger.
- Shop currency only (one currency per shop); non-tax-invoice behavior unchanged. No payment provider, bank feed or refund transport.
- Document, settlement and delivery states are independent. Sending an email is not a posting; a credit note is not a refund.

## Sale credit note (allowance)

A `sale_credit_note` reduces what the customer owes for an item they keep. It returns no quantity, reverses no cost of goods and moves no stock. Use a linked sale return when goods come back.

### Eligibility

- Only `owner` / `accountant` (capability `correction_issue`, rechecked in the domain) may create, read, list, issue or cancel. Cashier linked sale returns are unaffected.
- Original must be a posted, unreversed `sale` with a customer party. Walk-in sales use linked returns. Create and issue both lock the original and recheck this, so a draft saved before the sale was cancelled cannot be issued (`409 conflict`, "This invoice was cancelled, so it cannot get a credit note.").
- Each line references a `device`, `accessory` or `service` line whose `pricing_snapshot.net_entitlement` is recorded. Legacy lines without it, items that appear on more than one line, and prior returns without recorded net amounts fail with `conflict`.

### Cap per original line

`posted return net + issued allowances + proposed amount <= original net entitlement`

- Drafts do not reserve entitlement; several drafts may coexist. Issue rechecks the cap and the stored line snapshot under the original sale lock.
- Later returns subtract issued allowances before spreading the remaining net over remaining quantity, keeping the final rounding remainder.

### State machine

```text
draft --issue-->  issued     (posts; immutable; no cancel, edit or generic reversal)
draft --cancel--> cancelled  (no document, journal or stock effect)
```

- `version` starts at 1 and increments once on the transition. Draft lines are immutable: to correct, cancel and create a new draft.
- Unwinding an issued credit needs a separately designed lifecycle; it does not exist.

### Financial effect on issue

Issue always uses today's transaction date (`admit_today`) and posts through the journal service with number prefix `CN`:

| `disposition` | Journal | Subledger |
| --- | --- | --- |
| `reduce_receivable` | Dr contra revenue returns / Cr AR | Negative `receivable` entry allocated to the original AR entry. Amount must not exceed current residual, otherwise `conflict` ("choose customer credit disposition"). Inherits the original `payment_terms_days_snapshot`, `due_on` and terms source (including `legacy_unknown`). |
| `customer_credit` | Dr contra revenue returns / Cr customer deposit | Positive `customer_deposit` liability. Does not reduce AR or net against supplier AP. Use for fully paid invoices; later use it on another invoice ([Using held credit](#using-held-credit)) or refund it through the deposit workflows. |

- Issued document lines have zero quantity and unit price; `line_amount` and `pricing_snapshot.net_entitlement` hold the allowance. Renderers show stored facts without multiplying.
- The view always reports `stock_effect: "none"` and `refund_status: "not_recorded_by_credit_issue"`. These describe issuance only; actual refunds are separate refund documents with settlements and allocations.
- A sale with an issued credit note is a dependent document: reversal of the original returns `conflict`.

## Routes

All require an authenticated staff session, `AuthUser::tenant_pool`, Origin and CSRF.

| Method | Route | Capability | Result |
| --- | --- | --- | --- |
| POST | `/api/credit-notes` | `correction_issue` | `CreditNoteView` (draft) |
| GET | `/api/credit-notes/{id}` | `correction_issue` | `CreditNoteView` |
| GET | `/api/sales/{sale_id}/credit-notes?before_id&limit` | `correction_issue` | `{rows, next_before_id}` |
| POST | `/api/credit-notes/{id}/issue` | `correction_issue` | `CreditNoteView` |
| POST | `/api/credit-notes/{id}/cancel` | `correction_issue` | `CreditNoteView` |
| GET | `/api/documents/{id}/balances` | `sales_document_read` + document-kind rules | balances envelope |

### Payloads

- `CreditDraftRequest`: `idempotency_key`, `period_id`, `original_sale_id`, `disposition` (`reduce_receivable` / `customer_credit`), `reason` (trimmed, 1-500 characters), `lines` (1-200 entries of `{original_line_no > 0 unique, amount: "decimal string" > 0}`).
- `CreditTransitionRequest` (unknown fields denied): `idempotency_key`, `expected_version: i32 > 0`.
- List: keyset on `(created_at, id)` descending; `limit` 1-100 (default 50); `before_id` must belong to the same sale.
- `CreditNoteView`: `id`, `original_sale_id`, `party_id`, `period_id`, `disposition`, `reason`, `amount`, `status`, `version`, `issued_document_id`, `lines[{original_line_no, amount, original_net_amount, original_snapshot}]`, `refund_status`, `stock_effect`. It contains internal pricing snapshots: staff only, never public routes. Exports use the issued document's `RenderDocument`.

### Idempotency and errors

- Request hash: SHA-256 over the connection's pinned schema (`current_schema()`), actor, operation and normalized command. Replay serializes on an advisory lock `sale-credit-command:{actor}:{operation}:{key}` and returns the stored response. Replays still require current authorization.
- Same key, different command -> 409 `idempotency_mismatch`. Stale `expected_version` -> 409 `version_conflict`. Cap, residual, snapshot or state problems -> 409 `conflict`.
- Command record, audit (`sale_credit_note.{create|issue|cancel}`), status change, journal, allocation and issue snapshot commit atomically.

## Using held credit

Credit a party already holds is spent through `POST /api/deposits/applications` (customer: open deposits and store credit from `customer_credit` notes, against their open invoices) and `POST /api/advances/applications` (supplier: open advances against their open payables). Money tasks **Use customer credit** and **Use supplier advance** call them.

- Posts today only (`admit_today`); no `transaction_date` or `backdate_reason`.
- Credit is used oldest first by `(created_at, id)` and may split across several credit documents. Each split posts its own apply document and journal (Dr customer deposits / Cr AR as `deposit_apply`, or Dr AP / Cr supplier advances as `advance_apply`) whose originating document is the deposit, advance or credit note, plus one allocation dated by that apply document.
- Every target must be an open receivable or payable of the same party. Refused: empty or repeated allocations, amounts at or below zero, more than a target's open amount, cancelled or settled targets, and more than the available credit (`409`, the message names the amount available).
- Lock order matches deposit and advance refunds (below). The first apply document answers the request and its idempotency replay.
- The Payments register shows the use under the deposit or advance's `applied_to`; balances, statements, Customers owed and credit exposure read the reduced open amounts. Apply documents cannot be cancelled.

## Document balances

`GET /api/documents/{id}/balances` returns:

```json
{"business_id": "...", "document_id": "...", "balances": [DocumentBalance], "allocation_detail_availability": "available | partial_for_role"}
```

- `DocumentBalance`: `entry_id`, `entry_kind`, signed `original_amount`, `open_amount`, persisted `allocated_amount`, and `allocations[{allocation_id, amount, direction: source|target, document_id, counterpart_document_id, counterpart_entry_kind}]`.
- A zero residual caused by reversal is not reported as allocated or paid. Drill-through uses allocation amounts, not the whole invoice total.
- Cashiers get 404 for document kinds they may not view; their rows and allocations are filtered to `receivable` / `customer_deposit` entries and viewable counterpart documents, and the response says `partial_for_role`. Purchase/AP, allowance and journal detail never reach cashiers.
- Business ID is part of the client cache key. After a posting, invalidate balances, the original sale, party AR, liability, credit list/detail and affected reports.

## Allocation and reversal lock order

1. `lock_allocation_documents`: all involved existing documents `FOR UPDATE` in sorted ID order; rejects unposted or reversed documents.
2. `lock_subledger_party`: shared party guard (`FOR SHARE`) before period and tender locks, so a late foreign-key lock cannot invert sale's party-before-period order.
3. Balance entries locked in sorted entry order; open-amount updates check affected-row counts (`conflict` "The amount still owed changed. Reload and try again.").

- Linked returns and allowances lock the original sale before its balance rows.
- Refund candidates are read without locks, then candidates and explicit targets are prelocked together; only those are consumed (FIFO preserved).
- Reversals prelock every party in the original header or journal (sorted), including opening and accountant journals. They fail if the document has allocations or posted dependents (`sale_return`, `purchase_return`, `customer_receipt`, `supplier_payment`, `sale_credit_note`).
- Documents generated by applying a deposit or advance to a bill (`deposit_apply`, `advance_apply`) are never reversed on their own: the reversal would leave the allocation in place and split the ledger from the party balance.
- Card settlement reversal stays blocked until a real source unwind exists. Until netted settlement exists, an outbound card tender that would take the card-clearing balance below zero is refused under the card-clearing lock.

## Receivable payment terms

Each new positive receivable stores `payment_terms_days_snapshot`, `due_on` and `payment_terms_snapshot_source`. `due_on` = effective transaction date + days (null when days are unknown).

| Source | When |
| --- | --- |
| `accepted_quote_revision` | Sale fulfils an accepted quote. Days come from the accepted `RenderDocument` (`AcceptedQuoteTerms`, 0-3650, `None` stays unknown and never falls back to current party policy). |
| `invoice_override` | Direct invoice with `payment_terms_days` (0-3650) or `due_on` (not both); customer party required. |
| `captured_at_posting` | Otherwise: party `customer_payment_terms_days`, else customer group, else 0. Supplier AP uses `supplier_payment_terms_days`. |
| `legacy_unknown` | Rows that predate due snapshots. |

- `AcceptedQuoteTerms` is internal (not deserializable) and only valid for an original positive receivable. Deposits, refunds and supplier AP keep existing insertion.
- Allowance credits inherit the original entry's terms facts, so later policy changes never move them.

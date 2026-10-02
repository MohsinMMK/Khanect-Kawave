# Payments and allowance credits: S4 contract v1

Implementation extends the existing receipts, allocations, deposits, advances,
returns and subledger. It does not replace these with an invoice payment flag.
Baseline: `20d1fe1c284214a435875c5f7eeef5293a59d8d5`; migrations `0057` and `0058` are S4-owned.
QAR-only, explicitly non-tax-invoice behavior remains unchanged. No new environment
variables, payment provider, bank feed or refund transport are introduced.

## Correction boundary

Existing returns describe quantities returned, including service quantity
corrections. A retained-item price allowance cannot safely use a stock return:
it reduces the original net entitlement without returning quantity or reversing
cost of goods. `sale_credit_note` implements that narrow approved case.

Only owner/accountant may create/read/list/issue/cancel standalone credit notes.
Existing cashier linked sale returns remain available. A standalone allowance
requires a posted, unreversed QAR sale with an original customer, uniquely
identifiable item/service lines and recorded immutable `net_entitlement` pricing.
Legacy missing net snapshots and ambiguous repeated item lines fail closed;
existing linked returns remain the supported workflow. No walk-in customer or
email is invented. Prior returns missing recorded net amounts also block an
allowance rather than estimating their financial effect.

Each draft line references `original_line_no`, stores original identity/pricing
and exact original net entitlement, and proposes a positive scale-2 allowance.
For each original line:

`posted return net + issued allowances + proposed issue <= original net entitlement`.

Drafts do not reserve entitlement. Issue rechecks the immutable snapshot and
current cap while holding the original sale lock. Concurrent proposals may be
created; only currently eligible issues succeed. Existing returns subtract
issued allowances before distributing the remaining net across remaining
quantity, preserving the final rounding remainder. New tax calculations are
outside the approved scope.

## State and financial effects

States are `draft -> issued` or `draft -> cancelled`, version starts at 1 and
increments once. Draft lines are immutable; correcting a proposal means cancel
and create another draft. Cancelled notes have no document/journal/stock effect.
Issued notes cannot be edited, cancelled or generically reversed; an issued-credit
unwind needs a separately designed and approved lifecycle.

Issue uses the existing journal service: debit contra revenue returns, credit
one existing control account. `reduce_receivable` inserts a negative receivable
and allocates it to the original positive AR entry; amount must not exceed actual
current residual. It inherits original due/terms provenance, including legacy
unknown values. `customer_credit` creates a positive customer-deposit liability;
it does not reduce AR or net against supplier AP. A fully paid invoice uses this
explicit liability disposition. The liability can subsequently be applied or
refunded through existing recorded deposit workflows.

Issue has no tender/provider operation and no stock/cost event. The note response
always reports `stock_effect: none` and
`refund_status: not_recorded_by_credit_issue`; these are issuance semantics,
not a live claim that no later refund exists. Actual refund evidence lives in
recorded settlements and allocations on a separate refund document.

## Owned domain interface and S1 mounting request

Domain functions are exported through `domain::payments::credits`, privately
registered by the owned payments module. All receive a trusted tenant `PgPool`
and current canonical `Role`; mutations additionally receive authenticated actor.
S1 owns HTTP files, module/router mounting and capability integration. No S4 HTTP
handler was added. The requested routes are:

| Route | Domain service | Authorization |
| --- | --- | --- |
| POST `/api/credit-notes` | `create_credit_draft(pool, actor, role, CreditDraftRequest)` | CorrectionIssue |
| GET `/api/credit-notes/{id}` | `get_credit_note(pool, role, id)` | CorrectionIssue |
| GET `/api/sales/{sale_id}/credit-notes` | `list_credit_notes(pool, role, sale_id, before_id, limit)` | CorrectionIssue |
| POST `/api/credit-notes/{id}/issue` | `issue_credit_note(pool, actor, role, id, CreditTransitionRequest)` | CorrectionIssue |
| POST `/api/credit-notes/{id}/cancel` | `cancel_credit_draft(pool, actor, role, id, CreditTransitionRequest)` | CorrectionIssue |
| GET `/api/documents/{id}/balances` | `subledger::document_balances(tx, id)` | Document-kind scoped staff read |

Use `AuthUser::tenant_pool(&state)` and current
`require_capability(Capability::CorrectionIssue)` before credit reads/mutations.
No request schema/pool selector is accepted. The existing CSRF middleware applies.
Credit services repeat owner/accountant checks before any database operation.
Balance helper is an internal SQL projection, not an authorization service: S1
must first authorize the document kind in the same pinned business. Cashier
balances must never expose purchase/AP, standalone allowance or financial journal
data; preserve existing allowed sale/customer receipt/return/deposit/refund read
rules. Never expose these DTOs to public document-token routes.

`CreditDraftRequest` has `idempotency_key`, `period_id`, `original_sale_id`,
`disposition`, `reason` (trimmed 1–500 characters), and `lines` (1–200 unique
positive original line numbers with decimal-string amounts).
`CreditTransitionRequest` has `idempotency_key` and positive `expected_version:i32`.
List uses keyset `(created_at,id)` descending; optional `before_id` must belong
to this invoice, limit is 1–100; result `{rows,next_before_id}`.
`CreditNoteView` contains note/source/party/period IDs, disposition, reason, exact
amount, status/version, optional issued document, immutable original lines and
the issuance effect markers above. This staff view includes internal pricing
snapshots; use S2 public RenderDocument for exports.

Commands normalize typed input, compute SHA-256 server-side over the connection's
pinned storage scope, actor, operation and normalized command, serialize replay
through actor/operation/key advisory locks and persist exact committed response.
Business is scoped by the trusted pinned database schema; actor and operation
scope the command primary key. Replaying still requires current authorization.
Different normalized input with the same key returns `idempotency_mismatch`.
Optimistic mismatch returns `version_conflict`; entitlement/balance conflicts use
the existing `conflict` envelope. Audit and command response persist atomically
with the transition, journal, allocation and S2 issue snapshot. Schema isolation
and the enclosing canonical business identity are S1 integration requirements.

The live envelope/cache key must include S1's server-authorized business ID,
resource kind/id/version; issued document artifact identity uses S2 snapshot
version/digest and S5 immutable artifact/template identity. Current residual and
delivery are independent live states. Clear/invalidate balance, original sale,
party AR, liability, credit list/detail and affected report queries after a
successful posting; never reuse another business's cached projection.

## Allocation and reversal coordination

Allocation callers prelock all existing involved documents in sorted ID order,
then take a shared party guard before balances/period/tender locks. This avoids
a late document foreign-key party lock inverting sale's party-before-period
order; the shared guard also stabilizes party flags through posting. Reversals
prelock every party present in the original header or journal in sorted order,
including opening/accountant journals with no header party.
Refund candidates are read without locks,
then candidate and explicit-target documents are jointly prelocked; only those
candidates are locked/consumed. This preserves FIFO without taking balance locks
before document locks. Two original balance rows lock in sorted entry order;
open-amount updates check compare-and-set affected-row counts.

Linked returns/allowances lock their original sale before the original balance;
new transaction-private documents do not introduce a visible competing lock.
Reversal checks allocation dependencies and full unsettled residual under the
same original document/balance locks. Original sales with issued allowances are
dependent and cannot be blindly reversed. Card settlement reversal remains
blocked until real source unwind exists.

`DocumentBalance` reports signed original/open amounts, actual persisted
`allocated_amount` and every allocation's direction, amount, counterpart document
and entry kind. A zero residual caused by reversal is not reported as allocated
or paid. Drillthrough uses allocation amounts rather than the entire unpaid
invoice total. Existing financial report calculations already consume residual
AR/AP; no second financial calculation engine is added.

## S2 dependency and license boundary

### Accepted quote terms: explicit S2 insertion contract

S3's trusted `load_accepted_quote_commercial_facts_tx(tx, work_id)` returns the
exact accepted `render_document.terms.payment_terms_days`. S2 owns the sale
consumer and header/offer snapshot extension; S4 owns only subledger insertion.
For `Some(accepted_facts)` on the internal fulfillment path, S2 constructs
`subledger::AcceptedQuoteTerms::new(accepted_facts.render_document.terms.payment_terms_days)?`
and calls `insert_entry_with_accepted_terms(tx, party_id, "receivable",
document_id, journal_id, positive_on_account_amount, accepted_terms)`.
For no accepted revision, continue calling the unchanged `insert_entry(...)`.
No external SaleRequest field or current-profile fallback is added.

`AcceptedQuoteTerms` is a non-Deserialize internal type with bounded optional
days (0–3650). An accepted `None` explicitly stays unknown: SQL stores NULL
days/due date with source `accepted_quote_revision`, never current party days.
Known days derive due date from actual invoice posted UTC date plus agreed
days. The override is limited to original positive receivables; supplier AP,
deposits, refunds and unrelated callers retain existing insertion behavior.
Migration 0058 extends only the provenance constraint, preserving old rows.
Allowance credits subsequently inherit those original accepted due facts through
the already implemented correction path. S2's existing generic RenderDocument
terms projection preserves the new source without an S2 calculation change.

The S4 focused DB regression changes current customer terms to 60 days, inserts
accepted 7-day/unknown invoices and a direct current-policy invoice, checks due
dates and stored render provenance, changes current policy again to 90 days,
then verifies a linked allowance retains the original accepted 7-day due facts.
S3's separate accepted-quote fulfillment regression remains the end-to-end
source/approval/revision integration gate.

S2 commit `8965aa0078796e39f740abaf15c60756cee31e35` adds the exact
`sale_credit_note` original-on-account/render evidence predicates and unit test.
Migration 0057 permits its document type. The credit lines have zero quantity and
unit price but positive allowance `line_amount` and `net_entitlement`; S2 must
render these stored facts without multiplication. AR disposition has negative
original-on-account evidence; liability disposition has zero original AR. S2
deferred sealing captures final precommit lines/pricing/subledger atomically.
Controlled dependency import is coordinator-owned and remains required.

Independent implementation was informed by Meteroid's pinned
[derived invoice balance](https://github.com/meteroid-oss/meteroid/blob/c72f3f05715a122c70e14b51e42fecd111b57e87/modules/meteroid/crates/diesel-models/src/query/invoices.rs#L652-L735)
and [cumulative credit guards](https://github.com/meteroid-oss/meteroid/blob/c72f3f05715a122c70e14b51e42fecd111b57e87/modules/meteroid/crates/meteroid-store/src/repositories/credit_notes.rs#L607-L883).
Its [refund boundary](https://github.com/meteroid-oss/meteroid/blob/c72f3f05715a122c70e14b51e42fecd111b57e87/modules/web/web-app/features/invoices/CreateCreditNoteDialog.tsx#L472-L479)
reinforces that credit issue is not proof of money refunded. No AGPL source was
copied; no proprietary licensing decision or hosted dependency was introduced.

## Verification status and required gates

Clean HEAD `75ff03c04b9bf40b6a9248f3d5f40d2926200424` compiled and runtime
listing asserted exactly eleven nested S4 DB cases. All eleven DB regressions,
four S4 pure tests and five affected S2 snapshot cases (two DB) passed. Separate
default Rust unit execution passed 203 with 204 ignored. Required normal script
stopped at Clippy: the accepted-terms type/constructor/function lack their pending
S2 production consumer. No warning exemption was added. Formatting and diff
checks passed; frontend/Python stages were not reached. See
`payment-credit-implementation-evidence.md` for exact commands/HEAD/logs and
cleanup. Normal verification, accepted-quote fulfillment, tenant/capability route
tests and independent review remain required before aggregate acceptance.

Scheduled commands from the repository root, with a lane-owned Cargo target:

```sh
./scripts/verify-local.sh
cd backend
cargo test domain::payments::credits::tests
cargo test live_tests_payments_upgrade -- --ignored --test-threads=1
```

DB regressions cover accepted terms/unknown terms versus current policy and
credit due provenance; party-before-period ordering with a blocked-party/NOWAIT
period probe; partial/split payments; two allocations racing; reverse
target order across separate posting periods; return vs payment and ambiguous
original rollback; reversal vs allocation; draft/replay/version/cancel/cap;
concurrent credit issues and payment vs credit; paid allowance liability with
separate refund; deposits/advances and dual-role customer AR/supplier AP. Every
test uses OwnedTestPostgres and serialized LIVE_DB, never protected port 5433.
Journal balance is asserted; service allowances produce no stock events. S2
stored credit renders are checked for zero quantity/price, positive recorded
allowance, signed AR versus liability evidence, and immutability after a refund.
Rounding and actual inventory quantity/value regressions passed. Cross-business
authorization, public-projection,
browser and aggregate release gates need fresh measured evidence on combined
HEAD. Parent/coordinator owns scheduling, independent final review and publication.

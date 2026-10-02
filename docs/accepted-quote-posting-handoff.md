# S2 accepted quote posting source checkpoint

S2 preserves the accepted quote's issuer/customer identity, agreed payment terms,
offered text and customer reference through existing sale posting. The invoice
retains its own number, UTC posting date and recorded amounts; stock, revenue,
credit eligibility, allocations and accepted-line fulfillment remain on the one
existing financial path.

## Source and dependency contract

Worktree: `/Users/mohsinkhan/Documents/Codex/kawave-upgrade-worktrees/documents`.
Source base: `f6cbb05eaf9c70d15518d155f0ad5f3da3b61c1a`. Main and other lanes were
not edited or merged. Source preparation was explicitly authorized by parent;
no compilation/database/browser/provider work was started without a slot.

S3 source read at `54156049` (canonical facts introduced by `1419c278`):
`domain::sales_work::quote_approval::load_accepted_quote_commercial_facts_tx`.
S2 calls it at the top of internal reservation-owner posting; S3 does not need a
new fulfillment call signature. The caller holds its work row before financial
locks. The loader returns None for legacy orders; direct sales do not call it.
S2 checks matching work/party and QAR/non-tax recorded quotation identity before
copying the safe public header. No customer SaleRequest override was added.

S4 interface was initially observed read-only during its owned edits, then
confirmed committed at `ad7e29a002952ee4c9577cd999ac0c363dd544c9`:
`AcceptedQuoteTerms::new(Option<i32>)` and
`insert_entry_with_accepted_terms(tx,party,"receivable",document,journal,amount,terms)`.
S2 consumes those exact names/signature; S4 owns insertion and migration
`0058_accepted_quote_due_provenance.sql`. Optional unknown agreed days are retained
without rereading party policy. The existing actual invoice date anchors due_on.
No S4 file was changed by S2. Parent must propagate S4's `ad7e29a` implementation.

S2 supplies the optional `RenderDocument.accepted_offer` contract documented in
[document-contract.md](document-contract.md). serde default plus omit-if-None
preserves old fixture bytes. The typed checksum covers offered text/reference
when present. Metadata is captured once in the immutable issue header and sealed
into the stored canonical snapshot with the existing deferred trigger/outbox.
A failed header/AR/audit/deferred seal aborts the whole existing posting transaction.

## Concrete integration requests through parent

1. S1: reserve a fresh S2 tenant migration ID and return it. The complete SQL is
   [accepted-quote-invoice-migration.sql](accepted-quote-invoice-migration.sql),
   deliberately outside the executable migration directory until assignment.
   It adds accepted_offer to the immutable header and extends the canonical SQL
   builder. It does not touch or repeat S4's 0058 due-provenance constraint.
2. Coordinator: propagate approved S3 `1419c278` + `54156049` (and existing quote
   dependencies) and S4 `ad7e29a` accepted-terms interface/0058 to documents.
   The S2 current base has neither implementation; this checkpoint cannot compile
   or post accepted quotes before that combined head exists.
3. S3: add `accepted_offer: None` to the canonical_quote_document RenderDocument
   literal. No fulfillment caller change is needed. Extend the existing real-DB
   quote test to assert exact business/work/revision/hash, offered_terms and
   customer_reference in the issued/replayed invoice's accepted_offer. Prefer
   custom offered text in the issue request so success cannot be inferred from
   generated day-count text. Keep changed profiles/terms and concurrent retry.
4. S5: map accepted_offer.offered_terms into RenderSnapshot.terms and
   accepted_offer.customer_reference into references; bind/check business_id to
   the authorized artifact business. The adapter currently uses canonical digest
   but omits these display fields. No money recomputation is required. S6 consumes
   the same optional fields and must label their accepted-offer provenance.
5. Parent: return the resulting exact combined dependency head/migration ID and
   grant the documents heavy slot before affected checks. S2 then runs format /
   Clippy / unit and owned DB regression checks; S3 runs its existing accepted-
   quote profile/terms/concurrent-fulfillment test on that same contract.

## Actual checks and boundaries

Passed only source-level checks in this checkpoint:

```sh
rustfmt --edition 2024 --config skip_children=true --check backend/src/domain/document_snapshot.rs backend/src/domain/document_snapshot_tests.rs backend/src/domain/ledger.rs backend/src/domain/sale.rs
git diff --check
```

Two additional authored unit tests cover exact work/party/QAR/term guards and
optional-offer canonical digest changes when offered text/reference changes.
They are not run yet. S3 already authored the real database rename/effective-
terms/concurrent-fulfillment regression; no pass is asserted for it here.
Previous S2 normal and truncate-correction passes are recorded separately and
cannot certify these new sources. No protected database/service/environment,
production action, real email or remote push occurred. No new environment variable
or dependency.

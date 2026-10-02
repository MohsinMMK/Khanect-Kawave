# Immutable document transaction-date contract v1 (S2)

This contract implements the parent-authorized immutable interface for S4's
transaction-date contract v1 (foundation source 383aa08). It is authored on S2's
clean ed1f43e checkpoint; no unconfirmed baseline is merged and no S4 financial
writer, live ledger query or migration 0072 is edited.

## Exact DTO / renderer interface

Additive top-level RenderDocument contract_version 1 fields, appended after
accepted_offer in canonical serde order:

```rust
pub transaction_date: Option<String>,
pub transaction_date_source: Option<String>,
```

Both are serde defaulted and skipped when None. Present transaction_date is
strict YYYY-MM-DD, with calendar validation on deserialization. Valid recorded
sources are explicit (entered by staff) and server_today (admitted server Qatar
business date). The database owns source validation. No backdate_reason or
transaction_sequence is added to the public render contract. Existing issued_at
is actual posting/issue time, and is never changed or derived from effective date.

S5 can use date.as_deref() / source.as_deref(). Label Transaction date separately
from Issued/recorded at. Never invent midnight/timezone timestamps for a date,
claim a June transaction was issued in June, or label server_today as staff input.
S6 uses the immutable fields on document/print views; invoice lists/filter/live
records consume S4's separate live document contract.

## Legacy and financial boundary

Missing or JSON null frozen fields deserialize to None and are omitted on
serialization. Old canonical fixture hash stays exactly unchanged, preserving
artifact identity/checksums. A sealed old JSON is read as stored; never inject
current SQL/profile/clock dates. Legacy snapshot_version 0 never gets date fields,
even through the SQL fallback. Old issued headers with null recorded dates also
keep their old shape. New issue with recorded date/source appends both fields
in the existing deferred seal; actual posted_at, journals, audit and stock clocks
remain untouched.

S4 live DocumentView/DocumentSummary fallback is independently
COALESCE(transaction_date,(posted_at AT TIME ZONE 'Asia/Qatar')::date), with
legacy_recorded source. Both may be null when no posted date exists. Such fallback
is a live read provenance, never an original historical claim, never inserted
into RenderDocument and never a reason to recompute an old artifact/hash.

Operational quote snapshots have both fields None. Quotes do not advance economic
history. A fulfilled invoice captures its own root economic date; it must not
borrow the quote creation/approval date. Accepted identity/offer and terms remain
frozen exactly as before.

## Integration requests and evidence

S3/coordinator applies docs/integration-patches/document-transaction-date-quote.patch
(two None initializer fields; no quote workflow/financial changes). The old S2
entity companion was already included by S4's 383aa08 base; this date companion
is additional and applies on that initializer too.

S1 must reserve a fresh tenant migration after 0072, then install/review the draft
at docs/document-transaction-date-migration.sql. It replaces only the existing
owned build_document_render_snapshot function with the same monetary/identity/
accepted-offer logic plus optional frozen dates. It has no ALTER/UPDATE/DELETE,
no historical migration modification, and no data backfill. Existing loader's
COALESCE(stored render_document, builder) remains untouched. Migration installation
and DB acceptance are pending, so DTO source alone does not claim dates already
appear on newly posted documents.

Integrator must pin the approved combined source and apply the companion and
reserved migration before compiling/testing. Current S4 milestone3 files are
being authored in its own worktree; do not merge dirty source or overwrite them.
S2 does not self-assign a migration ordinal or self-grant a resource slot.

Reference fixture: backend/src/domain/fixtures/render_document_v1_transaction_date.json
shows a June 1 effective date with the unchanged October 2 actual issue timestamp.

Authored reference test:
effective_date_is_optional_and_does_not_rewrite_actual_issue_time proves absent/
null old hash stability, ISO date projection/roundtrip, separation from actual
issued_at, unchanged amounts/lines/terms, no internal reason/sequence, invalid
calendar rejection and hash sensitivity to new date/source. Existing canonical
fixture gate stays unchanged. Source formatting, diff and companion application
checks pass; compiler/normal verify-local.sh/disposable DB checks are not run
without the coordinator's slot. A temporary malformed draft patch was corrected
before publication; the final companion passes git apply --check.

No new environment variable, dependency, runtime change or manual/live data entry.

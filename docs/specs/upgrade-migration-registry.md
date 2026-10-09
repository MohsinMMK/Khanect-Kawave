# Upgrade migration registry

Parent approved 2 October 2026. Baseline business migrations remain through 0046; historical checksums are immutable.

| Lane | Business migration ordinals | Control migration ordinals |
| --- | --- | --- |
| Retained identity foundation | 0047–0048 | 0001–0005 |
| S2 document identity/numbering/audit | 0049–0052 | — |
| S3 quote approval | 0053–0056 | — |
| S4 payments/corrections | 0057–0060 | — |
| S5 artifacts/delivery | 0061–0064 | — |
| S1 identity/member follow-up | 0065–0068 | 0006–0009 |
| S2 accepted-offer invoice snapshot follow-up | 0069 | — |
| S2 party-profile persistence completion | 0070 | — |
| S2 party entity type, S4 transaction dates, S2 document dates, S2 contact details | 0071–0074 | — |
| Invoice and quotation redesign (B2 drafts, B3 quote decline, B4 sale presentation) | 0075–0077 | — |
| Invoice and quotation round 2 (R2-BA settings/numbering, logo/issuer presentation) | 0078–0079 | — |
| Invoice and quotation redesign round 2, R2-BB (reminders, public invoice links, register filter index) | 0080 | — |
| Invoice and quotation round 2 (R2-BC invoice terms override, line discounts) | 0081 | — |
| UX simplification B1 (POS held carts) | 0082 | — |

Only the assigned lane writes its reserved SQL. Unused ordinals remain gaps. S1 owns shared route/module/dependency registration. Control migrations are replayed only in kawave_control; every registered business replays business migrations in its pinned schema, including legacy public compatibility. No protected database migration is authorized by this registry.

S1 control migration `0006_business_access.sql` now implements canonical invitation bindings and safe membership command receipts. S1 tenant 0065 is now `0065_business_configuration.sql`; tenant 0066–0068 and control 0007–0009 remain unconsumed; do not reuse another lane’s block.

S1 assigns **0069_accepted_quote_invoice_snapshots.sql** exclusively to S2 on 2 October 2026 for the reviewed source in `documents/docs/accepted-quote-invoice-migration.sql` (source checkpoint 202db98; observed SHA256`2b3d8e89e5ffaed08597f32295061886d44a93d85868c0eed9c6b83b5df57572`). 0069 is beyond every published/reserved business block, so none of0049–0068 is reused. S2 owns final SQL/code/tests and may revise draft bytes before first publication. S4’s0058 accepted-terms due-provenance migration remains separate and unchanged. Preserve historical executed migration bytes/checksums, apply only on scheduled disposable schema sets, and report combined-head migration/snapshot tests.0066–0068 remain reserved to S1 even while unused.

Parent explicitly authorizes the coordinator to reserve **0070** exclusively to S2 for the narrow party-profile persistence gap (optional address, legal name and named contact), on 2 October 2026. The coordinator verified this ordinal is absent from the authoritative registry and every current lane/candidate executable migration directory before assignment. S2 owns new SQL, domain party and corresponding parties HTTP handler only for this completion; S1 shared mounts remain unchanged. No historical migration is edited, no existing snapshot is backfilled or reserialized, and this reservation is not migration or production acceptance. Source, schema/legacy compatibility and immutable future-issue behavior require the combined disposable tests before integration acceptance.

The [invoice and quotation redesign plan](../refinement/invoice-quote-redesign-plan.md) (8 October 2026) reserves **0075–0077**:

| Migration | Content |
| --- | --- |
| `0075_invoice_drafts.sql` | New `invoice_drafts` table (open/consumed/discarded, version CAS, creator + idempotency key unique, content ≤256 KiB) and a guard trigger: no delete/truncate, only open rows change, one version step per change, identity/creator/key/hash/creation time immutable. No existing row is touched. |
| `0076_quote_decline.sql` | Adds `declined` to the relation-scoped `quote_revisions.state` CHECK, replaces `protect_quote_revision_snapshot()` (pending → declined allowed), and adds immutable `quote_decline_receipts`. No existing revision changes state. |
| `0077_sale_presentation.sql` | New immutable `document_issue_presentations` (customer reference/notes for new direct sales) and a `build_document_render_snapshot` replacement that appends `presentation` only when such a row exists. Sealed snapshots are never rebuilt or backfilled; documents without a presentation row render byte-for-byte as before. |

Round 2 of the same plan reserves **0078–0079** to lane R2-BA (0080 and 0081 belong to R2-BB and R2-BC):

| Migration | Content |
| --- | --- |
| `0078_document_settings.sql` | Adds nullable/defaulted "Invoices & quotes" columns to `shop_settings` (quote validity days, default notes/terms, payment details, footer, return policy, receipt reference/notes flag, invoice and quote number prefixes) with CHECK constraints. Existing rows keep today's behaviour and number formats. |
| `0079_business_logo_and_issue_presentation.sql` | New immutable `business_logo_assets` (PNG/JPEG/WebP ≤256 KiB, unique SHA-256, no update/delete/truncate), `shop_settings.current_logo_asset_id`, nullable `document_issue_snapshots.issuer_presentation`, and a `build_document_render_snapshot` replacement that appends `issuer_presentation` only when captured. Sealed snapshots are never rebuilt; documents without it render byte-for-byte as before. |

Lane R2-BC owns **0081** (0080 stays reserved to R2-BB):

| Migration | Content |
| --- | --- |
| `0081_invoice_terms_override_and_line_discounts.sql` | Adds `invoice_override` to the `subledger_entries.payment_terms_snapshot_source` CHECK; new immutable `document_payment_terms_overrides` (kind, 0–3650 days, effective due date, actor) with an insert guard (issued, unsealed, non-accepted-offer customer sale; due date = business date + days) and no update/delete/truncate; index `devices (variant_id, status, id)`; and a `build_document_render_snapshot` replacement (verbatim 0079 plus optional line `line_discount_amount`/`line_discount_percent` and override-first `terms`). No existing row or sealed snapshot changes; documents without these facts render byte-for-byte as before. If 0080 also replaces the builder, the later-merged lane must fold the other's changes into its copy. |

Each applies once per business schema (legacy public plus every managed tenant). Managed tenants need the migrate CLI before the frontend uses these features. Evidence is the disposable-database runs recorded in the plan; no protected database is migrated.

Round 2 of the same plan reserves **0080** to lane R2-BB (0078–0079 belong to R2-BA):

| Migration | Content |
| --- | --- |
| `0080_invoice_followup.sql` | Partial index `subledger_entries_open_receivable_document_idx` (document, open receivables) for the register `payment_state` filter; immutable `invoice_payment_reminders` (one row per staff reminder, bound to a `reminder`-purpose document delivery, frozen subject/body/outstanding amount); `invoice_share_links` (SHA-256 token hash only, bound to business, sale and frozen render digest, 1–90 day expiry) with a guard trigger: no delete/truncate, identity and expiry immutable, revocation final, view/download counters only advance. No existing row is changed. |

The [UX simplification program](../ux-simplification/program-plan.md) reserves **0082** to lane B1 on 10 October 2026 (owner decision D4): `0082_pos_held_carts.sql`, a new non-posting `pos_held_carts` table (open/consumed/discarded, version CAS, creator + idempotency key unique, bounded content, unique consumed document) with the same no-delete/no-truncate and open-only-change guards as 0075. No existing table, row or historical migration changes. The orchestrator verified 0082 is absent from `backend/migrations/` before reserving it.

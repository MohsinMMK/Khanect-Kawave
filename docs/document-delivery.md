# Document artifacts and delivery v1

Lane 5 implementation, 2 October 2026. Source, standalone tests, combined API acceptance and real mailbox receipt are distinct gates. Modules are independently implemented; no AGPL reference source was copied.

## Frozen rendering and scope

S2's `domain::ledger::document_snapshot::RenderDocument` and `render_document_sha256` are authoritative. `snapshot_adapter::from_render_document` is display-only and passes through supplied money, quantity, recorded net/gross and original signed AR/AP strings. It never multiplies prices, rounds, allocates legacy discounts, derives residual balances or reads current business/customer masters. Legacy snapshot version 0 displays unavailable historical issuer/party identity and missing line net entitlement explicitly. A nullable customer on a new walk-in sale does not require email.

Commercial types: sale, sale return, sale credit note, supplier purchase, customer purchase, purchase return, customer receipt/deposit/refund and supplier payment/advance/refund. Supplier purchasing/AP remains distinct. Journal, stock/inventory and warranty documents are rejected by this renderer until they have specialized projections. Costs, journal lines and private staff memo never enter S2's public input.

Simple and detailed templates share frozen facts. Detailed adds recorded references/terms. A4/A5 repeat table headers and wrap long text; 80mm thermal measures natural content height with trusted local script, caps a roll page at 2m and paginates longer output. Customer text is escaped. Only bundled DM Sans/Montserrat OFL fonts use data URLs; no external images/fonts/network inputs. Fonts and licenses are under `document_delivery/fonts/`; Arabic and emoji use installed platform fallback fonts, requiring visual acceptance on the target renderer.

## Artifact and request identity

`ArtifactSelection {template: simple|detailed, template_version: 1, paper: a4|a5|thermal}`. Artifact request uses `expected_snapshot_version: i32`, selection and normalized 1–80 character `idempotency_key`. Typed server hashes bind authorized business/actor/operation and snapshot/display input. Same key/hash replays; changed command conflicts. Snapshot version and canonical digest are separate from display adapter input checksum.

Immutable key: `businesses/{business}/documents/{id}/snapshots/{snapshot_version}/{snapshot_sha256}/{template}-v{template_version}/{paper}/{pdf_sha256}.pdf`. Migration 0061 stores the first committed complete PDF bytes in a tenant-local immutable artifact table, bounded to 10 MB. Duplicate rendering returns the first committed artifact; changed display input for the same snapshot/template identity fails integrity. Retrieval verifies exact byte length/hash. This DB-backed initial storage avoids a mutable filesystem artifact and remains compatible with a future object-store adapter using the same key.

Document download is independent of email. It uses current capability/document-kind authorization and a pinned tenant pool, returns attachment PDF with private/no-store and nosniff, and never exposes a public filesystem path or guessed artifact URL. Artifact request deduplication is separate from delivery deduplication.

## Transactional requests and worker state

`repository::enqueue(&mut Transaction<Postgres>, &DeliveryAccess, &RenderSnapshot, &DeliveryRequest, Option<&SealedNotification>) -> DeliveryView` writes request and delivery audit event in the caller transaction. `DeliveryAccess` is server-authenticated `{business_id, actor_id}`, not a JSON business/schema selector. Recipient email/name is explicitly supplied and frozen at enqueue; retry cannot silently use a renamed customer or edited email.

States: queued, rendering, ready, dispatching, provider_accepted, delivered_confirmed, bounced, retry, failed, uncertain, suppressed. Current financial/settlement state remains separate. Provider acceptance is not inbox receipt. Internal `repository::record_confirmation(tx, &ProviderConfirmation)` binds a verified provider event to business/document/delivery/message ID; exact event replay is idempotent, changed payload conflicts, and later delivered events cannot erase a bounce. No unsigned public webhook is mounted. Local MIME spool stays ready with `local_captured_at` and an explicit capture event; it is neither provider acceptance nor delivery confirmation and is not automatically reclaimed.

One bounded `service::process_one` claims tenant-local due work, creates a durable attempt, renders/stores/verifies the required PDF, runs the mandatory authoritative source guard, persists send_started, then calls the transport. No permissive DispatchGuard default exists. S1/S3 must provide current business/actor and source checks before mounting a worker. One semaphore bounds renderer work across artifact endpoints and workers. Stale/expired lease owner+claim versions cannot acknowledge newer work; live DB clock is checked after row locks.

Known pre-acceptance failures may retry with bounded backoff, maximum eight attempts. Claims alone do not consume attempts. A renderer invocation does consume an attempt; crashed pre-send attempts remain recorded. Timeout/disconnect after possible external emission or a dispatch lease expiry becomes uncertain and is never automatically resent. The same delivery dedupe key and exact document/artifact/recipient remain available for authorized reconciliation. An accepted response followed by DB-ack failure also remains uncertain after recovery.

Deadletter insert and failed-source transition commit in one transaction. If insertion fails, source and open attempt remain; expired exhausted pre-send work can be archived again safely later. Source deletion is prohibited, including after successful archival. Statement-level TRUNCATE guards cover every retained delivery/artifact table, including empty-table CASCADE; durable attempt identity and completed outcome cannot be overwritten or deleted. Exhausted/uncertain/accepted/bounced work cannot be blindly retried. New sends are explicit authorized requests.

## Exact S3 encrypted quote enqueue contract

S3 retains the authoritative quote work→revision→grant locks and transaction. After creating the grant, build the frozen display snapshot and call:

```rust
let sealed = sealed_notification::seal_quote_notification(
    key, &snapshot, &recipient, grant_id, revision_number, expires_at,
    SecretNotificationBody { subject, text: raw_link_body },
)?;
let result = repository::enqueue(tx, &access, &snapshot, &request, Some(&sealed)).await?;
// Commit grant and delivery together; errors roll back both.
```

S1 feature checkpoint `fb556a8643c11382beade05ed91bc2a324728aab` freezes the shared `QuoteNotificationBinding`/`QuoteNotificationContent` and quote-specific authenticated sealing/opening API. S5's adapter calls that exact API; lifecycle `PlainMessage` encryption and S5 custom binding hashes are superseded. No duplicate cipher or envelope is implemented here. `SealedNotification` contains preassigned delivery_id, ciphertext envelope, grant_id and i32 revision. Raw approval token/link never enters the financial snapshot, ordinary DB field, audit, Debug or error. S1 authenticated associated data binds business/document/revision/canonical snapshot digest/grant/delivery/recipient/expiry with a separate quote domain/purpose. The canonical snapshot digest includes the source version; S5 additionally validates claim snapshot identity/version consistency.

S3's `DispatchGuard::prepare(tx, claim)` must lock authoritative business/actor/work/revision/grant before the delivery row, then reject obsolete/revoked/expired/accepted/cancelled revisions and recipient mismatch using a fresh DB clock. After that, `open_quote_notification(key, claim, locked_grant_expires_at, observed_at)` verifies envelope bindings and supplies decrypted subject/text in memory. Suppression records a safe code and purges ciphertext. Accepted, failed and uncertain outcomes also purge ciphertext; expiry suppression uses S3's fresh locked grant. SealedNotification keeps the four frozen fields; grant expiry comes from the locked source, without introducing a second expiry authority. The guard and durable dispatch marker share the transaction; later revocation still invalidates the capability itself. These contracts are not a claim that external send and database commit are one atomic operation.

S3 request-idempotency replay must resolve its existing grant before minting another grant/token. S5's retry reuses the original grant/document/recipient and never performs another financial posting.

## S1 mounting and production bridge

S1 owns `lib.rs`/HTTP registry/dependencies/config/startup. Requested mounts: `pub mod document_delivery;` in `lib.rs`, and `mod document_delivery;` in `http/mod.rs` and seven documented artifact/status/download/delivery/status/list/retry routes. Attach `DocumentDeliveryDependencies {snapshot_source: Arc<LedgerSnapshotSource>, renderer: Option<Arc<ChromeRenderer>>}`. Existing `AuthUser::tenant_pool`, business binding and `Capability::{DocumentExport,DeliveryRequest}` are used. Cashier projection limits are enforced independently of generic capability flags. Existing CSRF/Origin middleware must cover mutations. Handler errors also receive private/no-store.

Local `DocumentTransport` validates the required PDF and writes an immutable multipart MIME spool through an fsynced temporary file and atomic hard link. Same key/bytes replays; different bytes conflict. Disabled transport fails closed. Production provider bridging remains unimplemented pending S1 coordination: preserve shared durable quota and add required attachments, provider ID and explicit pre-acceptance/uncertain/terminal outcomes. No production API key, provider experiment or real email was used.

Renderer executable is explicit via caller configuration, e.g. `KHANECT_DOCUMENT_RENDERER_EXECUTABLE`; no discovery from request input. Chrome/Chromium runs headless with a private 0700 temporary directory/profile, network-disabled flags and restrictive CSP; sandbox is retained (no `--no-sandbox`). Timeout is 1–30 seconds; own process group is killed/reaped on timeout. Max JS heap 128MB and one renderer process are hints, not a proven total-RSS limit; production requires an OS/container resource boundary.

## Production Linux packaging assessment

Provision a maintained distribution Chromium package plus Latin/Arabic/emoji fallback fonts (e.g. Debian `chromium`, `fonts-noto-core`, `fonts-noto-color-emoji`) in an isolated non-root renderer environment with the browser sandbox enabled. Configure an absolute executable path and verify it against packaged filesystem content. Bundle the existing OFL font bytes/licenses with the API. Do not use a paid renderer or depend on hosted Midday/Supabase. Package size/RSS/CPU/page throughput and font appearance on the actual Linux image are not measured yet; do not infer 2CPU/8GB VPS capacity from this Mac.

Release requires scheduled measurement of representative long/multipage concurrent requests, timeout/process cleanup, bounded container memory/CPU, artifact backup/restore and target-font rendering. No live VPS installation/change was performed.

## Reminders

Eligibility infrastructure is disabled by default and performs no external recurrence. Enabling requires confirmed audience/cadence/authorization and current customer AR, known due date, posted/unreversed record, positive S4 residual, undisputed status, permitted recipient and cooldown/occurrence deduplication. Fresh payment/dispute facts must be checked again under the authoritative lock immediately before dispatch. Supplier AP and legacy unknown due dates do not qualify. This lane does not enable recurring messages.

## Verification and remaining gates

Standalone harness: `CARGO_BUILD_JOBS=1 cargo test --offline --manifest-path /tmp/kawave-delivery-lane5-check/Cargo.toml`; 26 tests passed (18 lane tests, 7 shared crypto tests and 1 shared capability test), 3 scheduled checks ignored on the last completed run. `CARGO_BUILD_JOBS=1 cargo clippy --offline --manifest-path /tmp/kawave-delivery-lane5-check/Cargo.toml --all-targets -- -D warnings` passed, including all seven handler signatures compiled against a temporary auth/state interface. Subsequent disabled-transport classification, guard-retry and S1 frozen quote-API alignment require the next granted slot to rerun these checks; the new S1 feature checkpoint itself is not yet compile-accepted. Temporary harness consumes S2's current types, S1's crypto/capabilities and the current error module read-only; auth, source loader and database test support are temporary compile stubs. It does not prove mounted HTTP/auth/worker integration. Repository source is formatted with `rustfmt --edition 2024 backend/src/document_delivery/*.rs backend/src/http/document_delivery.rs`.

Pending: accepted foundation/S2 propagation, mounted compilation and normal `./scripts/verify-local.sh`, two coordinator-scheduled ignored owned DB tests, serialized real Chrome PDF rendering/text extraction/page-image inspection, S1 production transport and S3 source guard, exact combined-head independent review/browser acceptance. Real authorized mailbox receipt and received PDF are a separate release gate; local spool/provider accepted state does not satisfy it. No deployment or publication by this lane.

## Independent inspiration

[Midday generate-invoice](https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/worker/src/processors/invoices/generate-invoice.ts) informs render→store→deliver decomposition. Its number-only upsert path is replaced by immutable identity. [Midday send-invoice-email](https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/worker/src/processors/invoices/send-invoice-email.ts) and [EmailService](https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/packages/notifications/src/services/email-service.ts) motivate required-attachment and explicit failure handling. [Meteroid processor](https://github.com/meteroid-oss/meteroid/blob/c72f3f05715a122c70e14b51e42fecd111b57e87/modules/meteroid/src/workers/pgmq/processor.rs) motivates preserving work when deadletter insertion fails. Both repository LICENSE files are AGPL; Midday's README additionally asks commercial licensing. No upstream code copied and no assertion that AGPL inherently prohibits commercial use.

The coordinator's `resource-schedule.json` currently grants exclusive compiling/build/DB/browser work to identity. Delivery is queued. Do not bypass `heavy_slot.py delivery -- ...` or interpret a standalone compile as the required repository-wide pass. Notification attempts to the parent currently return “An earlier turn submission is not yet confirmed”; this scoped source handoff remains available through final-turn notification.

# Document artifacts and delivery v1

Lane 5 implementation, 2 October 2026. Source, standalone tests, combined API acceptance and real mailbox receipt are distinct gates. Modules are independently implemented; no AGPL reference source was copied.

## Frozen rendering and scope

S2's `domain::ledger::document_snapshot::RenderDocument` and `render_document_sha256` are authoritative. `snapshot_adapter::from_render_document` is display-only and passes through supplied money, quantity, recorded net/gross and original signed AR/AP strings. It never multiplies prices, rounds, allocates legacy discounts, derives residual balances or reads current business/customer masters. Legacy snapshot version 0 displays unavailable historical issuer/party identity and missing line net entitlement explicitly. A nullable customer on a new walk-in sale does not require email.

Commercial types: sale, sale return, sale credit note, supplier purchase, customer purchase, purchase return, customer receipt/deposit/refund and supplier payment/advance/refund. Supplier purchasing/AP remains distinct. Account-only receipts/deposits display supplied recorded totals without an empty invoice item table; deposit/advance/refund labels remain explicit. Journal, stock/inventory and warranty documents are rejected by this renderer until they have specialized projections. Costs, journal lines and private staff memo never enter S2's public input.

Simple and detailed templates share frozen facts. Detailed adds recorded references/terms. A4/A5 repeat table headers and wrap long text; 80mm thermal measures natural content height with trusted local script, caps a roll page at 2m and paginates longer output. Customer text is escaped. Bundled DM Sans/Montserrat and pinned OFL Noto Sans Arabic use data URLs; no external images/fonts/network inputs. Font/license byte hashes are in `document_delivery/fonts/manifest.json`; Arabic provenance pins Google Fonts commit `8b0a1d0f5983c89bc2b93f1b5fb55f9e252744b5`. Native platform fallback remains for scripts not covered by those fonts; Linux packages/font versions and final image digest must be frozen for target acceptance. No proprietary Mac font is redistributed. Since 0079 a document whose snapshot froze `issuer_presentation` also renders its frozen business logo (the immutable asset loaded by id and SHA-256 by the trusted service and embedded as a data URL; CSP `img-src data:` only for such documents), Payment details and Return policy sections and the footer line; the frozen receipt flag lets the Simple sales receipt show Customer reference and Notes. Documents without it keep `img-src 'none'` and identical markup ([contract](document-contract.md#invoices--quotes-issuer-presentation-0079)).

## Artifact and request identity

`ArtifactSelection {template: simple|detailed, template_version: 1, paper: a4|a5|thermal}`. Artifact request uses `expected_snapshot_version: i32`, selection and normalized 1–80 character `idempotency_key`. Typed server hashes bind authorized business/actor/operation and snapshot/display input. Same key/hash replays; changed command conflicts. Snapshot version and canonical digest are separate from display adapter input checksum.

Immutable key: `businesses/{business}/documents/{id}/snapshots/{snapshot_version}/{snapshot_sha256}/{template}-v{template_version}/{paper}/{pdf_sha256}.pdf`. Migration 0061 stores the first committed complete PDF bytes in a tenant-local immutable artifact table, bounded to 10 MB. Duplicate rendering returns the first committed artifact; changed display input for the same snapshot/template identity fails integrity. Retrieval verifies exact byte length/hash. This DB-backed initial storage avoids a mutable filesystem artifact and remains compatible with a future object-store adapter using the same key.

Document download is independent of email. It uses current capability/document-kind authorization and a pinned tenant pool, returns attachment PDF with private/no-store and nosniff, and never exposes a public filesystem path or guessed artifact URL. Artifact request deduplication is separate from delivery deduplication. Metadata/status/replay/cache lookups exclude the potentially 10 MB PDF bytes; download/attachment paths still check full bytes and their digest.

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

S3's `DispatchGuard::prepare(tx, claim)` must lock authoritative business/actor/work/revision/grant before the delivery row, then reject obsolete/revoked/expired/accepted/cancelled revisions and recipient mismatch using a fresh DB clock. After that, `open_quote_notification(key, claim, locked_grant_expires_at, observed_at)` verifies envelope bindings and supplies decrypted subject/text in memory. Suppression records a safe code and purges ciphertext. Accepted, failed and uncertain outcomes also purge ciphertext; expiry suppression uses S3's fresh locked grant. SealedNotification keeps the four frozen fields; grant expiry comes from the locked source, without introducing a second expiry authority. The read/lock-only guard transaction remains open through the bounded provider call; a separate delivery-only transaction commits the durable marker first. This requires two pinned-pool slots and consistent source→delivery lock order. Later revocation still invalidates the capability itself. These contracts are not a claim that external send and database commit are one atomic operation.

S3 request-idempotency replay must resolve its existing grant before minting another grant/token. S5's retry reuses the original grant/document/recipient and never performs another financial posting.

## S1 mounting and production bridge

S1 owns `lib.rs`/HTTP registry/dependencies/config/startup. Requested mounts: `pub mod document_delivery;` in `lib.rs`, and `mod document_delivery;` in `http/mod.rs` and seven documented artifact/status/download/delivery/status/list/retry routes. Attach `DocumentDeliveryDependencies {snapshot_source: Arc<LedgerSnapshotSource>, renderer: Option<Arc<ChromeRenderer>>}`. Existing `AuthUser::tenant_pool`, business binding and `Capability::{DocumentExport,DeliveryRequest}` are used. Cashier projection limits are enforced independently of generic capability flags. Existing CSRF/Origin middleware must cover mutations. Handler errors also receive private/no-store.

Local `DocumentTransport` validates the required PDF and writes an immutable multipart MIME spool through an fsynced temporary file and atomic hard link. Same key/bytes replays; different bytes conflict. Disabled transport fails closed. `provider_transport::ResendDocumentTransport` now implements the dedicated PDF bridge using S1 `EmailConfig`, `SecretString`, `QuotaConfig` and `reserve_quota`, without editing lifecycle transport. Construction requires explicit server-side external authorization plus valid shared Resend configuration. S1 must pass its same control pool/quota service/limits; a separate mail budget would violate this integration contract. This bridge is not mounted or tested yet. It includes the required checksum-verified PDF as Base64, an operation-prefixed stable delivery key, bounded response parsing and provider ID; local capture remains separate. No production API key, provider experiment or real email was used.

Renderer executable is explicit via caller configuration, e.g. `KHANECT_DOCUMENT_RENDERER_EXECUTABLE`; no discovery from request input. Chrome/Chromium runs headless with a private 0700 temporary directory/profile, network-disabled flags and restrictive CSP; sandbox is retained (no `--no-sandbox`). Timeout is 1–30 seconds; own process group is killed/reaped on timeout. Child environment is cleared of database/provider/outbox credentials. Max JS heap 128MB and one renderer process are hints; native development Chrome is not the production resource/network boundary.

## Production Linux packaging assessment

`ContainerRenderer::new(docker, image_digest, timeout, uid, gid)` implements a separate production boundary. The configured non-root UID/GID must match the private job directory. It mounts only the generated input HTML read-only and a private output directory, keeps browser profile/cache in the bounded `/tmp` tmpfs, forwards no API secret environment, and uses a digest-pinned locally provisioned image with `--pull=never`, `--network=none`, read-only root, no capabilities/no new privileges, 512 MiB memory and equal memory+swap (zero swap), 1 CPU, 96 PIDs, 64 MiB `/tmp` and shared memory, 256 open files, zero core dumps and a ~10 MiB per-file ceiling. Chromium sandbox is retained. An image-local `timeout` ends the job within 30 seconds plus 2-second kill grace even if the API client dies; an outer timeout includes 5 seconds for daemon startup and bounded 3-second own-container removal. These are implemented command bounds, not measured Linux performance or a proof that this host enforces cgroups.

`runtime/Dockerfile` is a build recipe only. Release must select and record a reviewed Debian base digest with an existing verified CA bundle, suite, verified archived-package timestamp and exact Chromium/Noto core/emoji package versions; dependencies come from that archive and the image contains `/renderer-packages.txt`. No image has been built, pulled or launched by this lane. The final runtime image digest is mandatory, and no package/provider/network setup happens inside a render job. Default container seccomp/user namespace support must permit Chromium's namespace sandbox; if it fails, rendering fails closed. Do not fix this by disabling sandbox, adding SYS_ADMIN/privileged mode or allowing host network. The coordinator must resolve/test a narrow supported sandbox profile or dedicated isolated renderer runtime on the actual Linux target before enabling this path. Native Mac rendering proves layout only, not this production gate.

The resource and network controls follow [Docker resource limits](https://docs.docker.com/engine/containers/resource_constraints/), [none network driver](https://docs.docker.com/engine/network/drivers/none/) and [Chromium Linux sandbox](https://github.com/chromium/chromium/blob/main/sandbox/linux/README.md). Package size/RSS/CPU/page throughput and target glyph appearance remain unmeasured; do not infer 2CPU/8GB VPS capacity from this Mac. No paid renderer or hosted Midday/Supabase dependency is introduced.

Release requires scheduled measurement of representative long/multipage concurrent requests, timeout/process cleanup, bounded container memory/CPU, artifact backup/restore and target-font rendering. No live VPS installation/change was performed.

## Reminders

Eligibility infrastructure is disabled by default and performs no external recurrence. Enabling requires confirmed audience/cadence/authorization and current customer AR, known due date, posted/unreversed record, positive S4 residual, undisputed status, permitted recipient and cooldown/occurrence deduplication. Fresh payment/dispute facts must be checked again under the authoritative lock immediately before dispatch. Supplier AP and legacy unknown due dates do not qualify. This lane does not enable recurring messages.

Round 2 (R2-BB, migration 0080) adds explicit staff-requested reminders only, still with no schedule or recurrence: `POST /api/documents/{id}/reminders` enqueues a `reminder`-purpose delivery through `repository::enqueue_payment_reminder` with the invoice snapshot and business default artifact selection, and records the frozen subject/body/outstanding amount in `invoice_payment_reminders` in the same transaction. `CanonicalDispatchGuard` runs the ordinary document authority/snapshot checks for this purpose, then `invoice_reminders::prepare_reminder_dispatch` rereads the live receivable (read-only) and suppresses `invoice_paid`, `reminder_outdated` (outstanding changed) or `document_no_longer_eligible`; otherwise it returns the frozen text unchanged so both guard passes agree. See [API](../api.md#payment-reminders) and [policies](../policies.md).

## Verification and remaining gates

Standalone harness: `CARGO_BUILD_JOBS=1 cargo test --offline --manifest-path /tmp/kawave-delivery-lane5-check/Cargo.toml`; 26 tests passed (18 lane tests, 7 shared crypto tests and 1 shared capability test), 3 scheduled checks ignored on the last completed run. `CARGO_BUILD_JOBS=1 cargo clippy --offline --manifest-path /tmp/kawave-delivery-lane5-check/Cargo.toml --all-targets -- -D warnings` passed, including all seven handler signatures compiled against a temporary auth/state interface. Subsequent disabled-transport classification, guard-retry and S1 frozen quote-API alignment require the next granted slot to rerun these checks; the new S1 feature checkpoint itself is not yet compile-accepted. Temporary harness consumes S2's current types, S1's crypto/capabilities and the current error module read-only; auth, source loader and database test support are temporary compile stubs. It does not prove mounted HTTP/auth/worker integration. Repository source is formatted with `rustfmt --edition 2024 backend/src/document_delivery/*.rs backend/src/http/document_delivery.rs`.

Pending: accepted foundation/S2 propagation, mounted compilation and normal `./scripts/verify-local.sh`, three coordinator-scheduled delivery DB tests plus one loopback-provider/shared-quota DB test, serialized real Chrome PDF rendering/text extraction/page-image inspection, S1 mounting/shared quota and production bridge acceptance, S3 source guard, exact combined-head independent review/browser acceptance. Real authorized mailbox receipt and received PDF are a separate release gate; local spool/provider accepted state does not satisfy it. No deployment or publication by this lane.

## Independent inspiration

[Midday generate-invoice](https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/worker/src/processors/invoices/generate-invoice.ts) informs render→store→deliver decomposition. Its number-only upsert path is replaced by immutable identity. [Midday send-invoice-email](https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/worker/src/processors/invoices/send-invoice-email.ts) and [EmailService](https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/packages/notifications/src/services/email-service.ts) motivate required-attachment and explicit failure handling. [Meteroid processor](https://github.com/meteroid-oss/meteroid/blob/c72f3f05715a122c70e14b51e42fecd111b57e87/modules/meteroid/src/workers/pgmq/processor.rs) motivates preserving work when deadletter insertion fails. Both repository LICENSE files are AGPL; Midday's README additionally asks commercial licensing. No upstream code copied and no assertion that AGPL inherently prohibits commercial use.

The coordinator's `resource-schedule.json` controls exclusive compiling/build/DB/browser work. Delivery is queued; use the current grant rather than this dated handoff to decide admission. Do not bypass `heavy_slot.py delivery -- ...` or interpret a standalone compile as the required repository-wide pass. Notification attempts to the parent currently return “An earlier turn submission is not yet confirmed”; this scoped source handoff remains available through final-turn notification.

## Six scheduled PDF cases

`fixtures/pdf-cases-manifest.json` binds six synthetic rendering inputs. Every input has quantity `3.0000`, unit price `0.01`, recorded gross/subtotal `0.03`, discount `0.01`, recorded line net/total `0.02` and tax `0.00`. Credit-note original AR is `-0.02`; other original AR is `0.02`. These strings are copied from each frozen S2 DTO and never recomputed in rendering. Fixture canonical digests are verified through S2's helper in the authored test, rather than trusting Python's fixture encoding alone.

| Case | Scope | Layout bounds |
| --- | --- | --- |
| A4 simple walk-in | No party/email required | 210 × 297 mm, 14 mm margin, 1 page |
| A4 detailed B2B | Recorded contact, reference and 30-day terms | 210 × 297 mm, 14 mm margin, 1 page |
| A5 simple supplier | Supplier/AP labels | 148 × 210 mm, 10 mm margin, 1–2 pages |
| A5 detailed credit, long | Original sale reference and negative original AR | 148 × 210 mm, 10 mm margin, 2–12 pages |
| 80mm simple walk-in | Short native roll | 80mm width, 4mm margin, 40–500mm height, 1 page |
| 80mm detailed Unicode, long | Arabic, accented Latin/Greek and long unbroken identity | 80mm width, 4mm margin, 40–2000mm page height, 2–8 pages |

Granted-slot commands after actual S1/S2 propagation/mounting:

```sh
./scripts/verify-local.sh
cargo test --locked --manifest-path backend/Cargo.toml document_delivery::live_tests -- --ignored --test-threads=1
cargo test --locked --manifest-path backend/Cargo.toml provider_transport::live_tests -- --ignored --test-threads=1
KHANECT_DOCUMENT_RENDERER_EXECUTABLE='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
KHANECT_DOCUMENT_PDF_EVIDENCE_DIR=/tmp/kawave-s5-pdf-evidence \
cargo test --locked --manifest-path backend/Cargo.toml chrome_renders_real_pdf -- --ignored --test-threads=1
python3 backend/src/document_delivery/runtime/review_pdf_cases.py \
  --fixtures backend/src/document_delivery/fixtures --evidence /tmp/kawave-s5-pdf-evidence
```

The offline review tool requires an approved PyMuPDF runtime, records exact tool/PDF hashes, extracted text, monetary label/value pairs, page sizes/counts, glyph bounding boxes against printable margins, embedded font names and PNGs/long-page tiles. Its automated report explicitly leaves visual acceptance pending. Inspect every latest page/tile for overlaps, missing/tofu/incorrect Arabic glyphs, broken headers/rows, clipped long identity and footer/totals placement. On the Linux container, also measure peak cgroup RSS/CPU, verify network isolation and timeout/process/container cleanup under failure, and confirm all fonts and package/image hashes. No PDF/image/resource claim is made until those checks actually run.

## Source-lock and durable-marker ordering

The worker now retains the read/lock-only authoritative guard transaction through the bounded transport call, while a second delivery-only transaction commits its marker first. A completed revision/revocation therefore cannot slip between the source check and normal provider request initiation. Marker persistence has a 5-second deadline and transport a 15-second deadline; guard transaction idle timeout is local 30 seconds. The source guard must never write source rows or lock delivery rows; it is rolled back after the outcome is durably acknowledged with a 5-second deadline. A second fresh guard check after marker persistence catches expiry during its wait. S1/S3 must consume this documented semantic requirement, retain the registered business lease and use at least two pool slots. No claim is made until a real concurrent revocation test passes.

A timeout remains uncertain: external provider work may continue after cancellation, and database locks cannot order actual inbox arrival or undo an already accepted message. Durable marker recovery prevents blind resend, and revocation makes the embedded capability invalid. Production sending stays disabled until source/control authority locking, shared quota, tests and independent review pass.

Static preparation checks passed for the review script's Python syntax, all bundled font/license byte hashes, the original S2 fixture digest and the six authored fixture digests. Rust, database, PDF/browser and image-build checks have not run for the latest container/font/case additions; both new pure tests and scheduled rendering require the delivery grant.

## Provider bridge contract and static findings

The dedicated bridge has fixed HTTPS endpoint, redirects/proxy disabled, 3-second connection/10-second request deadlines, 16 KiB response ceiling and sensitive authorization-header redaction. A complete 2xx response with a bounded nonempty provider ID means provider accepted, never inbox receipt. Missing/malformed/truncated response, non-connection timeout/disconnect, 408/409/5xx/redirect/unknown result is uncertain; only proven connection-establishment failure, shared quota/pacing refusal or complete rate-limit rejection may safely retry. Explicit validation/auth/recipient HTTP rejection is terminal. Required-attachment validation happens before network. Shared quota admission now precedes claim/render and the final authority/expiry checks; failed rendering or suppression consumes the reservation fail-safe. No provider request has been executed here.

Primary [Resend send API](https://resend.com/docs/api-reference/emails/send-email) documents Base64 attachment content and response ID. Its [attachment limitations](https://resend.com/docs/dashboard/emails/attachments) document a 40 MB email ceiling after Base64 encoding and no attachment support on the batch endpoint. Kawave uses a 10 MB PDF ceiling and the single-send endpoint. [Idempotency documentation](https://resend.com/docs/dashboard/emails/idempotency-keys) currently states 24-hour provider retention; Kawave's durable request history and uncertainty quarantine do not expire with that provider window. These are documentation observations, not verified account pricing/quota, sender status, inbox delivery or received attachment evidence.

Static read-only S1 findings: lifecycle `EmailTransport::SendResult::Sent` supplies no provider ID and its existing transport cannot prove PDF attachment delivery; it must not be adapted into the dedicated accepted state. Shared `reserve_quota` currently receives caller time before its internal lock wait. S1 should assess a live post-lock DB clock for quota pacing/window behavior under contention; this lane reuses that API and does not change S1-owned modules or claim that this contention gate passed.

The authored third ignored owned test uses a disposable migrated database and ephemeral `127.0.0.1:0` HTTP stub, with a dummy `.invalid` recipient/key. It checks exact required-PDF bytes and stable operation key, shared quota refusal before a second request, complete provider acceptance, accepted-but-truncated/timeout/5xx uncertainty, and connection refusal before acceptance. Test-only endpoint override is private, loopback-only and never part of production config/routes. This fixture has not run and does not contact Resend or a mailbox.

## Dispatch admission correction and accepted-offer projection

S1's `identity/docs/integration-patches/dispatch-lock-requirement.json` is consumed:
`repository::has_due` is a read-only hint; `DocumentTransport::admit()` executes
before claim/render. Deferred/spent/unavailable admission returns without claiming,
creating an attempt or advancing delivery version. The dedicated Resend bridge
reserves the same durable lifecycle budget once and issues a non-serializable,
non-clone single-use instance-bound admission with a 300-second TTL. Its ordinary
`send()` fails closed; only `send_admitted` can emit. The worker's admission,
guard and marker waits are bounded to five seconds; transport to fifteen seconds;
outcome acknowledgement to five seconds. Keep one worker, two tenant-pool slots
and S1 control/business lease authority through acknowledgement. No quota DB wait
occurs between the last live eligibility check and provider initiation. Racing
workers can spend an unused reservation; this fail-safe overcount never deletes
source work. Rendering/suppression failures still consume the admitted reservation.
Runtime activation remains gated until mounted real concurrency and quota tests.

S2 optional `RenderDocument.accepted_offer` is included in canonical digest and
projected verbatim: offered_terms → `Accepted offer terms`, customer_reference →
`Accepted customer reference`, quote_id → `Accepted quotation`. Its business_id
must match the authorized artifact business, otherwise forbidden. Recorded money
and invoice/date remain unchanged. The newly authored unit case checks text,
HTML escaping, hash change, exact unchanged totals and cross-business rejection;
it has not run until the delivery grant.

Accepted-offer facts remain visible in both simple and detailed templates; simple
layout must not silently omit the agreed terms/reference. Optional frozen agreed
days are shown as `Accepted payment terms (days)`. No current party settings are
consulted and no balance or day-count amount is recomputed.

Mounted acceptance must additionally use the real S1 canonical guard and S3
source commands for quote revision/revocation, member removal and business
suspension while transport is blocked. The newly authored S5 test uses an owned
locked source row to prove the service transaction boundary, not to certify
those cross-owner authority commands. Quote download/print without sending also
requires a S3-owned route/snapshot adapter; ordinary artifact routes authorize
ledger `documents`, while quote IDs belong to `sales_work_items`. S3 may implement
`SnapshotSource` from its frozen revision and call `create_artifact` directly;
S1 owns mounting and S6 controls. Do not enable an email-only quotation artifact
flow or claim that generic ledger routes cover operational quote IDs.

The source-lock DB regression additionally injects provider-acceptance audit
failure after emission, asserts the committed dispatch marker remains, expires
only that owned fixture lease, and verifies uncertainty recovery without a
second transport call. This is authored and unrun until scheduled validation.

S3's current `render_quote_snapshot` projects `Terms`, `Payment terms (days)`,
`Valid until` and `Customer reference`. Simple quotation layout now retains all
those facts as well; accepted invoice facts retain their `Accepted` provenance.
Fact values preserve frozen line breaks via pre-wrap. New pure quotation test
is authored, not run. This change does not create the missing quote artifact
route; that still needs the owning S3/S1 interface integration.

## Two-connection pool and validated live quota blocker correction

The bridge now calls S1 `reserve_quota_live` (validated source `0fb85d6`,
evidence `ff72d836`), rather than the timestamp-directed simulation API.
Its owned regression invokes bridge `admit` under an observed real quota row
lock, then asserts the durable event/pacing timestamp is at or after release.
No provider request occurs in that test. The earlier provider fixture's table
name was corrected to S1's actual `kawave_control.email_send_events`.

Dispatch reserves its delivery connection and authority transaction together
within five seconds BEFORE taking authority/source locks. That same reserved
delivery connection remains checked out across marker commit, final fresh guard,
transport and acknowledgement/result read. No third connection is acquired
under source locks, and the marker connection is not returned for a waiting
revoker to consume. A pre-existing revoker may delay the bounded pair acquisition
without encountering a source lock held by the worker. No stale-revision or
uncertainty protection was relaxed. The new exact cap=2 pool regression queues
a revoker while a guarded dispatcher is paused, requires bounded send/ack,
asserts mutation sees accepted status, and verifies subsequent suppression.
A separate observer connection records committed marker evidence and does not
increase the tested worker/revoker pool's cap. These two new DB tests are
AUTHORED, NOT RUN until the delivery grant. Worker activation remains blocked.

## Focused dispatcher-admission follow-up

`process_one` now takes a single nonblocking, process-wide dispatcher permit
BEFORE recovery/query/quota/claim. A busy caller immediately defers without a
quota reservation, attempt, renderer or pool acquisition. The RAII permit is
held through the existing bounded dispatch and released on return/error or
cancellation. This prevents two concurrent calls from each occupying one
connection in the same cap=2 tenant pool. Source locks, durable marker, live-clock
quota and uncertain outcome rules remain unchanged. S1's current deployment
contract remains one API process/worker; multi-process leader scheduling is not
certified by this gate.

Two focused owned regressions are authored: exact cap=2 two-dispatcher contention
checks immediate deferral and unchanged queued version/attempt while the first
send is blocked, then successful later processing with one attempt each; a real
five-second never-returning transport admission checks no lease/claim/attempt,
render or send both while pending and after timeout, then proves the dispatcher
permit is released. These are UNRUN pending the delivery slot; coordinator owns
independent combined checks and activation stays blocked.

## Native renderer explicit completion correction

Combined source39a64315 passed 249 Rust units, six delivery DB and two loopback
provider DB checks (coordinator evidence `combined-delivery-inventory-results.json`),
but CLI PDF rendering timed out: Chrome wrote a synthetic PDF yet stayed alive.
No partial file was accepted. The correction replaces native CLI file polling
with the official Chrome DevTools pipe protocol on owned FDs3/4, with no listening
port. It waits for exact owned document URL/load/embedded fonts and trusted thermal
measurement, requires correlated successful `Page.printToPDF` Base64 response,
checks bounded output/classic xref offsets/object boundaries/catalog/nonempty
page tree/complete EOF, and requests `Browser.close`. Cleanup kills/reaps only
the dedicated owned process group, including error/timeout paths. Sandbox and
cleared secrets remain; no new dependency or environment variable.

Official sources: [Chrome headless lifecycle](https://developer.chrome.com/docs/automation-and-testing/headless),
[published print/close protocol](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/json/browser_protocol.json),
[Chromium pipe framing specification in implementation](https://raw.githubusercontent.com/chromium/chromium/main/content/browser/devtools/devtools_pipe_handler.cc).
Behavior is implemented independently; no licensed implementation is copied.
The structural gate intentionally supports only standalone classic-xref Skia
output and fails closed for unreviewed encodings; offline PyMuPDF additionally
checks complete page traversal/text/geometry and renders every page for review.
Two focused unit tests cover complete structure vs truncated/invalid output and
bounded stalled/malformed protocol cleanup. Dedicated renderer-check is based
on exact mounted39a64315. Native Chrome is started without a startup window;
otherwise its startup target lifecycle can detach the explicitly created print
session. The renderer creates and loads only its owned target through the pipe.

Actual native acceptance on 2026-10-02: the selected ignored Rust test renders
all six fixtures in 4.25 seconds. A4 simple/detailed use one page each, A5 simple
supplier one page, A5 long credit nine pages, thermal simple one page and thermal
Unicode long six pages (19 total). A5 has compact paper-specific spacing to
avoid a footer-only second page for the short supplier fixture. Offline PyMuPDF
1.28.2 traversed every page, checked exact canonical financial strings/label-value
pairs, paper dimensions and printable bounds, and emitted page PNGs/36 long-roll
tiles. S5 visually inspected all latest page sheets and thermal tiles: headers,
columns, totals, footer, long content and joined Arabic/Greek/Latin remained
legible without overlap/clipping. This is implementation-owner evidence, not
independent final review. Full original Arabic extraction order is not certified:
Skia ToUnicode reorders some glyph runs; the report records an exact localized
Arabic glyph multiset fallback requiring explicit PNG word-order inspection.
Wrapped ASCII identifiers permit whitespace only immediately after their actual
hyphen. Neither fallback changes financial label/value matching.

Verification: `cargo clippy --locked --manifest-path backend/Cargo.toml
--all-targets -- -D warnings` passed; `cargo test --locked --manifest-path
backend/Cargo.toml --lib document_delivery -- --test-threads=1` passed 27 pure
checks with nine separately scheduled DB/native checks ignored. The native
command adds `--lib chrome_renders_real_pdf -- --ignored --test-threads=1` with
explicit local Chrome executable/evidence directory. The offline command is
`runtime/review_pdf_cases.py --fixtures fixtures --evidence <owned-evidence>`
from the module directory using the coordinator's existing PyMuPDF runtime.
All heavy steps use the coordinator's delivery grant/runner. No new environment
variables: existing `KHANECT_DOCUMENT_RENDERER_EXECUTABLE` and
`KHANECT_DOCUMENT_PDF_EVIDENCE_DIR` select native test configuration/evidence.
Read-only process inventory after rendering found no dedicated owned renderer
profiles/helpers remaining. Fresh combined normal verification, independent
review, production container/image/cgroup and an authorized real mailbox with
received PDF remain separate gates; no worker activation/publication follows
from these fixture checks.


## Frozen party-profile display followup (S2 dependency)

Parent subsequently supplied S2 `cfabde3` (party-profile implementation) and
`documents/docs/party-profile-contract.md`. S5 now projects optional typed
`DocumentIdentity.legal_name` and `contact_name` as labelled facts for both issuer
and counterparty, uses its existing frozen address, and preserves multiline
identity facts via the shared pre-wrap note style. Simple/detailed and all paper
sizes consume the same projection; no current party query, master fallback,
financial recomputation or required walk-in email is introduced. No DTO is
redefined in S5. S2/coordinator must import the actual shared DTO commit
`cfabde390746c2ff5b7ce68d1986b8fd892ae15f`, including the S3-owned
DocumentIdentity literal update described in S2's contract. S5 exposes
`document_delivery::snapshot_adapter::recorded_identity_facts(&DocumentIdentity)
-> Vec<String>` for the S3-owned quote display adapter. Its current local
identity closure in `http/quote_approval.rs::render_quote_snapshot` projects only
address/phone/email; S3 must replace it with this helper (or the same frozen
legal/contact facts) after its existing authorization/hash checks. S5 did not
edit the S3-owned handler.

The B2B fixture now contains frozen legal/contact/multiline address fields and
an updated canonical digest; other five cases and the original S2 fixture stay
unchanged. A narrow pure test asserts recorded facts/escaping/newlines on both
templates/all three papers, stable checksum, omitted legacy fields and walk-in
optionality. It is AUTHORED, NOT RUN: renderer-check still has the earlier shared
DTO base39a64315, so direct new-field compilation needs the coordinator's
controlled S2 dependency import. The verified renderer source7001380 and its
19-page evidence remain valid bounded observations; those fixture images do not
certify the subsequent profile followup. Final combined checks must rerun the
pure test, six actual PDFs and latest PNG review on the profile-enabled source.


## Quote revision delivery-history page boundary

S5 publishes `repository::list_for_snapshot(pool, access, document_id,
snapshot_version, snapshot_checksum)`. It applies business, document, revision
and checksum predicates inside SQL BEFORE `LIMIT 100`, with deterministic
created-at/id descending order. This prevents 101 newer deliveries from hiding
an older revision's history. S3's authorized staff adapter must call it using the
frozen quote offer `snapshot_hash`; the shared ledger RenderDocument digest is a
different identity and must not replace that argument. Existing generic ledger
history API remains unchanged. S5 did not edit S3's handler.

An owned disposable-PostgreSQL regression creates an old target, differing-hash,
other-document and other-business records, then 101 newer-revision records. It
asserts generic capped history omits the target while scoped history finds it,
new-revision history stays capped at 100 and invalid version/hash fail closed.
AUTHORED, NOT RUN: parent released the renderer slot to combined validation;
no heavy test self-admission was made. S3's separately authored history-route
regression must also pass on the combined source after switching to this API.


## Final-review Simple/Detailed visibility parity correction

Independent review at combined4ba5843 found browser Simple omitted rich identity
while server Simple PDF/email showed it. The observed S6 browser source and
existing frontend tests gate the whole InvoiceSnapshotDetails block to Detailed:
issuer/counterparty legal name, named contact, address, phone and email; invoice
payment terms/due date and accepted offer reference/terms. Recorded display
names remain present in both templates. The server now applies that presentation
policy only to Simple sales receipts (trusted adapter label Invoice), leaving
other document kinds' existing presentation unchanged. Operational Quotation
retains rich frozen identity and its previously required offered terms, validity
and references in both templates. The exact sales-receipt field contract is S6
`81a6bd1c26e7a5f0cd5ada6416ed4c7a73a392a1` in `docs/frontend-upgrade.md`;
quote browser `frontend/src/features/sales/quote-snapshot.tsx` separately shows
recorded legal/contact/address/phone/email and frozen offered facts. Frozen source objects, checksums and money are unchanged.

S5 publishes `fixtures/template-visibility-v1.json` with the existing canonical
B2B fixture and visible-both/detailed-only values; its new Rust regression covers
both templates on all three paper sizes, escaped rich text and unchanged exact
financial strings/checksum. Existing profile/accepted-offer tests now assert
Detailed-only display, and the two Simple sale actual-PDF fixtures explicitly forbid
present optional rich issuer contact values. A separate quotation regression
checks both templates/all three paper sizes retain rich frozen issuer/customer
identity, offered terms, validity and reference; another regression preserves
existing Simple supplier/credit/receipt identity presentation. All are authored, not freshly run while
coordinator full checks hold the slot.

S6-owned browser companion: import the shared JSON visibility fixture and
`a4-detailed-b2b.json`, feed its canonical document through the existing test
DocumentView wrapper, render CustomerInvoice with Simple/Detailed and assert the
same visible-both/detailed-only values. Its existing frontend tests already assert
Simple legal/contact/accepted-term suppression, but the shared-fixture comparison
still needs the S6-owned addition. S5 did not edit frontend files. Direct S6
messaging was rejected because central coordination requires the parent; this
handoff is routed through the parent. Fresh combined unit/native-PDF/browser
checks and independent re-review must precede release.

## Frozen effective transaction-date display (S2 e7c2c233)

Parent pinned S2 `e7c2c233d6a9a772ca17baaea266caacefe91def` and
`documents/docs/document-transaction-date-contract.md`, consuming S4 foundation
`383aa08fc599e55076476c7e5d43d02bfca851b7`. S5 adds optional top-level
`RenderSnapshot.transaction_date: Option<String>` and
`transaction_date_source: Option<String>`, serde-defaulted and omitted when None.
They are appended after existing fields so historical serializer order/input
checksums remain unchanged. The adapter copies only S2's frozen fields; it never
reads the live Qatar fallback, current clock, security/audit time or economic
sequence/reason. Valid new pairs are strict calendar YYYY-MM-DD plus explicit or
server_today. Partial/unrecognized pairs, legacy version-zero dates and economic
dates on operational Quotation fail closed.

Both sales-receipt Simple and Detailed (A4/A5/80 mm) show Transaction date as a
calendar-only value separately from Issued / recorded at, which remains the actual
frozen issue timestamp. No midnight or staff-input claim is fabricated. Absent
financial dates explicitly say Transaction date not recorded; issue/record time
shown. Operational quotations have no economic date, no legacy financial-date
note and retain actual issue time and their existing identity/offer visibility.
New fulfillment invoices capture their own economic root date, never the quote
creation/approval date. Amounts, original AR/payment, due snapshots, buyer/contact
meaning and the reviewed sales-only visibility policy remain unchanged.

Controlled integration prerequisites: import the pinned S2 DTO and its reserved
builder migration, S4 approved writer/read sources and the S2 quote DocumentIdentity/
RenderDocument companion. S3/coordinator also applies
`delivery-transaction-date-quote.patch` (applied; retained in git history)
to its owned HTTP `RenderSnapshot` initializer, adding two None fields only.
S5 generated this reviewable companion against observed combined source and did
not apply it or edit a shared handler. The patch passes `git apply --check` on
S5's checkout. S6 can consume the exact immutable wire names above; actual issue
and live fallback dates must remain separately labelled.

Authored regressions cover June effective vs October actual issue, both templates/
all paper sizes, immutable monetary/line/terms facts, absent/null historical
serializer/input checksum stability, canonical old S2 digest, calendar/source
validation, privacy and no quote economic-date claim. Existing six canonical
PDF cases remain; four dated cases add Simple/Detailed A4, Detailed A5 server-today
and Simple 80 mm. The selected ignored native test now renders ten cases; offline
review reads all ten through the manifest. Original document fixture bodies are
unchanged; the manifest's prior B2B entry is aligned with that fixture's already
published profile digest. The stored legacy render-input reference checksum is
`b4ee9231b88fae3e4a716a49996285eb8b092b9998b1041bb773796c3d27a505`.

Evidence is source-only: `cargo fmt --all --manifest-path backend/Cargo.toml --
--check`, `git diff --check` and companion application check. Compilation, pure
regressions, normal `./scripts/verify-local.sh`, ten real PDFs/text/bounds/font/PNG
review and independent combined review are UNRUN until dependencies are mounted
and coordinator grants the slot. Existing PDF evidence is bounded to its earlier
commit and does not certify these new header/date layouts. No new dependency,
environment variable, runtime/provider action or data write is required.

## 3 October native navigation readiness

Source review after an intermittent Linux fixture failure found that
`Page.navigate` can be acknowledged while the target still has its previous blank
document. The native adapter now checks the expected document URL and complete
load state before awaiting fonts and the trusted thermal-measurement task. It
rechecks only unfinished readiness and recognized execution-context changes
within the original total deadline; malformed results, other protocol errors and
JavaScript exceptions still fail. PDF verification, sandbox flags and owned
process-group cleanup are unchanged. This uses the published
[Page navigation protocol](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-navigate).

An owned pipe fixture exercises a destroyed context, delayed readiness, fatal
protocol errors, malformed results and deadline expiry, including child cleanup.
The native ten-case PDF test now identifies each fixture and saves its synthetic
HTML before rendering; CI retains that owned evidence on failure. The dedicated
production renderer isolation assessment above remains a separate gate.

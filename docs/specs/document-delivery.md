# Document artifacts and delivery

Governs: PDF artifacts rendered from frozen snapshots, email delivery requests and their worker, payment reminders, and the renderer/worker runtime configuration.
Implemented in: `backend/src/document_delivery/`, `backend/src/http/document_delivery.rs`, `backend/src/document_runtime.rs`, `backend/src/document_dispatch_guard.rs`, `backend/src/domain/invoice_reminders.rs`, `backend/src/http/invoice_followup.rs`, migrations 0061 and 0080
Related: [documents](documents.md), [quotes](quotes.md), [API](../api.md), [development](../development.md#environment-variables), [operations](../operations.md)

## Scope

- Artifacts and deliveries never post, change stock or touch the ledger. They read the sealed `RenderDocument` ([documents](documents.md)) through `snapshot_adapter::from_render_document`, which passes recorded strings through unchanged.
- Supported ledger types: `sale`, `sale_credit_note`, `sale_return`, `supplier_purchase`, `customer_purchase`, `purchase_return`, `customer_receipt`, `customer_deposit`, `customer_deposit_refund`, `supplier_payment`, `supplier_advance`, `supplier_advance_refund`. Others return `validation_failed` ("not a commercial document").
- Quote revisions have their own artifact/delivery routes, backed by the frozen quote snapshot; see [quotes](quotes.md).
- Downloading a PDF never requires email. Email is always an explicit staff request.

## Selection and rendering

- `ArtifactSelection { template: 'simple' | 'detailed', template_version: 1 | 2, paper: 'a4' | 'a5' | 'thermal' }`. Any other `template_version` is rejected. The server replaces it with the snapshot's version before hashing, finding or storing an artifact or delivery: 2 for a snapshot with a frozen look, otherwise 1 ([title and look](documents.md#title-and-look-0136)). Version 1 output is unchanged.
- Paper: A4 210 × 297 mm (14 mm margin), A5 148 × 210 mm (10 mm margin, compact spacing), thermal 80 mm width (4 mm margin). Thermal page height is measured from content (40–2,000 mm per page) and longer output paginates.
- Field visibility follows [Simple and Detailed visibility](documents.md#simple-and-detailed-visibility). On the server, the Simple sales receipt rule applies only to documents labelled Invoice. Quotations keep their full frozen facts in both templates.
- HTML is fully escaped. Fonts (DM Sans, Montserrat, Noto Sans Arabic) are bundled as data URLs; hashes are in `document_delivery/fonts/manifest.json`. CSP: `default-src 'none'`, nonce-only script, `img-src 'none'` unless the snapshot froze a logo (`img-src data:`).
- A frozen logo is loaded by asset id and SHA-256. A missing or altered asset fails the render.
- PDF output is checked before storage: 16 bytes to 10,000,000 bytes, `%PDF-` header and `%%EOF` trailer, plus structural checks from the Chrome protocol adapter.

## Artifact identity and storage

- Storage key: `businesses/{business}/documents/{id}/snapshots/{snapshot_version}/{snapshot_sha256}/{template}-v{template_version}/{paper}/{pdf_sha256}.pdf`.
- `document_artifacts` (0061) stores the first committed PDF bytes in the business schema. Rows are immutable and protected from TRUNCATE.
- One artifact exists per business, document, snapshot version, snapshot checksum and selection. Repeat requests return the first artifact. Changed display input for the same identity is an integrity failure, never an overwrite.
- Request idempotency: per business/actor/`idempotency_key` (trimmed, 1–80 characters, no controls). Same key and hash replays; a different body returns 409 `idempotency_mismatch`.
- `expected_snapshot_version` must match the current snapshot, otherwise 409 `version_conflict`.
- Download checks byte length and SHA-256 and returns `application/pdf` as an attachment with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`. Metadata and status reads never load PDF bytes.

## Delivery requests

- Body: `{ expected_snapshot_version, selection, recipient: { email, display_name? }, idempotency_key }`.
- When email delivery is off (no renderer or no transport), delivery requests, reminders and quote send answer `503 delivery_off` before anything is queued or changed. `/api/auth/me` and the login, profile and switch answers carry `document_delivery_enabled` so screens can hide those actions.
- Recipient email: ASCII, ≤ 254 bytes, local part ≤ 64, a single `@`, dotted domain, no whitespace, controls or `<>,;"\`. `display_name` ≤ 256 bytes, no controls.
- The recipient is frozen at enqueue. Retries never pick up a renamed customer or edited email. Party contact emails never auto-select a recipient.
- `repository::enqueue` writes the delivery and a `document_delivery_events` row in the caller's transaction. Purposes: `document`, `quote_approval` (sealed approval link), `reminder`.
- History: `GET …/deliveries` returns the newest 100 for the document. Quote revisions use `list_for_snapshot`, which filters by revision and offer hash before the limit.

### States

| Status | Meaning |
| --- | --- |
| `queued` | Waiting for the worker |
| `rendering` / `ready` | Claimed; PDF being produced / PDF stored. `ready` with `local_captured_at` means local spool capture |
| `dispatching` | Durable send marker committed; transport call in progress |
| `provider_accepted` | Provider returned a message ID. Not inbox receipt |
| `delivered_confirmed` / `bounced` | Verified provider event recorded (`record_confirmation`), told by Resend at `POST /api/hooks/mail` when `KHANECT_MAIL_WEBHOOK_SECRET` is set ([integrations](integrations.md#incoming-webhooks)) |
| `retry` | Known pre-acceptance failure; waiting for backoff |
| `failed` | Terminal: rejected by provider or attempts exhausted (dead-lettered) |
| `uncertain` | Send may have happened (timeout, disconnect, ambiguous response, expired dispatch lease). Never resent automatically |
| `suppressed` | Guard refused at dispatch (code in `last_error_code`) |

- `provider_accepted`, `suppressed`, `failed` and `uncertain` purge any sealed quote notification.
- Confirmation events replay idempotently. A changed payload conflicts, and a later delivered event cannot erase a bounce.

### Attempts and retry

- `max_attempts` defaults to 8 (allowed 1–16). Claims alone do not use attempts; each render or dispatch attempt does.
- Backoff: `min(30 s × 2^attempts, 3,600 s)`, with exponent capped at 7.
- Exhausted work is archived to `document_delivery_deadletters` in the same transaction that marks it `failed`. Source rows are never deleted.
- Staff retry: `POST …/retry` with `{ expected_delivery_version, idempotency_key, reason }` (reason 1–1,000 chars). Allowed only from `retry` or `failed` with attempts remaining and no live lease. Otherwise 409 `version_conflict`. Uncertain, accepted, bounced and exhausted deliveries need a new explicit request.

## Worker and dispatch

- One worker per API process, started only when delivery is enabled (see [runtime configuration](#runtime-configuration)). Every 2 seconds it scans registered ready businesses (8 per batch), recovers expired dispatch leases to `uncertain`, then runs `service::process_one` for businesses with due work. The recovery and due checks run once per business per scan; `process_one` does not repeat them.
- `process_one` takes one process-wide dispatcher permit; a busy caller defers without claiming. Transport admission (shared quota) runs before claim and render. A deferred admission leaves the delivery untouched.
- Claim lease: 300 seconds. One renderer slot is shared by HTTP artifacts and the worker (2-second wait, then 503).
- Dispatch reserves a delivery connection and a read/lock-only guard transaction together (5 s). It commits the `dispatching` marker on the delivery connection, rechecks the guard, then calls transport (15 s). Outcome acknowledgement has 5 s. Source locks are held through the provider call, so a revocation cannot slip between check and send.
- Pool needs at least two tenant connections per dispatch.

### Dispatch guard

`CanonicalDispatchGuard` runs under fresh locks for every purpose:

- Business still registered and `ready`, schema matches. Otherwise `business_scope_mismatch` / `business_unavailable`.
- Actor active, membership and role still match, and the role still has `DeliveryRequest`. Otherwise `sender_authority_lost`.
- `document` and `reminder`: document posted, not reversed, a supported type, visible to a cashier actor, and its current display snapshot equal to the queued one. Otherwise `document_unavailable`, `document_no_longer_eligible` or `document_snapshot_changed`.
- `reminder` additionally runs `invoice_reminders::prepare_reminder_dispatch` (below).
- `quote_approval` uses `QuoteDispatchGuard` (`http/quote_approval.rs`). It rechecks the staff actor, locks the grant and revision, and requires matching revision number, offer hash and recipient. The quote must still be pending (`quotation_no_longer_pending`). It then opens the sealed notification with the outbox key and current DB clock (`quote_notification_invalid_or_expired` on failure). Without the key, quote deliveries are suppressed as `quote_delivery_not_configured`.

## Transport and provider semantics

- `LocalSpoolTransport`: writes an immutable multipart MIME file under `{KHANECT_EMAIL_SPOOL_DIR}/documents` (fsynced temp file, then atomic hard link). Same key and bytes replay; different bytes conflict. Result is `ready` + `local_captured_at`: neither provider acceptance nor delivery.
- `ResendDocumentTransport`: `POST https://api.resend.com/emails`, single send with the checksum-verified PDF as Base64 and a stable per-delivery idempotency key. Connect timeout 3 s, request timeout 10 s, response ≤ 16 KiB, no redirects or proxy. Uses the shared lifecycle quota (`reserve_quota_live`); there is no separate mail budget.
- Response classification:
  - 2xx with a non-empty ID (≤ 256 chars) → `provider_accepted`.
  - 2xx without a usable ID, 408, 409, 5xx, redirects, timeouts, truncated or oversized responses → `uncertain`.
  - 429, proven connection failure or quota refusal → `retry`.
  - 400, 401, 403, 404, 413, 422 → `failed` (`provider_rejected`).
- Disabled transport fails closed.

## Payment reminders

- Staff-initiated only. No schedule or recurrence exists. `document_delivery::reminders::ReminderEligibility` is disabled-by-default infrastructure for future automation.
- `POST /api/documents/{id}/reminders` with `{ idempotency_key, recipient_email, message? }` (unknown fields rejected; message ≤ 1,000 chars, newlines only). Requires `SalesDocumentRead` and `DeliveryRequest`.
- Eligible: posted, unreversed `sale` with a receivable entry and positive outstanding balance. Otherwise 409 `reminder_not_eligible`. One reminder per invoice and recipient per 60 minutes; otherwise 409 `reminder_too_soon`.
- The reminder enqueues a `reminder`-purpose delivery with the shop default template/paper and freezes subject, body and outstanding amount in `invoice_payment_reminders` (0080), in one transaction.
- At dispatch, after the canonical guard, the live receivable is reread. Suppression codes: `invoice_paid`, `reminder_outdated` (outstanding changed), `document_no_longer_eligible`, `reminder_unavailable`, `reminder_binding_mismatch`. Otherwise the frozen text is sent unchanged.
- `GET /api/documents/{id}/reminders` lists reminders with their current delivery status.

## Staff notifications

Settings › Communication emails for staff, separate from document delivery (no PDF, no `document_deliveries` row).

- Four switches per person in `user_notification_preferences` (0091): payment received, invoice overdue and quote accepted or declined default on; the weekly summary defaults off. A person with no saved row gets the defaults.
- A background sweep every 5 minutes reads each ready managed business. It looks back 24 hours for posted customer receipts and deposits and for quotes a customer accepted or declined through their link; invoices whose due date passed within the last 3 shop days and still have an open balance; and, on Sunday from 07:00 shop time, last week's (Sunday to Saturday, shop midnights) posted sales count, payments received and the overdue total.
- The look-back never reaches more than one hour before the API process started, and invoices already overdue before that shop day are skipped, so a first start or restart does not mail old news.
- Recipients are active members with a verified email whose role and per-person permissions give `sales_document_read`, and who left that email on. Legacy username accounts have no email and get none.
- Each email is queued in the lifecycle outbox with a stable dedupe key per business, event and person, so it is sent at most once however often the sweep runs. It uses the shared mail quota and the lifecycle transport at the lowest priority, and is skipped when mail is not configured. All shops together queue at most 40 staff emails in any 24 hours (counted from the outbox), so staff email never uses up the 100-a-day quota that sign-in, reset and invitation email needs. The sweep only reads posted records and changes nothing financial.
- Settings shows the address the emails go to, or why none will arrive (`email_available: false`).

## Routes

| Method and path | Capability | Notes |
| --- | --- | --- |
| `POST /api/documents/{id}/artifacts` | `DocumentExport` | 201 `ArtifactView`; 503 `document_delivery_unavailable` when no renderer is configured |
| `GET /api/documents/{id}/artifacts/{artifact_id}` | `DocumentExport` | Metadata only |
| `GET /api/documents/{id}/artifacts/{artifact_id}/download` | `DocumentExport` | PDF attachment |
| `GET /api/documents/{id}/deliveries` | `DeliveryRequest` | Newest 100 |
| `POST /api/documents/{id}/deliveries` | `DeliveryRequest` | 201 `DeliveryView` |
| `GET /api/documents/{id}/deliveries/{delivery_id}` | `DeliveryRequest` | |
| `POST /api/documents/{id}/deliveries/{delivery_id}/retry` | `DeliveryRequest` | See retry rules |
| `GET`, `POST /api/documents/{id}/reminders` | `SalesDocumentRead` + `DeliveryRequest` | Payment reminders |

- Cashiers may use these routes only for `sale`, `sale_return`, `customer_receipt`, `customer_deposit` and `customer_deposit_refund`. Other documents return 404.
- All responses, including errors, carry `Cache-Control: private, no-store`. Mutations go through the standard CSRF/Origin middleware.
- Error mapping: render, storage, transport and integrity failures → 503 `document_delivery_unavailable`; stale version or lease → 409 `version_conflict`.
- Quote revision routes: `POST /api/sales-work/{id}/quote-revisions/{revision}/artifacts`, `GET …/artifacts/{artifact}`, `GET …/artifacts/{artifact}/download`, `GET …/deliveries`, `GET …/deliveries/{delivery}`. The send route is in [quotes](quotes.md).
- Public invoice share links (`/api/public/businesses/{business}/invoices/{id}/pdf`) reuse the stored artifact for the shop default selection; see [API](../api.md).

## Runtime configuration

### Startup

- `main.rs` builds `DocumentRuntime::from_env` once, after `AppState`, and mounts the staff and public router through `app_with_document_runtime`. HTTP artifacts and the worker share the same renderer and transport.
- Validation happens at construction. An invalid value (bad enable flag, renderer path that is not an absolute regular non-symlink file, delivery enabled without a renderer or without sendable email) stops startup with the generic message "document runtime configuration invalid" before any background job starts.
- Construction reads configuration only. It sends nothing, provisions no sender and exposes no credential values.
- Tests that use `app()` read no ambient renderer settings and start no worker.

| Variable | Effect |
| --- | --- |
| `KHANECT_DOCUMENT_RENDERER_EXECUTABLE` | Optional. Absolute, non-symlink path to a Chrome/Chromium file. Enables HTTP PDF artifacts even when email is not configured. Render timeout is 20 s. |
| `KHANECT_DOCUMENT_DELIVERY_ENABLED` | Absent, `false` or `0`: worker off. `true` or `1`: requires the renderer and a valid, sendable lifecycle email configuration with `KHANECT_EMAIL_OUTBOX_KEY`. Any other value fails startup. |
| `KHANECT_EMAIL_MODE` and related email settings | `resend`: Resend transport with shared quota. `local`: local spool, which also requires a loopback `KHANECT_PUBLIC_APP_URL` and `COOKIE_SECURE` off. `disabled` with delivery enabled fails startup. |
| `KHANECT_DOCUMENT_PDF_EVIDENCE_DIR` | Test-only: where the ignored native PDF test writes evidence. |

### Worker lifecycle and shutdown

- The worker runs only when both a renderer and a transport exist, which requires `KHANECT_DOCUMENT_DELIVERY_ENABLED` set to `true` or `1`. Delivery activation in production remains gated; see [status](../status.md). It starts after the API listener binds.
- Ctrl+C, or the HTTP server stopping for any reason, signals the worker. It wakes immediately, starts no new unit, and lets an active bounded dispatch persist its outcome.
- After HTTP shutdown the API waits up to 90 seconds for the worker, then aborts it. A committed dispatch marker later recovers as `uncertain` and never authorizes an automatic resend.

### Renderer process

- Chrome runs headless through the DevTools pipe (no listening port) with a cleared environment (no database, provider or outbox secrets), a private 0700 temp profile, network blocked by host-resolver rules, one renderer process and the sandbox kept on. The owned process group is killed and reaped on timeout or error.
- The renderer activates only its newly created private print target (`Page.bringToFront`) before navigation and font readiness, because background `document.fonts.ready` may wait for activation. One deadline (20 seconds in production, at most 30) covers the whole render; shutdown acknowledgement is still required.
- Failure events record fixed stage/cause names, elapsed and remaining milliseconds, post-cleanup child status and cleanup outcome. Debug stage events carry only an allowlisted protocol name and timing. Document content, private URLs, protocol parameters, session IDs and raw Chrome stderr never enter them. Exit status is read only after the owned group is signalled and the child is reaped.
- `container_renderer::ContainerRenderer` (digest-pinned image, `--network=none`, read-only root, non-root, memory/CPU/PID limits) and `document_delivery/runtime/Dockerfile` exist for a Linux production boundary. They are not wired into `DocumentRuntime`. Production renderer isolation, measured capacity and real mailbox receipt are open gates in [status](../status.md).

## Tests

- Unit: `cargo test --lib document_delivery` (from `backend/`).
- Database and loopback provider tests: `document_delivery::live_tests` and `provider_transport::live_tests`, run with `-- --ignored --test-threads=1` against a disposable database.
- Native PDF cases: `chrome_renders_real_pdf -- --ignored` with `KHANECT_DOCUMENT_RENDERER_EXECUTABLE` set. Fixtures and manifest live in `backend/src/document_delivery/fixtures/`; `runtime/review_pdf_cases.py` reviews output offline.

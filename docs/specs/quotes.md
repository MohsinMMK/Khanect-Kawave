# Quotes

Governs: frozen quote revisions, customer approval links (grants), approve/decline, staff acceptance, quote artifacts and delivery.
Implemented in: `backend/src/domain/quote_approval.rs` (exported as `domain::sales_work::quote_approval`), `backend/src/domain/sales_work.rs`, `backend/src/http/quote_approval.rs`, `backend/src/email/quote_notification.rs`, `backend/migrations/0053_quote_approval.sql`, `backend/migrations/0076_quote_decline.sql`, `backend/migrations/0090_quote_draft_offer.sql`, `frontend/src/lib/quote-approval.ts`
Related: [documents](documents.md), [document delivery](document-delivery.md), [payments and credits](payments-credits.md), [platform](platform.md), [api](../api.md)

## Rules

- Issuing freezes one immutable commercial revision. Approval records agreement with exactly that revision.
- Approval or decline never posts stock, revenue or receivables and never reserves stock. The existing accepted-order fulfillment is the only path that posts the sale.
- Customer approval is operational agreement evidence, not a legal e-signature claim.
- A decline reason is never shown on public routes.

## Revision model

`quote_revisions` rows are numbered per work item and bound to business + work ID + revision ID. Each holds a typed public snapshot, SHA-256 `snapshot_hash`, issuer, issue time and expiry. The work row's `quote_revision_id` points at the current revision; legacy quotations have none.

```text
pending --approve (customer or staff)--> accepted
pending --customer decline-----------> declined    (work stays issued)
pending --staff revise---------------> superseded  (work -> draft)
pending --staff cancel---------------> cancelled   (work -> cancelled)
declined --staff revise--------------> declined    (kept; grants revoked; work -> draft)
```

- Expiry (0136): a pending revision is expired once its `expires_at` has passed or staff marked it expired (`quote_revision_expiries`, one insert-only row per revision; `expires_at` itself never changes). Marking is only for an issued quotation whose current revision is pending; it revokes every grant of the quote (reason `quotation expired`), adds `quote.expire` to the history, bumps the work version once and is a no-op when repeated. An expired revision refuses customer view, approve and decline, staff approval, share links and sends; staff may still revise it, and the new revision is not expired. Lists and the Expired stage use the same rule: the earlier of `expires_at` and the marked time.
- Title and look (0136): a revision freezes the draft's `title` and `appearance` (else the shop default) into its public snapshot; with a look it also freezes `prepared_by`, `issued_on` and `valid_until` and renders with template version 2. These members are omitted when absent, so earlier snapshot hashes are unchanged ([documents](documents.md#title-and-look-0136)).
- No state returns to `pending`; all other states are terminal. Accepted revisions cannot be revised.
- Declined revisions refuse approval, are no longer delivery-eligible and cannot be declined again.
- Cancelling the work revokes all grants and cancels only a pending revision; accepted and declined evidence is kept.
- SQL triggers reject update/delete/truncate of revision content, approval receipts, decline receipts and mutation results. Grant identity and expiry are immutable; revocation is permanent. These guard against application bugs, not a privileged DB administrator.

## Issue

`QuoteIssueRequest` (unknown fields denied): `idempotency_key`, `expected_version`, `revalidation_token`, `price_action` (`keep` | `refresh`), optional `expires_at` (future), `terms`, `customer_reference`.

- A draft quote keeps its offer (0090): `valid_until` (last shop day), `terms` and `customer_reference`, saved with the draft through `POST`/`PUT /api/sales-work`, so it survives another tab or browser. An issue field the request leaves out comes from the draft; a draft `valid_until` becomes 23:59 shop time on that day. With no expiry from either, issue is `400 validation_failed`. The draft offer never changes an issued revision. The draft's warranty terms apply to device lines only: they are carried into the invoice made from the quote (printed there per device line), are not printed on the quote, and the editor clears them when no device line remains.
- A quote line follows the sale rule: an accessory must be active and counted by quantity; a unit is optional.
- Under the work lock, reuses the existing commercial review token and promotion computation, then freezes line identities and exact gross/discount/net amounts, effective payment terms, issuer and customer identity (including saved address/phone/email, legal and contact names, and logo), and pack presentation (recorded quantity, symbol, price).
- `QuotePublicSnapshot` is a whitelist: issuer/customer identity, quote number, terms, payment-term days, customer reference, lines (description, SKU, quantity, unit, price, amounts). It excludes costs, staff memo, pricing reasons and balances.
- Each revision also returns the shared `RenderDocument` and `render_document_sha256` (see [documents](documents.md)). `snapshot_hash` additionally binds business, work, revision, offered terms and customer reference, so changing offered text requires a new revision.
- Later shop-settings or party-profile edits never change an issued revision.

## Grants and tokens

- Grant secret: 32 random OS bytes, base64url without padding (43 chars). Only `SHA-256(token)` is stored. The raw token is never in Debug, Serialize, request hashes, audit or logs.
- Each grant binds business, quote, revision, snapshot hash, normalized recipient email, scope (`view` | `approve`), channel (`email` | `whatsapp` | `link`, migration 0113), expiry and revocation. Link expiry must be in the future and not after the quote expiry. The database holds the binding: an `email` grant has a recipient; a `whatsapp` or `link` grant has `view` scope and no recipient.
- Share creates a `view`-scope grant for WhatsApp or a copied link: the customer reads the quote and contacts the shop; approve and decline need an emailed `approve` grant and return `quote_link_unavailable` otherwise. The share and its channel go into the quote history as `link_shared`; emailed grants show through their delivery.
- Send creates an `approve`-scope grant. The link is `{KHANECT_PUBLIC_APP_URL}/quotes/{business_id}/{quote_id}#token={secret}`.
- The browser reads the fragment, removes it from history immediately and keeps it only in memory. Public requests send `Authorization: Bearer <token>` with `credentials: "omit"` and no CSRF.
- Exactly one `Authorization` header; malformed, duplicate, unknown, revoked, expired or wrong-scope tokens, unknown businesses, expired quotations and cancelled work all return uniform 404 `quote_link_unavailable`. Business-resolution 503 passes through.

## Public routes

Merged outside the staff Origin/CSRF layer; body limit 16 KiB; every response (including errors) gets `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`. The business is resolved with `resolve_registered_business` (registered ready business or `legacy-public`); the path never names a schema.

| Method | Route | Body -> result |
| --- | --- | --- |
| GET | `/api/public/businesses/{business}/quotes/{id}` | -> `CustomerQuoteView` |
| POST | `/api/public/businesses/{business}/quotes/{id}/approve` | `CustomerQuoteApprove` -> `QuoteApprovalReceipt` |
| POST | `/api/public/businesses/{business}/quotes/{id}/decline` | `CustomerQuoteDecline` -> `QuoteDeclineReceipt` |
| GET | `/api/public/businesses/{business}/quotes/{id}/logo` | -> issuer logo frozen in the revision |

- `CustomerQuoteView`: `render_document`, `render_document_sha256`, `quote_id`, `revision_id`, `revision_number`, `version`, `snapshot_hash`, `state`, `expires_at`, `recipient_email` (null for a shared view link), `can_respond` (true only for an `approve` grant; the page shows "View only" otherwise), `snapshot`, `consent_version`, `consent_text`, `non_reserving`, `location` (the shop's country, time zone, currency and minor units, so the page shows amounts and dates as the shop does), and `declined_at` only when declined.
- `CustomerQuoteApprove`: `idempotency_key`, `expected_version`, `revision_id`, `snapshot_hash`, `recipient_email`, `signer_name` (1-200 characters, no control chars), `consent: true`, `consent_version: "quote-approval-v1"`.
- `CustomerQuoteDecline`: `idempotency_key`, `expected_version`, `revision_id`, `snapshot_hash`, `recipient_email`, optional `reason` (trimmed, blank = none, at most 1000 chars, newlines allowed, other control chars rejected).
- Every free-text limit in this spec (signer name, reasons, terms, customer reference) counts Unicode characters, never bytes, so Arabic text gets the same room as English. The user-agent limit (500) is the only byte count.

### Approve and decline sequence

1. Validate bearer proof and grant scope (`approve` required) before idempotent replay.
2. Work lock, then grant and revision locks; read `clock_timestamp()` after waiting.
3. CAS on expected work version, current revision, `issued` work status and `pending` state; otherwise 409 `quote_revision_conflict`.
4. Same key with a changed payload -> 409 `idempotency_mismatch`. An exact retry returns the same immutable receipt, even after fulfillment, but only while the grant is still valid.

- Approval evidence: `external_recipient` actor kind, grant ID, bound email, signer name, consent version and text, user agent (at most 500 bytes) and server time. `accepted_by_user_id` and the audit staff actor are null; the issuer is never substituted.
- Decline inserts one `quote_decline_receipts` row, sets the revision `declined`, increments the work version (status stays `issued`) and audits `quote.decline` with a null staff actor.

## Staff routes

Staff session, Origin and CSRF; responses carry the same private headers.

| Method | Route | Capability |
| --- | --- | --- |
| GET | `/api/sales-work/{id}/quote-revision` | `sales_document_read` |
| POST | `/api/sales-work/{id}/quote-revisions` | `sales_document_issue` |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/send` | `sales_document_issue` + `delivery_request` |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/accept` | `sales_document_issue` |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/revise` | `sales_document_issue` |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/share-links` | `sales_document_issue` + `delivery_request` |
| GET | `/api/sales-work/{id}/quote-links` | `sales_document_read` + `delivery_request` |
| POST | `/api/sales-work/{id}/quote-grants/{grant}/revoke` | `sales_document_issue` |
| GET | `/api/sales-work/{id}/quote-revisions` | `sales_document_read` |
| POST | `/api/sales-work/{id}/mark-expired` | `sales_document_issue` |
| GET | `/api/sales-work/{id}/quote-revisions/{revision}/deliveries` | `sales_document_read` + `delivery_request` |
| GET | `/api/sales-work/{id}/quote-revisions/{revision}/deliveries/{delivery}` | `sales_document_read` + `delivery_request` |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/artifacts` | `sales_document_read` + `document_export` |
| GET | `/api/sales-work/{id}/quote-revisions/{revision}/artifacts/{artifact}` | `sales_document_read` + `document_export` |
| GET | `/api/sales-work/{id}/quote-revisions/{revision}/artifacts/{artifact}/download` | `sales_document_read` + `document_export` |

- Versions list (`GET …/quote-revisions`): every sent revision newest first, `[{revision_number, total, issued_at, line_count, line_summary, state, view_count}]`, read from the frozen snapshots; `total` is the frozen net, `line_summary` the first line's description with "and N more", `state` the revision state or `expired` for a pending revision past its expiry, `view_count` the customer openings of that revision's links.
- Views (0136): each successful customer quote page load (`GET /api/public/…/quotes/{id}`) adds one to `quote_grant_views` for that link, after the whole link check passes; the logo, PDF, approve and decline requests never count. Counters only advance. The quote history shows one `quote_viewed` event per link at its first opening, with the revision and, after more than one opening, how often and when last.
- `QuoteRevisionView` = revision fields plus `decline: {declined_at, reason, recipient_email}` when declined. Sales-work summaries expose `quote_state`.
- `StaffQuoteApprove` and `QuoteRevisionMutation` (revise, revoke): `idempotency_key`, `expected_version`, `revision_id`, `snapshot_hash`, `reason` (trimmed, 1-1000 characters, no control chars). Staff evidence uses consent version `staff-frozen-quote-approval-v1`.
- A sent quote cannot use legacy keep/refresh acceptance; staff accept the frozen revision or revise and reissue.
- Revise accepts a pending or declined current revision: revokes its grants, supersedes a pending revision, returns the work to draft with a new version. A draft `valid_until` whose day has already ended (23:59 shop time) is cleared, so the reopened draft follows the default validity; the editor also treats a past day as not set.
- Staff mutations recheck active staff authority under the work lock before replay.
- Idempotency keys are trimmed 1-80 chars; numeric `revision_number` and mutable work `version` are separate identities.

## Send and delivery

`QuoteSendRequest`: `idempotency_key`, `expected_version`, `snapshot_hash`, `recipient_email`, optional `recipient_name`, `expires_at` (link deadline), `selection` (artifact template/paper).

- Current staff authority gates replay before mail configuration is checked. A committed queued receipt stays valid if mail is disabled later.
- With document delivery off, sending answers `503 delivery_off`. Mail must also be configured (`can_send`), otherwise 503 `database_unavailable` (the generic unavailable code).
- One transaction: create grant, seal subject/text containing the link with `seal_quote_notification` (AES-256-GCM, see [platform](platform.md#encrypted-quote-notification)), create the required-artifact intent and queued delivery, record the staff request. Rollback leaves no usable grant or partial delivery.
- Success means queued only, not provider acceptance or receipt.
- `QuoteDispatchGuard` rechecks staff authority, current pending revision, exact grant/recipient/hash, revocation and live expiry under the work lock before opening the envelope. Obsolete, revoked or expired work is suppressed. Transport, PDF gate, retries and ciphertext purge follow [document delivery](document-delivery.md).
- Artifacts and delivery history bind the frozen numeric revision and the complete `snapshot_hash` (not the `RenderDocument` digest). History uses `list_for_snapshot`, which filters by revision and hash before the 100-row limit. Mismatched revisions, hashes, foreign IDs and unknown IDs are refused. Public grants never authorize staff routes. There is no quote retry endpoint.

## Accepted quote to invoice

- `load_accepted_quote_commercial_facts_tx(tx, work_id)` locks and validates the work, accepted revision and receipt, verifies the offer hash, and returns business/work/revision/hash, the frozen `RenderDocument`, offered terms and customer reference. Direct and legacy orders return `None`.
- Fulfillment (`reservation_owner = Some(work_id)`) uses it to freeze issuer/customer identity and `RenderDocument.accepted_offer` (business/work/revision/hash, offered terms, customer reference, day count) on the issued invoice, and to insert AR with source `accepted_quote_revision` (see [payments and credits](payments-credits.md#receivable-payment-terms)).
- Acceptance uses frozen lines; fulfillment rechecks active party, catalog, availability and current credit limits, and never replaces accepted prices with current prices or promotions.

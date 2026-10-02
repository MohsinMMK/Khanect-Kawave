# Quote revision and approval upgrade (S3)

The quote extension freezes a reviewed commercial revision and records staff or scoped customer approval of exactly that revision. Approval leaves stock, revenue, receivables and reservations untouched; the existing accepted-order fulfillment remains the only sale-posting path.

## Source and ownership

Assigned branch: `codex/kawave-upgrade/quotes`, worktree `/Users/mohsinkhan/Documents/Codex/kawave-upgrade-worktrees/quotes`, approved initial base `20d1fe1c284214a435875c5f7eeef5293a59d8d5`. Owned files are `domain/sales_work.rs`, new `domain/quote_approval.rs`, new `http/quote_approval.rs`, new `live_tests_quote_approval.rs`, this document and reserved migration `0053_quote_approval.sql`. Reserved 0054–0056 are unused. Main, account snapshots, shared route/module/dependency files, frontend, invoice ledger and other lanes are untouched.

The coordinator subsequently propagated accepted S1 foundation `400c0083390615c84bb9d6fb4ae7d57848f31e0e` without changing the S3 owned diff. Fresh checks on that dependency head have not run; S1 feature `fb556a8643c11382beade05ed91bc2a324728aab`, S2 document and S5 delivery propagation/mounting are still pending.

The domain extension is temporarily exported through `domain::sales_work::quote_approval` using an owned path module. S1 owns final route mounting and can retain this export or centrally promote it. The new HTTP file is not mounted on the initial baseline and therefore has not been compiled there. Its dependency references follow the published S1 resolver/capability/encrypted-mail and S5 transaction/dispatch interfaces; coordinator propagation and combined type checking remain required.

## Stored revision and live envelopes

`quote_revisions` contains a monotonically numbered, immutable typed public snapshot, SHA-256, issuer, timestamp and expiry, bound to business + saved-work ID + revision ID. A current pointer on the existing work row distinguishes an issued frozen quote from legacy quotations. Pending revisions can become accepted, superseded or cancelled, but cannot return to pending. Revision content, approval receipts and mutation results reject update/delete and statement-level truncate. Grant identity and expiry cannot change; revocation cannot be undone. These are ordinary SQL guards, not protection from a privileged database administrator.

Issuing reuses the existing keep/refresh commercial review token and promotion computation. Under the work lock, it freezes exact existing gross/discount/net entitlements and line identities, captures available issuer/customer fields and effective payment terms, then commits the revision, audit and idempotency result together. There is no pricing calculation in the public projection or renderer. Pack presentation uses recorded transaction quantity, symbol and price. Missing legal name, address or shop contact fields remain null; no jurisdiction or tax fields are invented. QAR and the explicit non-tax-invoice label remain required.

`QuotePublicSnapshot` is a typed whitelist: issuer/customer identity, quotation number, terms, payment-term days, customer reference, line descriptions/SKU/quantity/unit/price and exact amounts. It rejects unknown fields and excludes costs, staff memo, pricing reasons, account balances and other recipients. The frozen quote hash binds this projection plus authorized business, work and revision IDs. Work version, approval state, expiry and consent text/version belong in the live envelope. Acceptance uses the frozen lines, rechecks active party/catalog and availability, and never stores current prices or promotions over the accepted commercial values.

S2's frozen `RenderDocument` remains the shared financial-document contract. The current S3 send adapter maps only frozen quote public facts into S5's `RenderSnapshot`; integration with the authoritative S2 type/digest and agreed terms at fulfillment is an outstanding boundary, not claimed complete compatibility. In particular, existing invoice posting presently uses current party payment terms. S2 must provide an approved existing-posting-path override so an invoice generated from an accepted quote honors its captured `payment_terms_days`; S3 must then pass the accepted revision facts from its owned fulfillment code. No parallel ledger is introduced.

## Tokens, approval and replay

Resource grants use independent OS-random 256-bit secrets in canonical base64url form. Only SHA-256 is persisted in quote tables. Raw tokens are excluded from Debug/Serialize, request hashes and audit payloads; the sole delivery handoff is the S1 authenticated encrypted envelope. Every grant binds business, quote, revision, snapshot hash, normalized recipient, view/approve scope, expiry and revocation. Customer requests present the secret as `Authorization: Bearer …`; generated browser links place it in the fragment. S6 must remove the fragment and retain it without staff cookies or broad persistent storage. Public route responses, including errors, receive private/no-store, no-referrer and nosniff headers.

Public business resolution uses S1's registered ready-business resolver and retains its pinned lease. It never constructs a schema from a caller string. Unavailable resources, malformed secrets, revoked or expired grants use uniform 404 `quote_link_unavailable`; known current-revision conflicts use 409 `quote_revision_conflict`. Existing error envelopes remain `{error:{code,message}}`. Customer receipt replay still requires current resource authority: expired, revoked or wrong-scope tokens cannot retrieve a receipt. A valid exact retry returns the same immutable receipt, including after fulfillment; changing signer/consent/revision payload under the same normalized key returns `idempotency_mismatch`.

Approval takes the work lock before revision/grant and eligibility locks, checks live `clock_timestamp()` after waiting, and uses an expected-version/current-pending-revision CAS. Customer evidence records `external_recipient`, grant ID, bound email, supplied signer name, explicit consent version/text, bounded optional user agent and server acceptance time. `accepted_by_user_id` and audit staff actor are null for customer acceptance; the issuer is never substituted for the customer. This records operational agreement evidence and makes no legal signature-equivalence claim.

Staff mutations recheck active projected staff authority under lock before replay; S1 managed membership/readiness and capability checks remain required at the entry boundary. A sent quote cannot use legacy keep/refresh acceptance: staff must accept the displayed frozen revision or revise and reissue it. Revision revokes previous grants, supersedes the prior pending revision and returns the existing work to draft with a new version. Existing cancellation atomically revokes all quote grants and cancels only pending revisions, retaining accepted agreement evidence. Accepted revisions cannot be revised. Existing fulfillment idempotency, cents allocation, reservation consumption and invoice/work links are preserved.

## Proposed HTTP surface for S1/S6 integration

All staff routes require S1's trusted staff tenant context. `SalesDocumentRead` authorizes the current revision; `SalesDocumentIssue` authorizes issue/approve/revise/revoke; send also requires `DeliveryRequest`.

| Method | Route | Command/result |
| --- | --- | --- |
| GET | `/api/sales-work/{id}/quote-revision` | `QuoteRevisionView` |
| POST | `/api/sales-work/{id}/quote-revisions` | `QuoteIssueRequest` → frozen revision |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/send` | `QuoteSendRequest` → queued IDs/status |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/accept` | `StaffQuoteApprove` → receipt |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/revise` | `QuoteRevisionMutation` → new work version |
| POST | `/api/sales-work/{id}/quote-grants/{grant}/revoke` | `QuoteRevisionMutation` → new work version |
| GET | `/api/public/businesses/{business}/quotes/{id}` | scoped bearer → `CustomerQuoteView` |
| POST | `/api/public/businesses/{business}/quotes/{id}/approve` | scoped bearer + `CustomerQuoteApprove` → receipt |

Commands deny unknown fields. Mutations carry trimmed 1–80 character idempotency keys and expected work version; revision actions additionally bind revision ID and snapshot hash. Issue includes reviewed `price_action`/`revalidation_token`, future expiry and optional terms/customer reference. Customer approval includes recipient email, signer name, `consent:true` and current consent version. Staff acceptance and revision/revocation require a bounded reason. Send includes normalized recipient, optional recipient display name, link deadline within quote expiry and S5 artifact selection. Numeric immutable revision and mutable work version are separate identities.

Send creates a grant, seals subject/text with the raw approval URL, creates S5 required-artifact intent and queued delivery, and records the staff request in one transaction. The binding authenticates business, document, numeric revision, hash, grant, delivery, recipient and expiry. A rollback leaves neither usable grant nor partial delivery. A successful response means queued only. It does not claim provider acceptance or receipt.

`QuoteDispatchGuard` is the S5 quote-purpose adapter. It rechecks staff authority, current pending revision, exact grant/recipient/hash, revocation and live expiry under the work lock before opening the S1 envelope. Obsolete/revoked/expired work is suppressed. S5 owns the required PDF gate, attachment transport, provider attempt marker, retry/uncertainty state and ciphertext purge. The coordinator must connect this guard to the registered pinned business lease; no network/provider experiment occurred in S3.

## Evidence and remaining gates

Observed on the initial baseline plus S3 source: `CARGO_TARGET_DIR=/tmp/kawave-s3-target CARGO_BUILD_JOBS=1 cargo test --offline --manifest-path backend/Cargo.toml quote_` passed nine unit tests; three ignored database tests compiled. Unit tests exercise canonical secrets, resource/scope/expiry/revocation checks, recipient and consent validation, changed-payload hashing, truthful external evidence, public-field exclusion and exact-cent/QAR/non-tax snapshot validation. Later pack-price/SQL truncate/revoked-pointer fixes are formatted but have not completed a fresh test run. The ungranted rerun was stopped at the coordinator’s request: Cargo PID 74363 and its rustc child 74487 received SIGTERM, session exited 143, and their exit was confirmed. Named earlier PID 73832 had already exited. No further compile or DB run is permitted without an explicit shared-slot grant.

The three authored real-DB tests cover frozen promotions/profile changes, nullable customer attribution, no posting/reservation on acceptance, immutable SQL facts, exact receipt and fulfillment retry, linked on-account invoice; revision/cancellation/obsolete-send and customer-vs-staff/revision/cancellation races; and expiry while waiting for the work lock. They have **not run**: they require a coordinator-scheduled isolated `OwnedTestPostgres` slot. No protected port/database/environment is used.

`cargo fmt --all -- --check` passed in the attempted required normal verification. `CARGO_TARGET_DIR=/tmp/kawave-s3-target CARGO_BUILD_JOBS=1 CARGO_NET_OFFLINE=true ./scripts/verify-local.sh` then stopped with exit 101 at Clippy: 57 dead-code errors from unmounted quote entry points. No blanket lint exemption was added. Backend unit execution and frontend format/lint/type/test/build stages in that script were not reached. Detailed local logs are `/tmp/kawave-s3-unit.log` and `/tmp/kawave-s3-verify-local.log`; the final unit log contains the subsequently terminated rerun, while the earlier successful unit result is recorded here.

Required validation after accepted dependencies are propagated and routes mounted, **using the coordinator’s `heavy_slot.py` grant wrapper**:

```sh
CARGO_TARGET_DIR=/tmp/kawave-s3-target CARGO_BUILD_JOBS=1 ./scripts/verify-local.sh
CARGO_TARGET_DIR=/tmp/kawave-s3-target CARGO_BUILD_JOBS=1 cargo test --locked --manifest-path backend/Cargo.toml live_tests_quote_approval -- --ignored --test-threads=1
```

Coordinator owns scheduling heavy work and `./scripts/verify-local.sh full` on the exact combined HEAD. Add two-real-schema/public HTTP/capability/privacy-header tests, send rollback/envelope/AAD/obsolete queue tests, packed/device and partial fulfillment with snapshot cents, accepted payment terms, historical compatibility and independent review before acceptance. S6 owns staff/customer UI and desktop/phone/browser/cache tests. Production load/recovery, restore, real-delivery and publication gates remain coordinator-owned. No new S3 environment variable is added; the send adapter consumes existing S1 email mode, trusted public URL and outbox key configuration without exposing values.

## Pinned reference and license boundary

Independent behavior design considered Meteroid commit `c72f3f05715a122c70e14b51e42fecd111b57e87`, [portal quote signing](https://github.com/meteroid-oss/meteroid/blob/c72f3f05715a122c70e14b51e42fecd111b57e87/modules/meteroid/src/api/portal/quotes/service.rs) and [repository quote sending](https://github.com/meteroid-oss/meteroid/blob/c72f3f05715a122c70e14b51e42fecd111b57e87/modules/meteroid/crates/meteroid-store/src/repositories/quotes.rs). The adapted requirements are recipient/resource/revision/state/expiry checks and queued delivery. No licensed source is copied, no quote-to-subscription conversion is imported, and no feature parity is claimed. Its [AGPL license](https://github.com/meteroid-oss/meteroid/blob/c72f3f05715a122c70e14b51e42fecd111b57e87/LICENSE) requires a reviewed licensing route before source reuse; AGPL does not inherently prohibit commercial use.

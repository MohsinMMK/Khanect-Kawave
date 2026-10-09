# Frontend upgrade implementation and evidence

Lane S6 owns frontend source. Base: `20d1fe1c284214a435875c5f7eeef5293a59d8d5`; worktree `codex/kawave-upgrade/frontend`. Existing Base UI/Luma preset, Hugeicons, typography and semantic blue remain intact. Main, existing account snapshots and protected services/databases are untouched. Changes to DESIGN.md are proposed separately in `/tmp/kawave-s6-design.patch` for the coordinator; that shared file was not edited.

## Implemented foundations

- HTTP supports explicit cancellation, captured-workspace generation validation before/after response consumption, and optional safe field/conflict metadata. Existing error envelopes remain compatible; S1's nested `details.current_version` is understood.
- `BusinessScopeController` generates business/member query identity and rejects responses after switching, logout or reauthentication. The initial helper remains tested infrastructure; the current app integration uses `SessionRuntime` and workspace generations described below. Its tests alone do not certify tenant isolation.
- `DraftSaveCoordinator` snapshots edits immediately, serializes writes using returned revisions, flushes the last debounce edit before issue, and retries an ambiguous failure using the exact original key/payload before later edits. A definite non-conflict rejection (validation, permission) of an attempt that was never ambiguous is released so corrected edits save under a new key. Conflict retains edits and requires explicit review/rebase. This is independent infrastructure; workflow integration follows S3's revision API.
- S2 `RenderDocument` v1 is represented explicitly. Invoice totals, print item amounts and issuer/customer identity prefer the sealed server snapshot; no amount recalculation is used for v1. Detailed output includes recorded contacts and due terms. Simple receipt omits optional rich blocks and never requires customer email. Legacy snapshots state unavailable historical identity and never substitute today's profiles as original.
- Print preview supports selectable simple receipt/detailed invoice with existing A4/A5/80 mm layout and native selectable text. Preview and offscreen print root use the same template. Internal journal/cost/notes remain excluded. Explicit device-local defaults are scoped to business/staff and storage failure stays visible without losing current choices. The existing A5 variant has compact whitespace for rich snapshot details without reducing text size.

## Managed team checkpoint

Coordinator merge `66ef70198c26c6bdcad8c2c5e34043bb454562f7` added accepted S1 foundation `400c008` after the first frontend checkpoint `460175586a943ae6b2a6c5d6847d50a2dc2be769`. The managed Team section consumes S1's published member/invitation APIs: canonical admin/accountant/cashier, explicit role/access consequences, password step-up, expected versions, resend/revoke/leave, and immutable normalized commands for ambiguous retries. Passwords are cleared after attempts and never stored. Conflicts retain proposed fields and require reloading/review; client buttons and locks complement server idempotency rather than replacing it.

Managed Team uses a business/staff query key, an expected-business hint and mounted-workspace response guard. It never invokes legacy `/api/users`; legacy staff UI remains intact. Capability presentation controls visibility, while backend authorization remains authoritative. This historical checkpoint preceded the application-wide session integration described below; its evidence is bounded to that earlier source.

Targeted command passed 25 tests across 3 files, including Strict Mode, permission denial/no query, managed-vs-legacy API boundary, membership conflict, password clearing, repeated clicks, and unchanged ambiguous invitation replay:

```sh
pnpm exec vp test --run src/features/settings/settings-business-team.test.tsx src/features/settings/settings-workspace.test.tsx src/lib/business-scope.test.ts --maxWorkers=1 --no-file-parallelism
```

`qa/business-team-preview.html` is an explicitly synthetic fixture whose fetch handler never reaches the API proxy. Desktop/390 px screenshots `team-desktop.png`, `team-phone.png`, `team-phone-conflict.png` are in ignored `frontend/output/playwright/`. Browser assertions confirmed scroll width 390 px at a 390 px viewport, retained proposed email, cleared password and disabled Review required after the synthetic 409. No account mutation or email was performed. Final normal verification for this checkpoint passed: 195 Rust tests with 191 DB tests ignored, 75 frontend files / 463 tests, 12 Python tests, backend format/Clippy, frontend type/zero-warning lint/design/format and production build. Log: `/tmp/kawave-s6-team-verify-local.log`. The last run includes restored focus after closing review; that control also passed an actual 390 px browser check.

## Essential frontend checkpoint, 2026-10-02

The app now uses a server-observed session generation throughout authenticated queries and mutations. Business/user/epoch query keys and a separate QueryClient per workspace generation isolate caches; switching, sign-out and reauthentication unmount editors, cancel reads and clear retired caches. HTTP JSON/CSV/PDF requests send the server context assertion when present, reject conflicting editor hints and discard late responses. Auth bootstrap is separate from the business client; focus, reconnect, cross-tab notifications and a visible-tab session refresh recheck current authority. Membership switching uses S1's authorized business list and returned session context. The server comparator remains the final write guard. Legacy fixture users without the additive context stay compatible; actual combined S1 returns the context for both managed and legacy sessions. Acceptance must verify every authenticated business request carries that context.

Managed account entry now consumes S1 lifecycle readiness, signup/resend, setup/reset and invitation inspect/redeem APIs. No account is claimed created by a generic signup acceptance; email delivery remains conditional on configured transport. Invitation membership determines the role. Purpose-specific fragment tokens are removed from browser history immediately and retained only in memory, including StrictMode in-flight inspection deduplication; no passwords/tokens are persisted. Existing invitees use current-password step-up; new invitees establish a password. Managed owners with incomplete server onboarding enter saved business configuration; legacy and completed accounts enter Home.

Business configuration saves real name, optional address/phone/email, simple/detailed default and A4/A5/80 mm paper through the finalized S1 versioned command. Ambiguous failures retain the exact key/body, conflicts preserve proposed fields and require a successful fresh review. Completion records a setup marker, not stock/accounting readiness or regulatory certification. Saved defaults affect future output selection; immutable historical identity and accepted offer facts remain unchanged.

S3 frozen quotations now support detailed issue, terms/customer PO reference, staff acceptance with reason, revise/reopen and queued approval-link email. The public `/quotes/$businessId/$quoteId#token=…` route makes grant-bound anonymous requests with staff cookies/CSRF omitted, renders frozen facts, requires named consent and validates the exact returned revision/hash before claiming acceptance. Expired/superseded/forbidden/uncertain states remain explicit. Existing fulfillment posts the actual sale and accepted terms/reference print from S2's immutable `accepted_offer`. The current editor uses explicit save, then issue from the saved work item; `DraftSaveCoordinator` remains tested infrastructure rather than an enabled autosave feature. No debounce write is launched by these forms.

S4 current document balances show original, allocated and remaining server amounts separately, expose role-limited allocation visibility and route customer payments separately from supplier payments. Retained-item allowances support draft creation, reviewed issue and cancellation with current version/idempotency. The UI explains that allowances create no stock/cost event or cash refund and issued allowances cannot be edited/cancelled. Linked returns remain the returned-stock workflow. Credit-list conflicts require a successful refresh; proposed allowance amounts remain visible.

S5 commercial document artifact commands bind the immutable snapshot and selected template/paper. Private PDF download uses the same session fence, checks PDF MIME/size and recorded length/SHA256 before exposing bytes, and validates artifact document/snapshot/selection identity. Explicit recipient review queues email without requiring walk-in email. Delivery states distinguish queued, rendering, ready, locally captured/not sent, dispatching, provider accepted/receipt unconfirmed, confirmed, bounced, retry, failed, uncertain/reconciliation and suppressed. Retry is restricted to bounded failed/retry records without provider/local acceptance evidence; ambiguous commands preserve exact original payloads. No provider success is inferred from a queue response.

## Exact remaining interfaces and acceptance gates

- S2 finalized rich customer profile persistence in `cfabde390746c2ff5b7ce68d1986b8fd892ae15f`. The narrow S6 follow-up consumes that contract in optional directory add/edit fields and frozen document output. S3 quote profile capture/shared identity literals and S5 recorded identity rendering remain their owners’ combined follow-ups; runtime acceptance is still pending. Existing quick in-flow party creation keeps its compact fields and omits the new fields rather than clearing saved facts.
- S3 finalized revision-scoped staff artifact/history/status/download APIs in `15eb49cf2a7fccf008e797384ba022c426b2a5d6`. The narrow S6 follow-up now consumes them with S5 DTOs and the published offer-hash binding; no ledger ID substitution or unimplemented quote retry action exists. S5’s snapshot-filtered list correction and fresh combined checks remain release dependencies, rather than a missing frontend interface.
- Delivery UI cannot make an unconfigured renderer/worker/provider operational. Actual PDF and worker state acceptance belongs to the coordinator's configured disposable combined runtime. No real email/provider, production service, protected DB or deployment was used by S6.
- Full two-tab, business-switch-in-flight, late responses, login expiry, Back/Forward, close/reopen, desktop/tablet/phone, dialog focus, keyboard/screen reader, walk-in sale/receipt, B2B quote/revision/approval/fulfillment/partial AR, supplier AP, credit limits and delivery/PDF acceptance must run on exact combined HEAD. Earlier synthetic print/Team evidence below does not replace it.

## Current verification bounds and source handoff

The last committed aggregate pass is `f6d6922921b7f5d5f175841c632cf25d07ff38de`, documented above. During this new tranche, focused session/account/profile checks passed (the latest combined focused run: 5 files, 37 tests), and TypeScript plus zero-warning frontend lint passed through the public quote/credit source before the final S5 integration and freshness fixes. These observations are bounded to their source at execution and are **not** a pass for the final candidate.

New authored tests cover retained exact commands/repeated clicks/conflict review, public token history/privacy/consent payload, private binary stale-response/integrity guards, local/provider/confirmed delivery distinctions, immutable accepted PO/terms, managed completion-aware sign-in and live customer/supplier balance separation. They have not yet run. Final delivery source, those new tests and the last conflict/freshness corrections require fresh TypeScript/lint/tests/build and normal verification.

The resource schedule at `/Users/mohsinkhan/Documents/Codex/2026-10-01/task/kawave-baseline-evidence/resource-schedule.json` currently grants integration only. S6 stopped its local runtime and is performing source edits, non-compiling formatting, contract documentation and fixture authoring only. The coordinator can import this checkpoint now, then grant serialized frontend verification/browser acceptance on the assembled candidate. Use the coordinator's `heavy_slot.py` admission wrapper with the assigned lane, exact clean HEAD and worktree; do not edit the schedule or lock to self-admit.

Required normal command after admission from the appropriate repository root remains:

```sh
CARGO_BUILD_JOBS=1 ./scripts/verify-local.sh
```

Targeted newly authored checks, from `frontend/`, after admission:

```sh
pnpm exec vp test --run src/lib/use-retained-command.test.tsx src/lib/document-delivery.test.ts src/lib/quote-approval.test.ts src/lib/session-http.test.ts src/features/documents/live-balances.test.tsx src/features/documents/sales-invoice.test.tsx src/features/auth/login-form.test.tsx --maxWorkers=1 --no-file-parallelism
```

A broad security/cache rewrite command was automatically rejected before execution for insufficiently narrow verification. Focused boundary tests and separately reviewed auth/main changes were then accepted; that rejection is resolved, not an outstanding permission blocker. Native parent milestone sends returned `An earlier turn submission is not yet confirmed`; this durable handoff and the platform's completion notification are the authoritative report. There are no new application dependencies or environment variables. The coordinator owns independent review, release gates and publication.

## Evidence

Final normal verification passed: backend format/Clippy, 135 Rust tests with 121 DB tests ignored, frontend type/zero-warning lint/design lint/format, 74 frontend files with 457 tests, production build, and 12 Python script tests. The new print-detail class allowlist and synthetic HTML format findings were corrected before the successful rerun. These counts are bounded to this lane baseline, not the combined S1–S5 implementation. Log: `/tmp/kawave-s6-verify-local.log`. Existing jsdom scroll/navigation notices are test-environment limitations, not a claim of browser failure.

Exact normal command from the worktree root:

```sh
CARGO_BUILD_JOBS=1 ./scripts/verify-local.sh
```

The normal script runs frozen installation, typecheck, zero-warning shadcn lint, design lint, format, single-worker frontend tests, build and Python script tests. Full dependency-audit/disposable-database verification is deferred for coordinator scheduling. Offline install initially found a missing locked tarball; normal frozen install succeeded with pnpm 12.6.0. Official shadcn CLI docs lookup failed with DNS ENOTFOUND; official Base UI component docs were fetched through the supported web tool and installed primitives inspected directly.

### Browser and print evidence

`frontend/qa/document-contract-preview.html` renders fictional typed v1 data through the actual CustomerInvoice and InvoicePrint components. It makes no API calls and is explicitly labelled synthetic. The isolated Vite server used `127.0.0.1:15226`; protected ports were untouched. Playwright Chrome checks covered 1440 × 1000 desktop, 1024 × 768 tablet and 390 × 844 phone. At 390 px, document scroll width equalled viewport width; the fixed-width paper preview scrolls within its own region. Escape closed the dialog and restored trigger focus after the close transition. Simple/thermal defaults survived reload. A4, A5 and 80 mm choices drove the same offscreen print root.

Evidence is ignored local output in `frontend/output/playwright/`:

- `document-desktop.png`, `document-phone.png`, `document-phone-thermal.png`, `document-tablet-a5.png`.
- `document-a4.pdf`: one page, approximately 209.89 × 297.01 mm.
- `document-a5.pdf`: one page, approximately 148.17 × 209.89 mm after compact A5 spacing.
- `document-thermal.pdf`: one page, approximately 80.09 × 273.05 mm.
- `document-a4-render.png`, `document-a5-render.png`, `document-thermal-render.png` were visually reviewed after PDF rasterization. PDF text extraction confirmed selectable item/amount text, omitted the private internal fixture note, and excluded rich contact blocks from the simple thermal receipt.

Temporary PyMuPDF 1.28.2 was installed into `/tmp/kawave-s6-pdf-tools`; no application dependency changed. The initial missing fixture favicon was corrected; no later fixture runtime errors were observed. Physical printer output remains untested.

Combined backend/DB/account security, live two-tab switching, rich quote-to-invoice/residual AR, worker/artifact delivery, independent review and publication remain pending. No live functionality/security/delivery claim follows from mocked components, helper tests or this synthetic browser fixture. No new environment variables.

## Independent interaction references

Pinned Midday 51587319f26a0ffaa9dfccab1920373cb65689b7 customer form, invoice autosave, saving bar and paged list were studied for behavior only. Pinned Meteroid c72f3f05715a122c70e14b51e42fecd111b57e87 invoice action guards were studied for explicit permitted actions and irreversible consequences. Implementation is independent; no licensed source/style copying and no hosted-product dependency.

## Exact additive API proposals for S2/S3

These are S6 consumption requirements, **proposed until the owning lane publishes its final DTO/routes**. Keep the existing endpoints, commercial engine and QAR/non-tax scope. S6 will adapt to the owners' finalized names before combined acceptance.

### S2 party profile fields

Extend `GET /api/parties`, `GET /api/parties/{id}` and successful POST/PATCH Party responses with optional, nullable `legal_name`, `address` and `contact_name`. Extend `POST /api/parties` and `PATCH /api/parties/{id}` with the same optional fields. The S2 in-progress source uses legal name 200 Unicode scalar characters, multiline address 2,000 and contact name 200, rejects control characters except address line breaks, and uses optional-nullable writes. Owners must publish the final checked contract and null/empty semantics before frontend integration. Proposed semantics: omitted PATCH fields preserve stored values; null or trimmed empty clears; absent fields on create remain unknown. Keep `display_name` as the required familiar directory name; no email/address/legal-name/contact-name requirement for walk-ins. Existing phone/email validation, source context, customer/supplier/both roles, role-specific terms and credit fields remain intact.

Example additive rich request fields:

```json
{
  "display_name": "Doha Office Supplies",
  "is_customer": true,
  "is_supplier": true,
  "legal_name": "Doha Office Supplies WLL",
  "address": "Building 10, Street 20\nDoha, Qatar",
  "contact_name": "Purchasing contact",
  "phone": "+974 4000 0000",
  "email": "orders@example.test",
  "customer_payment_terms_days": 14,
  "supplier_payment_terms_days": 30
}
```

Freeze available legal name/address/contact name at new document/quote issue, then preserve them through accepted fulfillment. S3 `QuoteParty` already has `legal_name`/`address`; it needs the finalized optional contact field if added. S2 `DocumentIdentity` currently has `name/address/phone/email`; publish additive optional `legal_name`/`contact_name` or an explicitly equivalent frozen identity representation. Old snapshots keep unavailable identity rather than being backfilled from mutable profiles; omit absent additive fields if necessary to preserve old canonical digest fixtures. S6 will label profile versus recorded-at-issue contacts separately. No tax ID, country selection or regulatory claim is requested by this proposal.

### S3 quote-specific staff artifact/delivery adapters

Recommended route family, compatible with the existing `/api/sales-work/{id}/quote-revisions/{revision}` prefix:

| Method | Proposed route suffix | Body/result |
| --- | --- | --- |
| GET | `/deliveries` | S5 `DocumentDelivery[]` for this exact work/revision |
| GET | `/deliveries/{delivery}` | S5 `DocumentDelivery` |
| POST | `/deliveries/{delivery}/retry` | S5 `DeliveryRetry` → updated `DocumentDelivery` |
| POST | `/artifacts` | S5 `ArtifactCommand` → `DocumentArtifact` |
| GET | `/artifacts/{artifact}` | S5 `DocumentArtifact` metadata |
| GET | `/artifacts/{artifact}/download` | private `application/pdf` bytes |

Reuse the exact DTOs in `frontend/src/lib/document-delivery.ts`; no second delivery model:

- Artifact command: `{expected_snapshot_version: revision_number, selection:{template:"simple"|"detailed",template_version:1,paper:"a4"|"a5"|"thermal"},idempotency_key}`.
- Artifact metadata: `{id,document_id:work_id,snapshot_version:revision_number,snapshot_checksum:published_quote_artifact_checksum,selection,pdf_checksum,byte_length,created_at}`. The path revision UUID and numeric revision/checksum must bind the same immutable S3 RenderDocument. `snapshot_hash` for approval and canonical `render_document_sha256` are distinct. S3's in-progress adapter explicitly uses the bound offer `snapshot_hash` for S5 quote artifact/delivery identity, while ledger artifacts use S2 canonical render digest. S6 must follow that exact published adapter identity rather than compare quote artifacts to the ledger digest.
- Delivery response: `{id,document_id:work_id,snapshot_version,snapshot_checksum,artifact_id,recipient:{email,display_name},version,status,attempts,max_attempts,retry_at,provider_message_id,provider_accepted_at,delivered_confirmed_at,local_captured_at,last_error_code,created_at,updated_at}`. Preserve the exact S5 status union.
- Retry command: `{expected_delivery_version,idempotency_key,reason}`; same recipient/purpose/revision/artifact, with current quote/grant/authority/state eligibility rechecked. A retry never mints another approval grant or silently creates a fresh send.

The retry route above is a consumption proposal, not a published endpoint: S3's current in-progress staff adapter lists history/status/create-artifact/metadata/download only. S6 will not show quote retry controls without an accepted guarded route. The existing S3 `/send` command remains the only approval-link send path and already returns `{quote_id,revision_id,grant_id,delivery_id,delivery_status,version}`. New staff reads/export must require fresh S1 tenant context and relevant `sales_document_read`, `document_export` or `delivery_request` authority, with no caller schema. Historical staff export may remain available after acceptance/supersession while new approval sends/retries fail current-state checks; publish that policy explicitly. Wrong-business/work/revision/artifact/delivery IDs must not disclose data. Downloads and errors use private/no-store/no-referrer/nosniff boundaries. Raw approval secrets and encrypted notification content never enter these staff DTOs. Expected conflicts/errors use the existing safe API envelope and retain edits.

## Browser acceptance matrix for the assembled runtime

Execute only after the coordinator grants the shared slot and provides the exact clean combined HEAD, owned frontend/API origin and disposable database. Starting assembly is `da4f89460b1eecfb4c81bf9ed57825da4d05f220`; it is not a tested final HEAD. Record the later exact candidate commit and fixture IDs before every acceptance pass. Use real UI and actual HTTP/backend/worker responses; no fetch stubs or synthetic preview pages. Deterministic response-delay controls may hold actual requests/responses for race testing but must not replace response data. Report any unobserved race as unverified.

The coordinator prepares fictional data only: managed admin, second admin, accountant, cashier, independent customer recipient, two registered businesses with disjoint products/parties, open period/till, owned test stock and a dual-role party. Account/approval links come from the owned captured test transport. Local capture is not an inbox-delivery pass. Provider acceptance, confirmed receipt and uncertainty need the coordinator's authorized transport evidence. Keep secrets/token values out of screenshots, logs and exported traces; record only redacted request metadata and Boolean assertions about cookie/context/bearer presence.

| Gate | Exact journey/actions | Required observations/evidence |
| --- | --- | --- |
| Account entry | Owner signup → captured setup link → password setup → sign in → save name/optional contacts/defaults → complete → sign out/in | Fragment removed immediately; generic signup response claims no account/inbox success; password/token absent from storage/history; saved profile survives reload; completed owner enters Home; optional email can remain empty; setup marker is not operational certification |
| Invitations/access | Admin invites cashier/accountant/second admin → captured links for new and existing identity → inspect → redeem with appropriate new/current password → login | Role fixed by invitation; invalid/revoked/expired link unavailable; repeated submit is one membership; password cleared; missing `member_manage` makes no Team request; last-admin and stale-version conflict remains reviewable; dialog focus restored |
| Session expiry | Begin an unsaved private form, invalidate its disposable session, focus tab/reconnect or trigger a real guarded read | Private editor/cache closes before reauthentication; visible checking/ended/error state; no old private data or late toast/dialog reopens the workspace; login restores only current authorized business |
| Two tabs/business race | Same browser context, tabs A/B. Open A draft, switch B to second business; attempt A old action before and after notification. Hold actual old read or write response, switch, then release it | Server comparator rejects old cookie/context writes; client discards old responses; A rechecks authority; editors and old private cache absent; no old saved callback/file preparation/staged write dispatches into the new business; repeated switch has one effective transition |
| Retail | Cashier Home → New sale → stocked item → skip customer → cash/card payment → post once → simple receipt | No customer email/name required; repeated clicks/lost response replay create one sale/stock movement; exact cents and QAR; print excludes cost/journal/internal memo; posted number and historical issuer correct |
| B2B | Create rich customer/business profile → detailed quotation draft → explicit save → review keep/refresh totals → issue with future expiry, offered terms and customer PO reference → queue approval link → customer reads/consents/accepts → existing fulfillment → invoice → partial customer receipt/allocation | Issue/approval create no stock/revenue/AR/reservation; public requests omit staff cookies/CSRF and use scoped bearer; exact revision/hash/recipient/consent bound; stale/superseded links blocked; fulfillment posts once; accepted identities/terms/PO survive profile edits; live residual differs from original on-account without fabricated paid status |
| Quote revision/history | Send revision 1 → revise → edit/save → issue revision 2 → open old/new customer URLs with Back/Forward → staff history/PDF after final adapters arrive | Earlier grant obsolete; token/consent/view state remounts for the exact URL resource; no old quote shown as the new one; history and PDFs bind work/revision/canonical hash; no ledger-document ID substitution |
| Supplier separation | Same dual-role party → supplier PO → confirmation → receipt/purchase bill → supplier payment/allocations | Confirming PO does not post stock/AP; receipt posts once; supplier AP/payment controls remain separate from customer AR even for same party; cashier cannot retrieve supplier/cost/financial projections |
| Corrections | Posted customer invoice → retained-item allowance draft → cancel one draft; issue another after reason/period/line amounts reviewed; then linked return for returned stock | Draft/cancel have no posting; issued allowance follows S4 entitlement/current-AR limits with version/idempotency; no stock/cost/cash-refund inference; issued credit immutable; conflicting proposals retained; refund workflow remains separate |
| Artifact/delivery | Review simple/detailed + A4/A5/80 mm → actual server PDF → optional recipient review/send → refresh history → bounded retry | Download MIME/length/SHA256/doc/revision/selection verified; output matches historical snapshot; queued/local/provider/confirmed/uncertain states distinct; no blind retry for uncertain/accepted/bounced/exhausted records; wrong-business private download denied; unconfigured renderer fails visibly |
| Navigation/responsiveness | Repeat affected controls at 1440×1000, 1024×768 and 390×844; Back/Forward, close/reopen, Escape, keyboard Tab/Enter and RTL/dark check | No page-wide overflow; labels/errors/status read without color alone; sensible focus order, initial error focus and dialog focus restore; pending/uncertain closure preserves commands; close/reopen does not resurrect another business draft |
| Print/render evidence | Export actual issued simple/detailed PDF cases on A4/A5/80 mm; render pages and extract text | Actual dimensions/page count/fonts/text/bounds recorded; selectable multilingual identity/items/terms; no private costs/journal/notes; legible printer width; physical printer calibration explicitly remains untested if unavailable |

Every accepted row records exact candidate HEAD, viewport/role/business, redacted real HTTP status/context assertions, screenshot or rendered PDF paths and nonzero test counts. A build or mocked component pass is not end-to-end acceptance. Independent reviewer and publication remain coordinator gates.

## Static follow-up after assembled checkpoint

Read-only review found existing manual form callbacks outside TanStack mutation hooks, including delayed logo/image processing, accounting opening validation then posting, CSV import and sequential image reorder. Added `useBusinessAction` pins the render-time session generation before each manual API dispatch; it complements `useBusinessMutation` and the server comparator. Old callbacks cannot borrow the current business after unmount. The public quote route now keys the review component by business/work IDs so tokens, consent and view state remount on resource navigation. Authored three manual-race regressions and static parser/format checks accompany this correction. The static inventory parsed 86 feature TSX modules and found no remaining unguarded imported manual write matching the reviewed create/update/patch/post/delete/commit/close/reopen/cash-move API set; 45 manual dispatches across 18 files are now fenced. This is a bounded source inventory, not a runtime tenant-isolation pass. Fresh type/lint/unit/build/real browser verification remains pending under the active S5 renderer slot.


## S2 party profile frontend consumption

Parent confirmed S2 `cfabde390746c2ff5b7ce68d1986b8fd892ae15f` and `documents/docs/party-profile-contract.md`. Added nullable optional fields to frontend Party/POST/PATCH and frozen DocumentIdentity types, preserving old response fixtures. A shared `PartyProfileFields` component appears after required role choice in directory add/edit, uses installed Field/Input/Textarea primitives and existing density, and keeps all rich values optional. It counts Unicode scalar characters (200/2000/200), allows address CR/LF, and rejects other normalized interior controls. No HTML UTF16 maxlength truncates valid Unicode input.

Create sends only entered rich fields; edits omit unchanged facts and send null for explicit blank clearing. Dirty state and field-specific visible/accessibly described errors remain in the existing FormSheet. The current profile reader labels its mutable identity; detailed invoice output shows legal/contact facts and multiline address from the immutable server snapshot only. The quote view also labels its frozen legal/contact names separately from display name, using optional fields; S3 remains responsible for actual new-issue capture and hash compatibility. Simple receipts omit those rich blocks. Missing old fields stay absent, with existing historical provenance explanations; no current-profile inference or backfill. Compact in-flow customer creation remains optional and omits unused rich fields.

Authored focused regressions cover optionality, Unicode boundaries, control validation, omitted/cleared writes, current profile versus immutable output, and old snapshot absence. They have **not run** under the active S5 renderer grant. Static parser, formatting and `git diff --check` are the current evidence; full TypeScript/lint/unit/build and actual responsive real-backend profile→quote→invoice/PDF checks remain queued.

Targeted command to run after coordinator admission from `frontend/`:

```sh
pnpm exec vp test --run src/lib/party-profile.test.ts src/features/parties/party-profile-fields.test.tsx src/features/parties/parties-workspace.test.tsx src/features/documents/sales-invoice.test.tsx --maxWorkers=1 --no-file-parallelism
```

Shared DESIGN ownership is preserved. Proposed narrow party guidance is `/tmp/kawave-s6-party-profile-design.patch`; apply centrally before aggregate design/browser review. No new environment variables or dependencies.


## Finalized S3 quote artifact/history frontend consumption

Parent confirmed S3 `15eb49cf2a7fccf008e797384ba022c426b2a5d6` and its exact revision-scoped staff endpoints. Added typed history/status/artifact/create/metadata/download adapters in `quote-approval.ts`, all using existing private HTTP scope fences and S5 DTOs. `QuoteArtifactsPanel` displays the selected frozen revision’s real delivery records with truthful local/provider/confirmed/uncertain labels and no quote retry endpoint. Send completion invalidates that revision’s scoped history; manual refresh rechecks actual records. More than 100 records are not claimed complete; the view describes its latest-100 bound. S5 must apply that limit after filtering the exact snapshot, per S3’s release blocker.

Detailed quote PDF selection offers A4/A5/80 mm. The artifact command uses frozen revision number; returned identity is checked against work ID, numeric revision, **S3 offer snapshot_hash**, and reviewed output selection. This deliberately differs from ledger artifact identity’s S2 render digest. Private PDF MIME/size, recorded byte length/SHA256 and business/session generation are checked before the browser download request. A failed binary download retains the known artifact for another GET rather than creating a new artifact command; ambiguous create retries preserve the original command. Conflict review requires a successful fresh quote read. The shared identity check/download helper is also used by the existing ledger document panel.

Revised drafts no longer retain old pending quote actions; failed refreshes surface an explicit latest-state error and prevent pending approval/send actions. Rich quote/legal/contact display from the prior S6 follow-up consumes S3’s finalized capture while older fields stay unavailable. No provider, transport, storage or financial engine is duplicated.

Authored focused tests verify finalized path/body/context adapters, offer versus canonical render digest, wrong revision/output rejection, status honesty, capability presentation and recipient privacy on a mismatched history response. They have **not run** under the S5 renderer grant. Static syntax/format/diff checks are source evidence only. Parent/coordinator must import this clean follow-up and the S5 list correction, then execute fresh normal/full gates and the real browser matrix above on the exact combined HEAD.

Targeted new command after coordinator admission, from `frontend/`:

```sh
pnpm exec vp test --run src/features/sales/quote-artifacts-panel.test.tsx src/lib/quote-approval.test.ts src/lib/document-delivery.test.ts src/lib/session-http.test.ts --maxWorkers=1 --no-file-parallelism
```

No new environment variables or dependencies. No mock or unit fixture result is claimed as end-to-end acceptance.

## Simple/Detailed customer invoice visibility contract (review follow-up)

The Simple receipt policy applies even when a named customer and a fully populated B2B snapshot are present. Template selection controls presentation only: it must not alter the immutable RenderDocument, its canonical digest, recorded financial amounts or later settlement behavior. Artifact metadata must still bind the reviewed template/paper selection to that same snapshot. Paper selection (A4/A5/80 mm) does not change field visibility. CustomerInvoice is used by both browser preview and its offscreen print copy; the server artifact renderer must follow the same visibility policy.

| Recorded field | Simple receipt | Detailed invoice |
| --- | --- | --- |
| Issuer/customer display name, document number and issue date | Show sealed values; retain existing walk-in/unavailable fallbacks | Same |
| Identity provenance and non-tax-invoice disclosure | Show | Show |
| Frozen item/catalog identifiers, quantity, unit price and net amount | Show | Same |
| Canonical subtotal/discount/total, recorded tenders/references and original on-account amount | Show, with historical-payment disclosure | Same; never substitute current AR |
| Issuer and customer legal name, named contact, address, phone and email | Omit all optional rich identity values | Show only facts present in sealed identity |
| Payment terms days and due date | Omit | Show only recorded values |
| Accepted customer PO/reference and offered quotation terms | Omit | Show only recorded values |
| Originating document reference | Omit | Show only recorded value |
| Internal cost, journal accounts/memos and staff actions | Omit | Omit |

Detailed never substitutes a mutable business/party profile for an absent historical field. Simple omits the entire Details recorded at issue region, including business contacts, while retaining recorded names and retail monetary facts. Accepted-offer reference/terms do not create an exception for a Simple customer invoice. Standalone quotation approval and offer-identity evidence remain subject to their separate contract; this change does not alter them.

The focused regression in `frontend/src/features/documents/sales-invoice.test.tsx` uses a named customer, rich frozen issuer/customer identities, 14-day/due-date terms, accepted PO/offered terms and originating reference. It checks Simple → Detailed → Simple, all rich field values, unchanged serialized snapshot, exact canonical line/net/subtotal/discount/total amounts, recorded payment/original-account facts, current-profile exclusion and private economics exclusion. Existing legacy, walk-in, accepted-offer, artifact identity and SHA256 checks remain intact. Coordinator-owned server rendering tests must assert the same omission/inclusion policy against their snapshot fixture.

Source-only follow-up under the coordinator's active verification slot: formatting and diff checks are allowed; no heavy tests are started by S6. Pending exact commands after integration/admission: `pnpm exec vp test --run src/features/documents/sales-invoice.test.tsx --maxWorkers=1 --no-file-parallelism` from frontend, then `./scripts/verify-local.sh` from the combined repository root. Actual combined browser/server PDF parity and independent review remain release gates. No new environment variables.


## Managed business-switch completion reconciliation (4d31618 review follow-up)

Coordinator real-browser evidence on combined `4d31618fd315991d18f47073eba21a6c372c9ae3` records switch200 and fresh me200 selecting the requested business, with a persistent switch-not-confirmed warning. Old-editor closure and stale former-business POST409 isolation passed separately. The race explanation is source-derived: a concurrent observed-authority read can advance the session epoch before the switch response is consumed, correctly discarding that response; the former error handler always preserved a warning even after recovery observed the requested business.

The narrow AuthProvider correction preserves HTTP epoch/context fences and immediately closes the previous workspace. Only a locally discarded `BusinessScopeChangedError` may reconcile through another fresh server session read. Confirmation requires the requested current business, a matching context business, the same canonical identity and a context key rotated from the previous one when context was present. The stale response is never adopted. A normal switch response must pass those same confirmation rules. Explicit API/context conflicts, wrong businesses/contexts/identities, missing expected context and unrotated context remain failures with the persistent warning; recovery still displays only server-observed authority.

Focused auth regressions cover the complete managed switch-response shape, draft closure/reset, successful concurrent-recheck reconciliation, a delayed stale response superseded by a different business, wrong/absent/unrotated context and identity, and explicit server409 remaining visible even when a later fresh session selects the requested business. Existing HTTP/ME late-response rejection tests remain unchanged. Formatting and diff checks are source-only evidence: tests, full verification and real managed-switch browser retest remain coordinator gates on the combined commit. Pending commands: `pnpm exec vp test --run src/lib/auth.test.tsx src/lib/session-http.test.ts src/lib/session-api.test.ts --maxWorkers=1 --no-file-parallelism` from frontend and `./scripts/verify-local.sh` from the combined root. No environment variables/dependencies, runtime restarts or changes to manual QA15320.

### Fenced switch failure classification

The independent review identified that the authority fence can discard an explicit HTTP conflict before decoding its body. JSON post-response fences now attach only the received status to the scope-change error. Switch reconciliation requires an actual 2xx response as well as a fresh server session confirming the requested business, unchanged identity and rotated context. Pre-dispatch and network failures carry no response status, and non-2xx responses remain failures even if another tab has selected the requested business. Stale response bodies are still discarded and editors remain fenced. Delayed409,503 and network-failure regressions reproduced failure before the correction; final checks/browser evidence are recorded by the integration coordinator.

## Explicit Person / Company buyer (focused follow-up)

The customer directory and inline party form now offer an explicit Person / Company choice, with Person as the new-record retail default. Company name is the primary buyer name; the separately labelled optional contact person never replaces it, and line quantities do not change identity.

The approved integration base `4ca0251fcd3028c0ffc193e395b2906b44cef917` was merged into the clean assigned frontend branch as `881d9de`. Merge conflicts in the earlier business-switch correction used the coordinator-approved auth/test/documentation versions. No main checkout, QA server, migration or backend source was edited for this feature.

The shared installed Base UI RadioGroup presents the choice using the existing Base UI/Luma preset, spacing and semantic colors. Empty Person forms omit unused legal/contact-person inputs; Company reveals optional legal name, address and contact person. Existing nonblank facts remain available after a type change, and changing the draft type never clears or substitutes the buyer name. The existing FormSheet handles dirty dismissal and responsive presentation; explicit initial focus remains on the buyer-name input, pending choice changes are disabled, saves show Saving, and errors retain edits. Customer/Supplier/both roles and separate AR/AP controls remain independent.

The parent-approved additive shape is `entity_type: "person" | "company" | "unknown"`. Party reads remain optional in frontend types for old responses. Existing absent/unknown classification stays unknown, with neither radio selected, until staff choose explicitly; unrelated edits omit `entity_type`. New UI records send the selected type. DocumentIdentity accepts the same optional recorded field; only a frozen Company identity changes the print buyer label to Billed company and its secondary contact label to Contact person. Neither rendering nor profile reads infer a type from names, legal text, role, contact or quantity. Historical identity and monetary snapshots are never mutated by this presentation.

**Published contract:** S2 `ed1f43e2886e52eca79ef7ffa58affbf9a97bcba` supplies [party-entity-contract.md](party-entity-contract.md) and migration 0071. S6 read the exact contract and bound POST/PATCH types to nullable optional writes: missing/null creates unknown on POST, missing/null preserves on PATCH, and explicit unknown clears classification. The UI sends person/company on create and omits untouched classification on edit. Stored/frozen buyer name remains display_name; legal name has no precedence and contact never becomes the buyer. Unknown snapshot type is omitted, with no issuer assumption or old-hash modification. Backend persistence and combined-runtime acceptance remain separate gates. S3/S5 must preserve the recorded type through issued quote, accepted fulfillment and rendered artifacts. This source milestone does not claim that the existing QA API persists classification or that a combined release has passed.

Focused checks (from frontend):

```sh
pnpm exec vp test --run src/features/parties/party-entity-fields.test.tsx src/features/parties/party-profile-fields.test.tsx src/features/parties/quick-party-sheet.test.tsx src/features/parties/parties-workspace.test.tsx src/features/documents/sales-invoice.test.tsx src/lib/party-profile.test.ts --maxWorkers=1 --no-file-parallelism
pnpm exec tsc -b --pretty false
pnpm exec vp lint src/features/parties/party-entity-fields.tsx src/features/parties/party-profile-fields.tsx src/features/parties/parties-workspace.tsx src/features/parties/quick-party-sheet.tsx src/features/documents/invoice-labels.ts src/features/documents/customer-invoice.tsx src/lib/party-profile.ts src/lib/types.ts src/lib/api.ts src/lib/render-document.ts --max-warnings=0
```

Tests cover explicit classification, installed radio keyboard selection, pending prevention, optional progressive fields, directory and inline company payloads, retained edits after rejected saves, preservation of unknown legacy classification, and the recorded company remaining primary at quantities 1 and 400 in simple/detailed templates. Full `./scripts/verify-local.sh`, independent review and UI-only persistence/posting acceptance on the exact combined commit remain coordinator-scheduled gates; heavy suites were not started by S6. No new environment variables, dependencies or global theme tokens.

Before/after browser evidence is under `/tmp/kawave-person-company-review`. Before uses existing QA15320; after uses a separate frontend-only preview15326 over read-only fallback QA data. Both use an isolated browser, not the user's active tabs. Name autofocus, LTR/RTL arrow-key selection, reachable phone contact fields, dark mode, reduced-motion mode and 390px containment were checked. Only unsaved type selections were exercised: no customer/product/price/stock/transaction records were entered. This is rendering/focus evidence, not backend acceptance. A narrow shared DESIGN direction patch is provided in that evidence directory for central application.


## Historical transaction date control preparation (S4 revision 2)

The parent authorized a narrow reusable date/reason control while S4 implements the guarded backend contract. This checkpoint adds only `TransactionDateFields`, UI-only date constraints, and focused tests; no workflow imports the control and no API request/read type is changed. The approved source remains on the Person/Company checkpoint until the coordinator supplies the next combined base. This is component preparation, not availability of historical posting or approval to enter historical records.

The controlled draft retains an omitted date as an empty string while displaying server-provided Qatar today. It never inserts that observed default into a request or computes a fictitious posting timestamp. Explicit earlier edits and reasons survive a server rejection; permissions and unsupported-workflow errors never silently replace them with today. Selected period bounds, earliest allowed date, no-future validation, and the consequence of posting today are visible. Today-only permission makes the input read-only; authorization, chronology, costing, canonical hash/idempotency and posting remain server responsibilities. Recorded time is described separately from effective business date.

The existing installed Input/Field/Textarea primitives and `form-compact` shared density preserve Kawave's preset and semantic blue. A native date Input is intentional here: the existing `DatePickerField` is an optional filter with an Any date empty state and no posting bounds or disabled contract. The new control needs inclusive minimum/maximum bounds and pending/read-only states, without changing every existing filter. No theme tokens or component preset changed. Actual responsive rendering and keyboard/browser checks are queued for final workflow wiring.

`TransactionDateRules` is an internal preparation interface, **not a published backend DTO**. Final consumption requires S4's exact endpoint/read shapes: authoritative Qatar today, selected period bounds/status, earliest allowed economic date/cursor, historical eligibility and action permission, per-workflow/tender exclusions, bounded reason length and character unit, structured rejection codes/statuses, and document/report date/provenance/recorded-time fields. The preparatory reason counter currently counts Unicode scalar characters and must match the final backend contract before wiring. No guessed endpoint, client role authorization, browser clock, replay hash normalization or second financial model was introduced. S2/S5 immutable snapshot/hash and rendered PDF date contracts remain integration dependencies.

Focused commands from `frontend/`:

```sh
pnpm exec vp test --run src/lib/transaction-date.test.ts src/components/transaction-date-fields.test.tsx --maxWorkers=1 --no-file-parallelism
pnpm exec vp lint src/components/transaction-date-fields.tsx src/components/transaction-date-fields.test.tsx src/lib/transaction-date.ts src/lib/transaction-date.test.ts --max-warnings=0
pnpm exec tsc -b --pretty false
```

The 26 focused tests pass and changed-file lint passes with zero warnings. Cases cover Gregorian/leap dates, server versus browser today, absent draft preservation, inclusive boundaries, chronology/future/closed-period rejection, permission and unsupported states, retained edits/server errors, accessible labels/descriptions, pending prevention and the today-posting warning. Full normal/full verification, backend persistence, combined browser/print evidence and independent review remain coordinator-scheduled gates. No runtime was started, existing QA data was changed, or historical posting attempted. No new environment variables or dependencies.


## Frozen transaction date v1 frontend wiring

Read exact S4 `payments/docs/transaction-date-contract.md` at `383aa08fc599e55076476c7e5d43d02bfca851b7`; SHA256 `024b8ee471f0a633c7a8bdd579b5b0998eeb9f16a3497b7fcf3338bad21077fa`. The frozen frontend section defines seven dated POST routes and authenticated GET `/api/transaction-date`. This checkpoint wires the direct sale, direct supplier purchase and opening forms, plus explicitly tagged customer receipt/deposit and supplier payment/advance forms. Refund, expense, correction, card/cash reconciliation, purchase-order receiving and quote/order fulfillment forms receive no historical controls or date payload extension. Their server chronology guards remain mandatory.

The readiness decoder rejects malformed timezone/date/permission/enablement/reason-unit/operation metadata. Business-scoped query keys and the existing fenced HTTP transport isolate reads; the scoped editor owns its date/reason draft. Enabled historical permission comes from server metadata in addition to existing action authorization. Foundation-only servers show an unavailable-history explanation and keep the ordinary omitted-date flow. Readiness and open periods refresh after posting, rejection or explicit Refresh date rules. A new business context uses different keys and the existing private-workspace remount; no local browser clock supplies business today. Missing/error metadata prevents new posting while retaining edits.

Default-today payloads retain **both new keys omitted**, including after readiness moves across midnight. An explicitly selected date and supplied reason are transmitted verbatim. Reason validation requires non-whitespace content and counts all Unicode scalar values, including leading/trailing whitespace, up to 500; no trimming changes the request hash/audit. The first attempted date envelope is retained for an unchanged draft/period retry: newer cursor, server-day or period metadata may display a conflict, but cannot silently rewrite the envelope or prevent the server from resolving an already committed replay. Editing date/period/reason drops that local replay eligibility; existing same-key request-mismatch behavior remains authoritative. No automatic key rotation occurs on rejection or conflict.

Selected date bounds use the intersection of open-period dates, server earliest date and server today. Dates/reasons persist across Back and failed requests; Money dirty dismissal includes these edits. Review separates Transaction date from actual Recorded time and repeats chronology consequences/errors. Opening failures now have a retained visible alert as well as the existing toast. Date restrictions never replace the selected date with today.

Historical cash/card tenders are blocked in direct sale/purchase; money supports bank transfer only and requires the exact operation in server readiness. Customer purchases/trade-ins/replacement sales and device/warranty-creating sales remain today-only. Existing variant lot-settings reads are required for each selected historical intake/accessory line; enabled lot/expiry configuration or unavailable/malformed settings block historical posting, even if no lot fields were supplied. Historical intake with entered lot/expiry facts is likewise blocked. Nothing disables a warranty, promotion, lot configuration or tender behind the user's back.

**Conservative promotion boundary:** readiness v1 has no per-cart historical configuration eligibility result. The UI reads the existing complete configured-promotion list, including ended records, and blocks historical sales if any rule exists. It never equates an empty current promotion preview with historical eligibility. This may block a sale whose unrelated rule the backend would permit; a more permissive UX requires a server eligibility contract, not a separate frontend pricing/financial model. Parent must review this bounded restriction. Final document/list/report date/provenance/sequence DTOs and S2 immutable RenderDocument placement/version are still milestone 3, so this checkpoint does not guess or wire those unsettled shapes.

Source checks: changed-file formatting, TypeScript and zero-warning lint passed. The new wiring/decoder/replay/eligibility tests are authored **but not executed** under the coordinator's source-only slot. Prior preparatory 26-test success does not validate this wiring. Existing workflow HTTP fixtures now include observed server readiness with each fixture's actual period dates; no runner-clock substitution is used.

Queued focused command from `frontend/` after coordinator admission:

```sh
pnpm exec vp test --run src/lib/transaction-date.test.ts src/lib/transaction-date-api.test.ts src/lib/use-transaction-date.test.tsx src/components/transaction-date-fields.test.tsx src/features/sell/sell-workspace.test.tsx src/features/sell/sale-workspace-provider.test.tsx src/features/purchases/purchases-workspace.test.tsx src/features/money/money-workspace src/features/accounting/accounting-workspace.test.tsx --maxWorkers=1 --no-file-parallelism
```

Then run `./scripts/verify-local.sh` on the coordinator's exact combined HEAD; full disposable-DB checks follow the reserved resource slot. Browser acceptance requires S4 milestone-2 handlers/readiness enablement, migration0072 and all-writer/replay/tenant gates passing, plus finalized S2/S5 date snapshot/render interfaces for print acceptance. On that combined disposable runtime test owner/accountant/cashier, default omission, reason/period/future/cursor errors, unsupported configuration/tenders, same-key repeated clicks, two tabs, retained close/reopen/Back drafts, session expiry, business switching and late old-business responses; inspect desktop/phone controls and rendered A4/A5/80mm date labels. Prove dated opening→supplier purchase→sale→bank partial receipt/AR with actual server timestamps before any fictional history entry. No current AR/stock result is represented as historical as-of balance.

No preview/API/database runtime was started and no QA records, historical sales, production settings, environment variables or dependencies were changed. Aggregate tests, real browser evidence, independent review and runtime rollout remain coordinator gates.


## Frozen document transaction-date v1 display

Consumed exact S2 immutable contract `e7c2c233d6a9a772ca17baaea266caacefe91def`, `documents/docs/document-transaction-date-contract.md` (SHA256 `a3d8771fe98677da2f5d9d8603474cdd6ee396549dbb308fd23cfc148548bae2`). Added only optional top-level `transaction_date?: string | null` and `transaction_date_source?: "explicit" | "server_today" | null` to the existing RenderDocument type. No live DocumentView/Summary/report date interface is guessed, and no internal reason or sequence enters the public render type.

One read-only `documentDateFacts` helper drives the sales header/posting timeline, generic document/header details, customer invoice preview and existing shared offscreen print copy. A verified new snapshot date displays as a calendar date with no browser timezone conversion or manufactured time; explicit source says Transaction date entered by staff, while server_today says Server Qatar business date at posting. Recorded at (Qatar) formats the actual immutable issued_at instant separately. Header and timeline never substitute an effective June date for an October recording timestamp.

Missing/null date or source, invalid calendar values and snapshot_version0 produce Original transaction date unavailable with a verified-date explanation. Sealed null/invalid issue time stays Recorded time unavailable even if live posted_at exists. With no render snapshot, existing actual posted_at may still display as the recorded instant, while the original effective date remains explicitly unavailable. A calendar-only issued_at is not converted into fictitious midnight. The helper does not write, enrich, reserialize or reorder a snapshot, alter canonical digest/artifact selection, derive dates from current profiles/SQL/browser clocks, or borrow quote approval dates.

Simple and Detailed output both display the same date facts while retaining their existing rich-identity visibility policy. A4/A5/80mm preview and print continue to use CustomerInvoice; no global token, CSS, primitive or paper-measurement change is made. The existing metadata wrapping and thermal stacking contain the added labels. Actual responsive/paper review remains a combined browser gate, not a source-check claim. Generic documents preserve their existing monetary/stock/staff access presentation; only date facts change.

Authored unrun tests cover frozen June versus actual October, Qatar midnight, server source labels, absent/null/version0/incomplete/invalid date semantics, sealed null issue time, snapshot-less actual time, no manufactured date-only instant, unchanged frozen JSON, screen/timeline date parity, generic supplier dates, internal reason/sequence omission and preview/offscreen A4/A5/80mm parity. Updated the existing old-snapshot print expectation to show unavailable original transaction date and actual recorded instant rather than call an issue timestamp Invoice date. Prior passing tests do not validate this new checkpoint.

Light source checks: TypeScript, changed-file zero-warning lint, formatting and diff checks. Tests/build/full checks remain coordinator-scheduled. Exact focused command from frontend after admission:

```sh
pnpm exec vp test --run src/lib/render-document-dates.test.ts src/features/documents/sales-invoice.test.tsx src/components/document-detail.test.tsx --maxWorkers=1 --no-file-parallelism
```

Integration prerequisites: coordinator imports S2 DTO, the S1-reserved frozen snapshot builder migration and S3's None quote initializer companion, plus S4 recorded date persistence/admission/report changes and S5 rendering. New immutable dates are not claimed available before those gates. Run `./scripts/verify-local.sh` on the exact combined HEAD; schedule full disposable DB checks, independent review, and real new/legacy/null-source snapshots on desktop/phone/dark/RTL and rendered A4/A5/80mm PDFs. Compare browser and S5 bytes/labels while preserving old canonical fixture/digest and actual audit/recording times. No runtime, QA/history entries, credentials, dependencies or environment variables changed.


## HIST-P2-001 retained reason correction

Independent aggregate source review `/tmp/kawave-independent-historical-review-a253bfc.md` identified that moving an earlier date with a reason to explicit today hid the retained reason while submitting it, contradicting server admission. The shared reason stays visible whenever nonempty, including default/today or unsupported states. New nonhistorical drafts with retained text are explicitly invalid and explain clearing it or choosing an eligible earlier date; text is never silently stripped. Required only applies to an earlier date. Existing serializers, date choices, request keys and dispatched-attempt envelopes remain unchanged.

Authored regressions cover past+reason→explicit today and →omitted default, visible/accessibly connected guidance, verbatim retained text, explicit clearing, and unchanged dispatched replay after chronology refresh. Tests remain queued for the coordinator's aggregate slot; no browser/runtime or backend mutation occurred. Source checks are formatting, TypeScript, zero-warning changed-file lint and diff validation. After admission run `pnpm exec vp test --run src/lib/transaction-date.test.ts src/components/transaction-date-fields.test.tsx src/lib/use-transaction-date.test.tsx --maxWorkers=1 --no-file-parallelism`, then coordinator `./scripts/verify-local.sh` and independent P2 rereview on exact combined HEAD. No environment variables or dependencies.

## Optional human contact fields (S6, separate contacts base)

Based on approved `6e5f9e23bbb37698b88f5e6fb31ac5bf04ce95e2` and S2 contract `23fd55b62397b50168e666c5ce692b0218e7c73b` (`docs/party-contact-contract.md`), the party profile offers optional **Contact email** and **Contact job title** beside Contact person. Directory and inline Company creation, saved profile display and editing use the existing Kawave fields, sheets and blue tokens. Empty Person profiles remain compact; existing contact facts stay visible when the classification changes. Job title is descriptive and grants no application permission.

Contact email is distinct from the existing primary party Email; delivery defaults and duplicate detection still use the existing primary email. Edits trim these contact values, omit unchanged facts, and send `null` only for an explicitly cleared saved contact field. Email uses the backend primary validator's UTF-8 byte bound and shape; job title uses 200 Unicode scalars and rejects controls. Pending saves disable the profile controls, and rejected requests retain edits. Notes are not parsed or rewritten; the edit payload retains their exact supplied text and supports existing explicit empty-string clearing. No records were backfilled, and frozen document types, issued artifacts and delivery behavior were not changed.

Source-only validation: scoped format/lint and TypeScript checks are recorded with this commit. Focused tests are authored but execution, combined backend/browser acceptance and independent review remain coordinator gates. Queue serially:

```sh
cd frontend
pnpm exec vp test --run src/lib/party-profile.test.ts src/features/parties/party-profile-fields.test.tsx src/features/parties/quick-party-sheet.test.tsx src/features/parties/parties-workspace.test.tsx --maxWorkers=1 --no-file-parallelism
cd ..
./scripts/verify-local.sh
```

Browser acceptance must use the combined S2/S6 candidate: desktop and phone Company creation/edit, rejected save retention, close/reopen and focus restore, primary/contact email separation, explicit clearing with unchanged notes, Person compactness/type changes, and owner-managed normal-UI contact backfill. The historical P2 reason correction is a separate source commit/worktree. No environment variables, dependencies or runtime actions were introduced.

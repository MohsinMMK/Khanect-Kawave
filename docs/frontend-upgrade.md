# Frontend upgrade implementation and evidence

Lane S6 owns frontend source. Base: `20d1fe1c284214a435875c5f7eeef5293a59d8d5`; worktree `codex/kawave-upgrade/frontend`. Existing Base UI/Luma preset, Hugeicons, typography and semantic blue remain intact. Main, existing account snapshots and protected services/databases are untouched. Changes to DESIGN.md are proposed separately in `/tmp/kawave-s6-design.patch` for the coordinator; that shared file was not edited.

## Implemented foundations

- HTTP supports explicit cancellation, captured-workspace generation validation before/after response consumption, and optional safe field/conflict metadata. Existing error envelopes remain compatible; S1's nested `details.current_version` is understood.
- `BusinessScopeController` generates business/member query identity and rejects responses after switching, logout or reauthentication. The initial helper remains tested infrastructure; the current app integration uses `SessionRuntime` and workspace generations described below. Its tests alone do not certify tenant isolation.
- `DraftSaveCoordinator` snapshots edits immediately, serializes writes using returned revisions, flushes the last debounce edit before issue, and retries an ambiguous failure using the exact original key/payload before later edits. Conflict retains edits and requires explicit review/rebase. This is independent infrastructure; workflow integration follows S3's revision API.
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

- Rich customer address, legal name and named-contact persistence are absent from the current Party/PartyWrite DTO. Existing name/phone/email, customer/supplier/both roles, credit limit and terms remain supported. Business contacts are persisted by S1 and customer PO/agreed terms by S3; UI does not pretend unsupported customer profile fields were saved. S2 owns any required additive customer profile contract.
- S3 can queue approval-link delivery, but S5 staff delivery/artifact endpoints authorize ledger-document IDs. A quote-work ID does not identify a ledger document. Quote-specific staff history/status/download needs an explicit S3/S5 endpoint/guard; frontend currently shows the actual queue response and frozen revision without inventing a ledger ID.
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

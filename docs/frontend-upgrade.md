# Frontend upgrade implementation and evidence

Lane S6 owns frontend source. Base: `20d1fe1c284214a435875c5f7eeef5293a59d8d5`; worktree `codex/kawave-upgrade/frontend`. Existing Base UI/Luma preset, Hugeicons, typography and semantic blue remain intact. Main, existing account snapshots and protected services/databases are untouched. Changes to DESIGN.md are proposed separately in `/tmp/kawave-s6-design.patch` for the coordinator; that shared file was not edited.

## Implemented foundations

- HTTP supports explicit cancellation, captured-workspace generation validation before/after response consumption, and optional safe field/conflict metadata. Existing error envelopes remain compatible; S1's nested `details.current_version` is understood.
- `BusinessScopeController` generates business/member query identity and rejects responses after switching, logout or reauthentication. It is not yet activated in the live app pending the complete S1 session/request pin contract; its tests do not certify tenant isolation.
- `DraftSaveCoordinator` snapshots edits immediately, serializes writes using returned revisions, flushes the last debounce edit before issue, and retries an ambiguous failure using the exact original key/payload before later edits. Conflict retains edits and requires explicit review/rebase. This is independent infrastructure; workflow integration follows S3's revision API.
- S2 `RenderDocument` v1 is represented explicitly. Invoice totals, print item amounts and issuer/customer identity prefer the sealed server snapshot; no amount recalculation is used for v1. Detailed output includes recorded contacts and due terms. Simple receipt omits optional rich blocks and never requires customer email. Legacy snapshots state unavailable historical identity and never substitute today's profiles as original.
- Print preview supports selectable simple receipt/detailed invoice with existing A4/A5/80 mm layout and native selectable text. Preview and offscreen print root use the same template. Internal journal/cost/notes remain excluded. Explicit device-local defaults are scoped to business/staff and storage failure stays visible without losing current choices. The existing A5 variant has compact whitespace for rich snapshot details without reducing text size.

## Contracts and release blockers

S1 must bind each business request to expected business context on the server. A client hint header may only compare against the authenticated business, never select a schema or grant membership. Two tabs share cookies: stale-response rejection cannot by itself prevent a new cookie sending an old form's write into another business. Do not enable live switching before this gate and actual two-tab tests pass.

S2 commit `8965aa0078796e39f740abaf15c60756cee31e35` publishes the frozen v1 consumed here, including the additive server digest. It is not merged into this lane yet. Its frozen v1 currently has null issuer/customer addresses and no purchase-order reference or configurable persisted template default. A frontend cannot invent persisted rich profiles. Backend-owned additive profile/default/PO contracts are required to finish those flows; jurisdiction fields remain conditional and QAR/non-tax-invoice scope stays.

S3 editable quote revision/approval and S5 artifact/delivery endpoints remain integration dependencies. Live residual AR is separate from original on-account snapshot, and supplier AP remains separate. Provider acceptance is never recipient delivery.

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

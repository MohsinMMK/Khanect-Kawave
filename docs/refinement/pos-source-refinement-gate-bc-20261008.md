# Gate B/C browser acceptance — 8 October 2026

Baseline: clean `main`, `d362c032bc6ca0d08a1e35246a8667bcabb152f8`. The supervisor supplied the passing automated full gate and an already running, empty disposable electronics runtime. This run exercised fictional business activity, repaired one discovered batch, and performed one affected confirmation pass. No commit, push, branch, runtime restart, migration, container or production operation was authorized or performed.

**Recorded browser results — Gate B: 11 pass / 0 fail / 1 gap. Gate C: 14 pass / 0 fail / 4 gaps** (C08, C16 and C18 confirmed by the supervisor on 8 October). Gate B's exercised software cases are accepted; physical hardware remains open. Gate C is incomplete and is not accepted as a whole. Human owner/accountant, hardware, provider and production acceptance remain separate.

## Runtime and evidence

Only `127.0.0.1:15200` was contacted for browser/API activity, with the supervisor's API proxy to `18100` and disposable `khanect-sandbox-gatebc` PostgreSQL on `55200`. No direct database connection was needed. The API remained its original prebuilt binary; frontend repairs hot-reloaded. The owner was a legacy-public identity, not a managed multi-business identity.

Evidence root: `/tmp/kawave-gate-bc-browser/`. `receipts/B01.json`–`B12.json` and `C01.json`–`C18.json` record each case; matching UI states, sanitized network records, authoritative readbacks and selected screenshots are retained. `receipts/source-manifest.json` seals the uncommitted source overlay. `receipts/linked-clean-business-run.json` links the clean-business rehearsal; `receipts/invariant-receipt.json` records 85 exact-decimal assertions, all passing. Evidence paths below are relative to that root: case/UI/network/invariant JSON and text are in `receipts/`, images in `screenshots/`, API responses in `readbacks/`, and actual copied files in `downloads/`. `receipts/confirmation-receipt.json` and `receipts/verification-receipt.json` record the final outcomes.

Viewports: desktop **1440×1000**, phone **390×844**, tablet **820×1180**. Light desktop, dark phone receipt/return, dark tablet stocktake/transfer, and dark RTL tablet Lots were sampled. Keyboard paths included scanner Enter/Tab, review Back, cancel Enter, semantic link Enter and login. Screenshots were visually inspected; this is bounded responsive/keyboard review, not a complete assistive-technology or performance audit.

## Cases

### Gate B

| Case | Result | Observed acceptance / evidence |
| --- | --- | --- |
| B01 Purchase and dual intake | Pass | Supplier-credit purchase 200.00: one 100.00 device with two leading-zero IMEIs, ten Blue units 100.00. `B01*`, `invariants-B01.json`. |
| B02 Scanner/cart/tender | Pass | Enter barcode and Enter/Tab second IMEI add once via GET without posting; quantity 3→2→3 retained; cash 50.00/credit 145.00 creates 195.00 invoice. `B02*`. |
| B03 Definite rejection | Pass | Real shared-stock 409 leaves sale editable; corrected quantity 1 posts once. Pending controls lock. `B03*`. |
| B04 Uncertain sale | Pass | Dropped committed 201 response freezes review; identical command/key returns the same invoice, with one physical issue per line. `B04*`, `invariants-B04.json`. |
| B05 Return eligibility/provenance | Pass | One Blue returned 15.00 credit; remaining 2; quantity 3 blocked. Live catalog rename leaves original `Gate Cable Blue` identity and invoice/journal unchanged. `B05*`. |
| B06 Return preview recovery | Pass | Read-only preview failure retains selection, blocks Continue, offers targeted retry; recovered exact 15.00. `B06*`. |
| B07 Partial receiving | Pass | 12 Blue and 2 devices received 6+1 then 6+1; identifier/quantity corrections retained, invalid precision blocked; only selected demand consumed. `B07*`, `invariants-B07.json`. |
| B08 Accepted fulfillment/unit prerequisite | Pass | Accepted Red 3 at 15.00 fulfilled 1 then 2, frozen 45.00/no remainder. Phone missing-unit guidance blocks Save; desktop/phone refresh retains quantity 3 and price 15.00. Explicit configured Red replacement requires its normal price entry, then enables Save. `B08*`, `invariants-B08.json`. |
| B09 Stocktake stale/rebase/approval | Pass | Stale snapshot and version captured; cancel keeps unsaved counts, rebase drops them and requires explicit recount; zero-variance approval committed. Desktop register and phone editor now show Posted/read-only; counting, Save and rebase are disabled. `B09*`. |
| B10 Transfer partial/cancel | Pass | 3 Red carried 30.00, receipt 1 then 2; paired moves net zero, no journal; cancelled draft moves nothing. `B10*`, `invariants-B10.json`. |
| B11 Loaded Lots identity | Pass | Draft Red leaves loaded Blue explicit; Save settings still targets Blue; explicit Load switches Red. `B11*`. |
| B12 Physical hardware | Gap | Keyboard simulation is not physical scanner/camera/label calibration. No hardware or camera permissions exercised. |

### Gate C

| Case | Result | Observed acceptance / evidence |
| --- | --- | --- |
| C01 Dual-role accounts | Pass | Separate AR 164.99/AP 609.98 with source links; desktop/phone confirmation has no duplicate-key warnings. `C01*`, `invariants-C01-C03.json`. |
| C02 Allocation cents/open caps | Pass | 130.01 and 10.001 rejected; Back retains 10.01; receipt leaves 119.99 on original invoice. `C02*`. |
| C03 Supplier payment | Pass | Only payables offered; 10.02 bank settlement leaves 189.98 on original purchase, without recost/revenue. `C03*`. |
| C04 Multiple eligible tills | Gap | Second cashier open attempt 409: existing `cash_sessions_one_open` index enforces one open till/business. No invariant/migration change to manufacture a fixture. `C04*`. |
| C05 Till lifecycle/Back/uncertainty | Pass | 60.01 expected=counted, zero variance; dropped committed 200 response locks original close; identical retry succeeds. Start another/Back restores Open; reopened 0.00/closed 0.00. `C05*`. |
| C06 Applied report/operational CSV | Pass | Draft Customer differs from applied Supplier; export uses applied payable scope. Actual 1260-byte CSV: 4 payables totaling 609.98. `downloads/C06-supplier-dues.csv`, `C06*`. |
| C07 Journal/financial CSV | Pass | 1.03/1.02 blocked; Back retains cents; lost 201 retry returns same journal. Actual 1074-byte trial CSV debits=credits 1291.06. `downloads/C07-trial-balance.csv`, `C07*`. |
| C08 Verified PDF | Pass (API, supervisor) | With `KHANECT_DOCUMENT_RENDERER_EXECUTABLE` set to Chrome on the rebuilt API, `POST /api/documents/{id}/artifacts` → 201 and download → 200 `application/pdf`, 113,442 bytes, 1 page; content read back (KW-PO-00000001, lines, IMEIs, QAR 200.00). The earlier 503 was the unconfigured renderer. Browser-UI download not re-run. |
| C09 Role matrix | Pass | Owner staff/readiness; accountant books 200 and team/readiness 403; cashier books/supplier/periods/team 403, own sales 200 without journal/cost and own-session scope. `readbacks/C09-*`, `C09*`. |
| C10 Retained session revocation | Pass | Owner UI disables fictional cashier; authenticated retained session 200→401; owner protected. `C10-revoked-session.json`. |
| C11 Expired capabilities | Gap | No issued managed setup/reset/invite capability/email fixture. Invalid-token tests would not prove expiry; no provider or clock reconfiguration. |
| C12 Two-business isolation | Gap | Legacy-public session has no safe managed second-business/switch fixture. Unit tests do not establish live browser isolation here. |
| C13 Period close | Pass | Cancel keeps open; confirm closes; no closed period is offered to a new journal, Continue disabled; API closed/no-open readbacks. `C13*`, `readbacks/final-state-0.json`/`1.json`. |
| C14 Linked clean-business rehearsal | Pass, bounded | Linked purchase→sale→return→partial receipt→till close reconciled; 61 actual audit rows inspected. Readiness observes facts and retains manual review. Human owner/accountant approval remains pending. `linked-clean-business-run.json`, `C14*`. |
| C15 Managed Team/invited name | Gap | Legacy Team available; managed invitation/membership stale-version/uncertain flows unavailable. C34/C35 remain awaiting browser evidence. |
| C16 Logout transition | Pass (supervisor confirmation) | Session reader now re-reads under the current epoch after retirement (real-router regression). Supervisor browser: sign in → Sign out lands on a clean `/login`, no error page, no `BusinessScopeChangedError`. |
| C17 Repeated Add user | Pass | Two consecutive fictional staff creations completed; Done→Add on the same phone reopens blank fields/default Cashier, with no previous success state. |
| C18 Till conflict guidance | Pass (API, supervisor) | Rebuilt API: second open → 409 `conflict` "A till is already open. Ask the owner or accountant to review and close it before opening another." Unrelated duplicates keep `duplicate value`. |

## Defects and repairs

| Defect | Minimal change | Final confirmation |
| --- | --- | --- |
| D1 Duplicate sibling party keys | Distinct activity/accounts keys preserve party remount semantics; dual-role regression. | Confirmed in affected browser pass |
| D2 Anchor/button semantic warnings | Explicit `nativeButton=false`, `role=link` for login/signup/recovery/session-access/payment navigation; real-router Enter regressions. | Confirmed in affected browser pass |
| D3 Missing unit planning prerequisite | Associated item guidance, blocked invalid Save, explicit retained catalog refresh/configured-item fallback; historical unit locks preserved. | Confirmed in affected browser pass |
| D4 Zero-variance stocktake labelled Draft/Stale | Shared typed approval interpretation from committed reason/date/document; Posted/read-only ahead stale/recount in register and editor. API status/schema unchanged. | Confirmed in affected browser pass |
| D5 Add user retains prior success | New task key on each explicit launch, preserving same-task Review/Back and close animation; consecutive creation regression. | Confirmed in affected browser pass |
| D6 Logout provider race | Shell/providers follow rendered matches while route loaders transition; private content still unmounts when authority ends. | Provider seam confirmed earlier; session retirement source-fixed in follow-up, awaiting supervisor browser confirmation |
| D7 Globally open till error | Map only the named unique constraint to actionable owner/accountant guidance; preserve unrelated duplicate handling and 409. | Rust unit only; supervisor API rebuild required |

The date-input automation emitted a synthetic key event with no `key`; native input worked. It was recorded as a tooling limitation, not a reproduced native product defect. Download-event detection timed out although Chrome created the two CSVs; their timestamps, bytes, SHA-256 and parsed exact values were independently verified and copied to the evidence root. Chrome used its existing Downloads destination; this tool could not set a custom download directory. Original browser-created CSVs were left untouched. No printer/PDF substitute was used.

## Verification and source limits

Baseline full gate is the supervisor's supplied completed evidence at `d362c03`; unrestricted full validation was not rerun. The repairs form an uncommitted overlay. The required normal script exited 0 with an explicit port-safety wrapper: **274 Rust units + 1 CLI, 1,034 frontend tests across 108 files, and 32 Python tests passed**. Rust reported **253 ignored / 9 filtered**; the nine named exclusions are recorded in `check-tools/cargo` and `receipts/verification-receipt.json`. They bind/contact unapproved test ports and were not silently treated as passes. Database/PDF integrations and dependency audits were not rerun. This safety-limited normal result is not unrestricted normal/full validation.

Rust formatting/Clippy, frontend formatting/typecheck/zero-warning lint/design lint/build passed. Frozen offline dependency resolution reused installed packages. Main log: `verification-normal-limited.log`; targeted logs: `owned-fixes-tests.log`, `agent-lifecycle-tests-final.log`. Exact readback verification passed **85/85**: document journals, GL and trial balance all total **1,291.06** debit and credit; AR **164.99** and AP **609.98** remain separate; final inventory is **380.00**; till close expected=counted **60.01**; exact retry commands caused no duplicate posting. These are saved authoritative API results, not inferred from displayed totals.

One confirmation pass covered the repaired surfaces on desktop and phone. D1–D5 passed; no duplicate-key/native-button/provider warnings appeared. C16's remaining error is recorded, not suppressed. Source review traces it to a session epoch retiring an in-flight Me read that the login loader does not recover from. The exact overlap was subsequently established by the real-auth/router deferred-response regression in the source-only follow-up below. Preserve the stale-response fence rather than adopting retired authority or converting a stale response into signed-out success.

Commands already executed:

```sh
# frontend/
pnpm exec vp fmt
pnpm exec tsc -b
pnpm run lint
pnpm exec vp test --run src/features/parties/parties-workspace.test.tsx src/features/sales/sales-planning-workspace.test.tsx src/features/inventory/stocktake-browser.test.tsx src/features/inventory/stocktakes-workspace.test.tsx
pnpm test src/components/app-shell.test.tsx src/features/settings/settings-workspace.test.tsx --maxWorkers=1 --no-file-parallelism
# backend/
cargo fmt --all
# repo root; wrapper filters nine named unapproved-port tests, no runtime startup
PATH="/tmp/kawave-gate-bc-browser/check-tools:$PATH" TMPDIR=/tmp/kawave-gate-bc-browser/ CARGO_NET_OFFLINE=true npm_config_offline=true CI=true ./scripts/verify-local.sh
python3 /tmp/kawave-gate-bc-browser/verify_invariants.py
```

Targeted repairs: 77/77 across 4 commerce/inventory suites; 89/89 across 2 lifecycle/settings suites. Earlier targeted failures were test reactivity/ARIA assertion/typed-router details and the concrete Base UI link-role issue; logs remain in evidence. `tsc -b` and zero-warning lint passed after the typed test argument correction. Original browser-repair snapshot: 19 frontend source/test files across shell/auth, document links, parties, planning, stocktakes and Team; `backend/src/error.rs`; `DESIGN.md`; this report, the plan and `docs/status.md` (24 files in that snapshot; the source-only follow-up below changes three additional frontend paths). `receipts/source-manifest.json` lists that snapshot's paths/hashes and `source-overlay.patch` captures the diff. No new product environment variables, dependency, policy or migration change. Offline settings/TMPDIR and the temporary verification wrapper are verification-only.

Final disposable state: period closed, all tills closed, browser signed out; viewport override and request interception removed. Light mode/RTL off and scanner Enter restored. Fictional created staff and business records remain for supervisor review.

Supervisor actions: confirm the source-fixed C16 logout path in the browser; rebuild/restart the API to confirm D7; supply a supported PDF renderer configuration and retry actual verified download; provide authorized managed identities/businesses and issued expiry/version fixtures for C11/C12/C15. Resolve the multiple-till acceptance fixture versus the existing one-open policy explicitly. Physical device calibration and human owner/accountant sign-off remain separate. No broad gate/phase/production acceptance is inferred from partial evidence.

## C16 source-only follow-up — 8 October 2026

**Source fixed, awaiting supervisor browser confirmation.** Historical browser counts above remain unchanged; automated evidence does not turn C16 into a browser pass. No runtime or browser was accessed and no commit was made.

Exact path: `AppShell` account-menu Sign out awaits `AuthProvider.logout`, then navigates to `/login`. Logout's `beginCheck()` advances epoch E→E+1; `SessionWorkspaceBoundary` remounts the workspace and `WorkspaceRouter` invalidates route guards. `/_app.beforeLoad` shares AuthProvider's persistent `keys.me` query and starts a deferred Me GET. Logout success force-adopts null, advancing E+1→E+2; another remount/invalidation and `/login.beforeLoad` reuse that still-pending query. Its old 200 response fails the HTTP epoch fence, raising `BusinessScopeChangedError` through `readCurrentSession` into the login error boundary. The regression observes both exact epoch increments, the actual login guard invocation and only one outstanding Me read before releasing the retired response.

Minimal fix: `readCurrentSession` captures each attempt's epoch and retains the HTTP and adoption fences. Only `BusinessScopeChangedError` with an actually changed epoch discards that attempt and repeats the session GET under the current epoch. Retired authority is never adopted; a retired 401 is never converted into signed-out success. Only a fresh fenced server result resolves the shared query. Repeated retirement re-reads again; genuine current-epoch service/network failures propagate. Business commands are unchanged.

Files changed in this follow-up: `frontend/src/lib/session-api.ts`, `frontend/src/lib/session-api.test.ts`, new `frontend/src/lib/session-router.test.tsx`, and this report. The router regression uses the production generated route tree, AuthProvider, SessionWorkspaceBoundary, WorkspaceRouter, AppShell account menu and real login guard/form; only fetch responses and the Money leaf content are fixtures. The retired Me is released after logout/navigation, and the replacement remains deferred to prove login cannot complete from the stale result. A fresh 401 reaches Welcome back, with no private sidebar or stale staff in session/cache. The original low-level stale-read regression now asserts fresh-authority recovery instead of caller-visible retirement, while preserving its no-stale-adoption invariant.

Verification: **1 failing regression before the fix** with the exact recorded BusinessScopeChangedError/login error page; after the fix **87/87 tests across 7 files passed**. `pnpm exec vp fmt`, `pnpm exec tsc -b` and `pnpm run lint` (zero warnings) passed. Earlier fixture-authoring probes were corrected before the recorded failing reproduction. No full gate or browser confirmation was rerun; no new environment variables, dependencies or runtime changes. Evidence under `/tmp/kawave-gate-bc-browser/c16-followup/`: `regression-before.log`, `affected-tests.log`, `format.log`, `types.log`, `lint.log`, `receipt.json`, `source-manifest.json`.

Exact commands, from `frontend/`:

```sh
pnpm test src/lib/session-router.test.tsx --maxWorkers=1 --no-file-parallelism
pnpm test src/lib/session-router.test.tsx src/lib/session-api.test.ts src/lib/auth.test.tsx src/lib/session-runtime.test.ts src/lib/session-http.test.ts src/lib/session-workspace.test.tsx src/components/app-shell.test.tsx --maxWorkers=1 --no-file-parallelism
pnpm exec vp fmt
pnpm exec tsc -b
pnpm run lint
```

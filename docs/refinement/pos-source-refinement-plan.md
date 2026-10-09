# Source-led POS refinement: 15-phase execution plan

## Start here

**Status: Phases 1–5 accepted locally; Gate A passed on 7 October 2026. The parallel UX simplification program ([plan](../ux-simplification/program-plan.md), [progress](../ux-simplification/progress.md)) builds on the same source; its dated evidence lives in [status](../status.md), not here. At the 8 October browser checkpoint, Gate B has 11 passed software cases and one physical-hardware gap; Gate C has 11 pass / 2 fail / 5 gaps and remains incomplete. The supervisor supplied a passing full automated baseline at `main` / `d362c03`; browser repairs are an uncommitted overlay with safety-limited normal checks. Only evidenced software cases are accepted; no whole Gate C, production, hardware or owner acceptance is claimed.** See the [latest Gate B/C browser checkpoint](pos-source-refinement-gate-bc-20261008.md) and [Gate A report](pos-source-refinement-gate-a-20261007.md).

Post-Gate A review (7 October, integrated on `main`): quantity-only cart edits adopt a moved saved price for confirmation instead of a silent override; failed cart edits restore focus; the periods panel releases workspace busy state on unmount; stocktake device lines show their device reference; lots Load requires a still-listed item; party counts are scoped to the current status tab; CSV import accepts a final bare CR; phone device/bill sheets no longer reopen when a dropped record returns; partial purchase-bill CSV export states its loaded scope; warranty search keeps prior rows inert while debouncing; late Money refresh failures no longer appear on the next payment. Normal gate only (279 Rust, 823 frontend, 32 Python); live DB tests and browser acceptance were not rerun. Open owner decision: whether a validation rejection of an exact uncertain retry may release the Money lock (currently kept by design).

User requested a reusable plan for future Pi sessions: study the actual implementations in **Twenty, Meteroid and Midday**, then improve Khanect Kawave in bounded phases using Pi subagents. This document is the execution reference; [the previous refinement record](pos-refinement.md) remains historical evidence, not a fresh backlog.

- **15 phases**, grouped into three batches of five.
- **39 candidate improvements**, C01–C39. Candidates are investigation targets, not confirmed defects or promised features.
- **Scheduled integrated testing only after phases 5, 10 and 15.** This follows the user's final preference of testing every four to five phases, rather than after every phase.
- Regression tests are written alongside changes; routine execution is consolidated at batch gates. Narrow safety exceptions are defined below.
- Target: **30+ meaningful, evidence-backed improvements where real gaps exist**. Do not duplicate previous work, split one fix into artificial counts, or invent features to reach a number.
- This plan does not authorize deployment, production mutations, commits, cleanup, new business policy, or licence-incompatible code reuse.

### Copy into a new Pi session

> Read AGENTS.md, README.md and docs/refinement/pos-source-refinement-plan.md. Execute this plan using Pi subagents for source research, isolated implementation and independent review. Begin at the current progress board and the latest 8 October Gate B/C browser checkpoint, and revalidate the current branch, uncommitted overlay and previous evidence before editing. Use actual pinned Twenty, Meteroid and Midday source files, functions and tests, not screenshot-only inspiration. Preserve existing work, POS invariants and the Luma/cyan design. Proceed phase by phase; scheduled integrated test gates are after phases 5, 10 and 15. Do not rerun the full suite after every phase. Honour the documented safety exceptions and repository verification requirements. Keep this plan's progress, evidence and next action current. Stop at unresolved scope/licensing/security decisions or failed gates. Do not commit, deploy, open production registration, or clean up without approval.

## 1. Evidence, authority and baseline

Read before implementation:

1. [README](../../README.md), [product](../product.md), [architecture](../architecture.md), [API](../api.md), [policies](../policies.md).
2. [DESIGN.md](../../DESIGN.md), the affected workspace direction, `frontend/components.json`, and the installed shared primitive before UI edits.
3. [Development](../development.md), [CI verification](../ci-verification.md), [operations](../operations.md), [status](../status.md), [release status](../release.md).
4. [Previous refinement](pos-refinement.md), especially already-delivered features and acceptance limits.

### Planning-time local observation

- Branch: `feat/pos-refinement-20261004`.
- HEAD: `3f251ae5a77f7727bd4a182a96cb69b97eddaa8b`.
- **48 existing changed/untracked entries before adding this plan.** Preserve them; a clean HEAD checkout does not contain the integrated work.
- Prior corrected full gate passed on 5 October 2026: 279 Rust unit + 1 CLI, 254 integrations, 761 frontend tests / 107 files, 32 Python checks, both audits and normal checks. These are historical counts, not acceptance of future changes.
- Prior runtime evidence was under `/tmp/kawave-refinement-runtime.eJ7jba`. Temporary files may disappear. Never assume old PIDs, credentials, ports, containers or evidence are still available.
- One observed follow-up is Money draft loss when an open desktop sheet becomes a phone drawer. Reproduce on current source before repairing it.
- Documentation has dated statements that disagree about preview-only signup versus implemented managed account lifecycle. Resolve against current source and the exact release record; do not reimplement existing tenancy or treat a historical paragraph as current authority.

**Phase 1 must replace stale assumptions with a current inventory.** This branch's acceptance is not proof that its changes are deployed. The app's existing production deployment does not authorize changing it.

### Upstream repositories

| Repository | Source | Research targets, not assumed POS requirements |
| --- | --- | --- |
| Twenty | https://github.com/twentyhq/twenty | Record lists, query/filter state, selection, detail panels, field editing, imports, permissions and keyboard interaction |
| Meteroid | https://github.com/meteroid-oss/meteroid | Document/payment lifecycles, money-entry validation, status/action semantics, transactional review, failure recovery and exports |
| Midday | https://github.com/midday-ai/midday | Finance workflows, table/selection state, search, party/document context, downloadable artifacts and responsive task composition |

Historical reference commits recorded by the earlier task:

- Twenty: `85ac396369dbb37f83db7aa0d09804d65d129fec`.
- Meteroid: `c72f3f05715a122c70e14b51e42fecd111b57e87`.
- Midday: `51587319f26a0ffaa9dfccab1920373cb65689b7`.

These are provenance pointers, not claims that this plan freshly reviewed those codebases. Phase 1 retrieves actual source, verifies availability and pins the reviewed revisions. A newer revision needs an explicit reason and new evidence; do not silently research moving default branches.

Historical licence notes: Meteroid AGPL-3.0; Twenty mixed AGPL/MIT/Enterprise areas; Midday licence and commercial-use wording required reconciliation. **Verify the chosen revision and each relevant file/package.** Reading source does not establish permission to copy it. Prefer independent implementation of suitable behaviour; literal code/assets/dependency reuse needs a documented compatibility decision, attribution/notice requirements and owner approval where uncertain. Do not transplant proprietary or enterprise-only modules.

### Required source-to-source evidence

For each candidate, record:

| Field | Required evidence |
| --- | --- |
| Staff problem | Concrete task, affected role, failure or measurable friction |
| Upstream implementation | Repository, commit, exact path, symbol and permanent source link |
| Execution trace | Event → state transition → request/cache boundary → server authority/error path where relevant |
| Upstream tests | Exact test path/case, or explicitly absent; do not imply tests were run |
| Local comparison | Current Kawave path/symbol/test and reproduction; identify existing safeguards |
| Decision | Adapt independently / approved reuse / already satisfied / rejected / deferred |
| Delta | Smallest local change, affected consumers and invariant risks |
| Acceptance | Observable result, regression case, role/device states, scheduled gate |

One useful implementation trace beats a list of repository URLs. A billing or CRM pattern does not override POS posting rules. No candidate enters a writer lane with only a screenshot, a generic recommendation or an unverified scout claim.

## 2. Phase map

Paths below are starting points, not ownership grants. `F/` means `frontend/src/`; `B/` means `backend/src/`. Phase 1 confirms paths against current source. Each phase's source references must be attached before implementation.

### Batch A — source baseline and shared task reliability

#### Phase 1 — recover context and inspect the three actual codebases

**Goal:** create a reliable comparison before writing product code.

- Parent inventories current Git state, worktrees, runtime ownership and previous acceptance artifacts. Save a manifest and recovery patch/copies without staging or resetting existing work.
- Three read-only scouts inspect separate upstream repositories at pinned commits. Each traces at least two relevant implementation chains, including caller/state ownership and failure handling, and reports file-level licences.
- A local comparison scout/parent maps those patterns to current Kawave components, API contracts and tests. Deduplicate all 39 candidates against the prior 31 integrated improvements.
- Resolve historical documentation discrepancies. Record current local versus deployed source separately.
- Produce a source evidence index, candidate dispositions, dependency/ownership map and explicit acceptance cases. Prioritize confirmed user harm over cosmetic parity.

**Exit:** all three sources are represented by real code evidence; batch-A candidates have confirmed local gaps or explicit no-change dispositions. No new baseline full run solely because a session restarted when valid matching evidence exists.

#### Phase 2 — resilient drafts and responsive task containers

**Candidates:**
- **C01:** prevent confirmed draft loss when a task crosses the desktop/phone presentation breakpoint.
- **C02:** preserve step, selected identity and intended focus through nested edit/close/Back transitions where current behaviour fails.
- **C03:** close dirty/pending dismissal gaps without allowing uncertain posting to disappear or silently retry with a new key.

**Upstream lens:** Twenty/Midday panel and form state ownership; Meteroid pending transaction handling.

**Local start:** `F/components/form-sheet.tsx`, `step-flow.tsx`, `read-only-detail-drawer.tsx`, `F/features/money/money-form.tsx`, `F/features/sell/sale-workspace-provider.tsx`.

**Boundary:** in-memory ownership only unless persistence is separately approved. Never retain drafts across business/session changes, store passwords/tokens in drafts, or add persistent carts as a convenience fix.

**Exit proof to schedule:** resize/rotate retains the same unposted task; Back/Cancel restore intended state; business switch clears it; pending post cannot be duplicated. Cover multiple consumers before accepting a shared-container change.

#### Phase 3 — search, selectors and query identity

**Candidates:**
- **C04:** fix confirmed search/filter context loss on affected routes or Back navigation; keep unsupported filters out of URL state.
- **C05:** eliminate selected-record loss or stale replacement during filtered/paged picker refreshes beyond already-fixed warranty/lots/till cases.
- **C06:** prevent filter/scanner keyboard actions from accidentally submitting transactions; distinguish browse Enter from explicit task submission.

**Upstream lens:** Twenty query/filter models and Midday search/selection state.

**Local start:** `F/components/search-field.tsx`, `app-select.tsx`, `F/lib/query-keys.ts`, `session-runtime.ts`, affected Catalog/Devices/Parties/Warranty callers.

**Boundary:** backend owns complete search/paging. Do not simulate full results by filtering a capped client page or persist sensitive search terms unnecessarily.

**Exit proof to schedule:** no identity swap during refresh; clear and Back have documented semantics; no filter keystroke posts; business-scoped keys remain isolated.

#### Phase 4 — record lists, context and safe row actions

**Candidates:**
- **C07:** preserve correct selected identity and detail context across refresh, archive, paging and record disappearance.
- **C08:** repair proven row/action/keyboard conflicts and expose accessible context for icon-only actions.
- **C09:** improve dense phone/narrow-panel records where essential identity or amounts are clipped, while keeping exact values available.

**Upstream lens:** Twenty record-list/detail interactions and Midday row/selection separation.

**Local start:** `F/components/records-table.tsx`, `read-only-detail-drawer.tsx`, `F/features/sales/invoice-browser.tsx`, `F/features/purchases/purchase-bill-browser.tsx`, directory/register consumers.

**Boundary:** no new bulk financial posting or bulk deletion. Do not copy a CRM table architecture or add table props with no actual consumer.

**Exit proof to schedule:** selected record never silently becomes another; row actions do not open/submit the wrong task; desktop and 390px present usable identity/action/amount access without page overflow.

#### Phase 5 — coherent validation, recovery and asynchronous feedback + Gate A

**Candidates:**
- **C10:** repair remaining error association/announcement gaps in affected forms without duplicating existing return/tender validation.
- **C11:** retain editable values after server rejection and expose actionable retry/cancel states; distinguish rejection from unknown post outcome.
- **C12:** give actionable prerequisite/permission/loading explanations where users otherwise face a dead end.

**Upstream lens:** Meteroid mutation states, Twenty field/error composition and Midday failure recovery.

**Local start:** `F/components/query-state.tsx`, `check-form.tsx`, `form-utils.ts`, `step-flow.tsx`, `F/lib/use-business-mutation.ts`, affected leaf forms.

**Boundary:** `role=alert` with retained keyboard focus is not automatically a focus trap. Do not force focus movement or weaken idempotency without a reproduced need.

**Exit:** independent review complete; run **Gate A once** over the integrated phases 1–5. Phase 6 is blocked until Gate A passes or the owner explicitly changes scope.

### Batch B — counter, purchasing and stock workflows

#### Phase 6 — sale counter and cart-to-post clarity

**Candidates:**
- **C13:** improve proven keyboard/scanner-to-item-entry friction while preserving exact SKU/device identity and leading zeros.
- **C14:** make stale price/stock/promotion refreshes understandable while preserving explicit override confirmation and remaining draft edits.
- **C15:** close gaps between payment review, uncertain response recovery and the final authoritative receipt, preventing accidental reposts.

**Upstream lens:** Meteroid document/payment state separation and Midday line-item/review interaction; neither is a POS scanner specification.

**Local start:** `F/features/sell/sell-workspace.tsx`, cart components, `F/components/settlement-fields.tsx`, `F/lib/settlement.ts`, `B/domain/sale.rs` and posting handlers only when required by a proved defect.

**Exit proof to schedule:** exact line quantity/price/discount survives editing; no unconfirmed override; retry retains the valid key; posted response/document, not optimistic UI, establishes success. Do not recount the already-shipped quantity/price editor as new work.

#### Phase 7 — sales work, fulfillment and source-document context

**Candidates:**
- **C16:** improve current draft/accepted/partially fulfilled/cancelled state-action clarity where staff cannot identify the next valid action.
- **C17:** improve line-level remaining-fulfillment and explicit-reservation explanations without recomputing frozen accepted prices.
- **C18:** repair originating/linked document navigation gaps using human-readable identities and preserved return context.

**Upstream lens:** Meteroid lifecycle/action models; Twenty related-record navigation.

**Local start:** `F/features/sales/sales-planning-workspace.tsx`, `sales-planning-browser.tsx`, `F/components/document-detail.tsx`, `B/domain/sales_work.rs`, `fulfillment.rs`.

**Exit proof to schedule:** permitted next action matches server state; partial fulfillment does not reopen consumed demand; origin/back links target the correct posted or draft record.

#### Phase 8 — purchasing, receiving and intake recovery

**Candidates:**
- **C19:** reduce proven line/identifier-entry correction friction in direct and partial-order receiving without changing identifier validation.
- **C20:** preserve purchase/receiving drafts through catalog refresh and supplier/item correction where an actual loss occurs.
- **C21:** clarify ordered/received/remaining quantities and prerequisite failures before posting; retain exact pack and cost facts.

**Upstream lens:** Twenty editable relation/line controls and Meteroid draft/review boundaries, translated to inventory intake rather than billing semantics.

**Local start:** `F/features/purchases/purchases-workspace.tsx`, `purchase-orders-workspace.tsx`, `purchase-order-browser.tsx`, related intake controls and API contracts.

**Exit proof to schedule:** partial receipt consumes only selected demand; duplicate/invalid devices stay blocked; rejected receive keeps editable data; refreshed catalog choices do not silently replace an item. Existing dual-IMEI camera/copy/paste functionality is baseline, not a new feature.

#### Phase 9 — returns, warranty and provenance

**Candidates:**
- **C22:** improve remaining-return explanation and original-document context where existing guards do not explain consumed eligibility.
- **C23:** clarify frozen quantity/discount/refund entitlement and inspection/quarantine outcomes without altering calculations or refund policy.
- **C24:** improve warranty coverage/claim context, selection recovery or paging states only beyond already-fixed coverage search and retained selection.

**Upstream lens:** Twenty relationship/detail context and Meteroid adjustments/history/error handling.

**Local start:** `F/features/sales/sales-workspace.tsx`, supplier-return portions of Purchases, `F/features/warranty/warranty-workspace.tsx`, `F/lib/return-preview.ts`, `sale-return.ts`.

**Boundary:** prior-return loading/retry already exists. An added history display needs evidence of a real staff need and usable contract, not merely a missing widget. No invented warranty entitlement or generic reversal.

**Exit proof to schedule:** partial returns never exceed eligibility; exact final cents remain correct; selected original/warranty identity survives recoverable failures; costs stay permission-gated.

#### Phase 10 — inventory operation clarity + Gate B

**Candidates:**
- **C25:** explain stale stocktake preview/rebase/recount requirements and preserve legitimate count edits where current recovery is deficient.
- **C26:** improve transfer draft/dispatch/partial receipt/remainder state guidance and next-action visibility without authorizing new reversals.
- **C27:** clarify lot/expiry/quarantine/legacy attribution context and loaded-versus-drafted identity where staff could act on the wrong item.

**Upstream lens:** Twenty state/action organisation and Midday filter/selection feedback. Financial and physical stock rules come from Kawave, not upstream products.

**Local start:** `F/features/inventory/stocktakes-workspace.tsx`, `stocktake-browser.tsx`, `transfers-workspace.tsx`, `lots-workspace.tsx`, `adjustments-workspace.tsx`.

**Exit:** reviewed improvements preserve established locks, valuation and permissions; run **Gate B once** over integrated work through phase 10. Do not count existing stocktake filters or lots search again.

### Batch C — finance, administration and production-readiness evidence

#### Phase 11 — parties, payment allocation and tills

**Candidates:**
- **C28:** clarify customer-versus-supplier account context and source-linked open balances without netting AR and AP.
- **C29:** improve allocation review/correction and remaining-credit/deposit explanation beyond the existing field/cap validation.
- **C30:** repair confirmed till-selection/lifecycle/reconciliation UX gaps while preserving explicit multi-session choice and recorded attribution.

**Upstream lens:** Midday finance/party interactions and Meteroid money/document reconciliation.

**Local start:** `F/features/parties/parties-workspace.tsx`, `F/features/money/money-form.tsx`, `money-workspace.tsx`, `F/components/settlement-fields.tsx`, `F/lib/money.ts`.

**Exit proof to schedule:** customer/supplier balances stay separate; allocation review uses exact money and named documents; session refresh never assigns another till; pending/rejected flows preserve valid draft and key.

#### Phase 12 — accounting, reports and reliable artifacts

**Candidates:**
- **C31:** improve journal/period prerequisites and correction/navigation clarity where staff lacks an actionable explanation.
- **C32:** fix remaining draft/applied report-scope, paging, empty/error or link issues demonstrated on current code; no duplicate of completed export-scope copy.
- **C33:** improve actual CSV/PDF/print/download failure recovery, truthful artifact identity and role-safe content beyond existing UTF-8 packaging.

**Upstream lens:** Meteroid document lifecycle/artifact paths and Midday reporting/export implementation.

**Local start:** `F/features/accounting/accounting-workspace.tsx`, `accounting-periods.tsx`, `F/features/reports/`, `F/components/document-detail.tsx`, `F/features/documents/`, relevant report/render handlers.

**Exit proof to schedule:** exports match applied scope and exact recorded values; cancelled/failed downloads never claim success; customer copies do not leak costs; period actions preserve rejection/pending protections. Browser PDF rendering does not certify physical printing.

#### Phase 13 — account lifecycle, settings and team workflows

**Candidates:**
- **C34:** repair evidenced login/invite/reset/expired-link recovery and announcement problems while preserving server lifecycle gates.
- **C35:** improve settings/team permission explanations, conflict recovery and unsaved-form behaviour where actual gaps exist.
- **C36:** remove ambiguous business-context transitions in UI and verify queries/drafts are fenced on session/business changes.

**Upstream lens:** Twenty permissions/settings composition and Midday account/team workflows, adapted to Kawave's implemented managed identities.

**Local start:** `F/features/auth/`, `F/features/settings/settings-business-team.tsx`, `settings-workspace.tsx`, `F/lib/session-runtime.ts`, auth/session boundaries.

**Boundary:** source review does not grant authority to enable registration/mail, create production users, broaden permissions or copy an upstream tenancy architecture. Use disposable identities only.

**Exit proof to schedule:** roles see only permitted actions/data; denied/expired states recover safely; no credential/token logging or persistence; switching business cannot reuse previous business cache/draft authority.

#### Phase 14 — measured accessibility, performance and readiness gaps

**Candidates:**
- **C37:** repair remaining demonstrated keyboard/focus/short-viewport/RTL/reduced-motion problems across changed consumers using shared variants when appropriate.
- **C38:** remove measured request/render/large-list bottlenecks without speculative virtualization, indexes or dependency replacement.
- **C39:** turn readiness/recovery gaps into actionable, truthful operator guidance with real state and evidence, not automatic production certification.

**Upstream lens:** relevant measured Twenty/Midday interaction/loading techniques and Meteroid operational failure handling; external product maturity is not proof of Kawave readiness.

**Local start:** affected shared primitives, `F/components/app-shell.tsx`, `F/features/settings/settings-readiness.tsx`, query consumers, `docs/operations.md` and `docs/release.md`.

**Exit proof to schedule:** record before/after measurements for performance claims; improve specific accessibility failures, not token cosmetics; publish prerequisite/runbook gaps. Any production monitoring/provider configuration or backup policy change requires separate owner approval.

#### Phase 15 — final acceptance, evidence and handoff + Gate C

**No artificial feature count for testing or documentation.**

- Freeze the implementation snapshot and inspect all candidate dispositions and reviewed deltas.
- Run **Gate C once** and the linked business rehearsal below. Confirm every new/renamed ignored test appears exactly once in CI inventory.
- Fresh reviewer checks actual final diffs, review repairs, residual risks and claim accuracy. Parent owns final verdict.
- Publish implemented versus already-satisfied/rejected/deferred/blocked counts, exact commands, environment, source hashes, test counts, browser evidence and remaining production prerequisites.
- Update relevant product/design/API/operations documents only where actual behaviour or procedures changed. Preserve dated failed-run evidence.
- Stop before staging, committing, deployment, production registration/provider changes or worktree/container cleanup unless separately authorized.

**Exit:** software acceptance verdict and next-owner handoff, not an unqualified claim of production/hardware/statutory approval.

## 3. Testing cadence and gate contract

### Normal cadence

| Gate | When | Scope | Blocks |
| --- | --- | --- | --- |
| A | After phase 5 | Integrated shared foundations and all affected consumers | Phase 6 |
| B | After phase 10 | Commerce/inventory batch plus regression of shared foundations | Phase 11 |
| C | Phase 15 | Final complete snapshot, linked workflow and release-readiness evidence | Completion claim |

At each scheduled gate:

1. Stop writers and resolve independent-review blockers. Record HEAD, branch, dirty overlay manifest and exact integrated paths. A SHA alone is insufficient for an uncommitted working tree.
2. Preflight Docker, the configured regular Chrome executable and ownership of any existing verifier/runtime. Preflight is not a second test suite. Do not rerun a prior completed gate just to start a session.
3. Run **one** `./scripts/verify-local.sh full` from the parent-controlled integration workspace. These batches intentionally touch shared/financial/auth surfaces, so use the full gate rather than guessing a narrow lane. Full mode has no comparison base.
4. Where integration inventory changed, run `python3 scripts/ci-shards.py prepare --artifact-dir <owned-evidence-dir>/compiled` to prove exact manifest membership. This compiles/enumerates; it is not another full live-test execution.
5. Batch browser acceptance on the owned disposable runtime: desktop 1440×1000, phone 390×844, relevant short-phone/tablet breakpoint, keyboard, light/dark and affected RTL states. Test state/requests/saved results, not screenshots alone. No requirement to photograph every possible combination when a shared verified invariant applies.
6. Capture artifact paths, verifiable downloads/screenshots, exact counts, failures/skips and source identity. Run at most one visual defect-discovery pass and one confirmation pass per affected surface; fix the found batch together, not an open-ended polish loop.
7. Record gate verdict. `reviewed-awaiting-gate` becomes `accepted` only when required evidence passes. A failed or incomplete gate blocks the next batch.

Use the renderer/environment and isolated runtime procedures in [development](../development.md), not copied stale process IDs. Existing test variables are `KHANECT_DOCUMENT_RENDERER_EXECUTABLE` and optional `KHANECT_DOCUMENT_PDF_EVIDENCE_DIR`. Do not add production environment variables as a side effect of a test setup.

### What happens between gates

- Writers inspect source, implement bounded changes and author/update regression tests. Review actual diffs and interface contracts; do not label unexecuted tests as passing.
- No default full-suite run per phase, per worker, per review or per file. One parent-controlled gate covers the integrated batch.
- A narrow reproduction is allowed when necessary to establish a defect, resolve a disputed behaviour, protect an auth/financial/stock invariant, or diagnose a gate failure. Record **why**, exact command, source snapshot and result. It does not replace the scheduled integrated gate.
- Repository-required verification at a session/task handoff still applies. If ending an implementation session mid-batch requires normal/focused checks under AGENTS.md, run the required checks once and record them as an unscheduled handoff check, not an extra completed phase or a full acceptance claim. Planning-only progress is not implementation acceptance.
- If a changed interface makes further dependent work unsafe, stop and repair/verify that seam rather than accumulating knowingly broken phases. The batching preference is not permission to defer a security or data-integrity failure.

### Failure and long-run protocol

- One local Cargo/Docker integration owner; serialize heavy gates. A configured CI shard does not permit local parallel Docker suites.
- Save command, wrapper/child PID, start time, cwd, source manifest, output log and final exit receipt **before** waiting. Reuse the existing run after reconnect/compaction.
- Prefer native async completion notifications or an exact-process event monitor; no sleep/poll loops, duplicate verifier launches, or silent CLI fallback when Pi infrastructure fails.
- Elapsed time or a long-running bash warning is not failure. Inspect exact process and recent output before intervention.
- On failure: classify code/test/infrastructure, preserve the log, reproduce narrowly, make one bounded repair, obtain appropriate review, then run only the required confirmation. A full rerun needs a recorded reason; never retry on a timer or to seek a lucky pass.
- Two unsuccessful repair/confirmation rounds on the same cause trigger a stop and owner decision. Do not weaken assertions, skip cases or globally raise timeouts to obtain green.
- Source changes during a gate invalidate acceptance for changed paths. Freeze again before the required gate; distinguish evidence-only post-gate documentation from implementation changes.

### Required browser/business cases across the three gates

**Gate A:** breakpoint draft retention, nested dialogs, Back/Cancel, selected-record disappearance, no-match/clear, keyboard submit boundaries, pending/rejected actions and business-switch clearing. Include representative consumers of every changed shared primitive.

**Gate B:** disposable purchase → quantity and dual-identifier device intake → sale/cart adjustment → permitted tender/credit review → posted document readback → partial return and remaining eligibility. Also exercise partial receiving, accepted-order fulfillment, stocktake stale/rebase and transfer partial receipt where changed. Verify document/journal/stock/subledger invariants through existing authoritative APIs/tests, not displayed totals alone.

**Gate C:** customer/supplier account separation, allocation cents/open caps, multiple eligible till choices, report draft-versus-applied scope, actual CSV/PDF downloads, auth/team role matrix, expired capabilities and two-business isolation of affected flows. Run a clean-business rehearsal from [operations](../operations.md) with fictional data. Protected or production data must never serve as fixtures. If a capability cannot safely be exercised, explicitly mark the acceptance gap; do not fabricate a pass.

The final production-readiness report separates **code**, **automated verification**, **browser workflow**, **operations/security**, **physical hardware**, and **owner/accountant/legal approval**. Required external hardware/provider/accountant work is an owner decision, not a hidden promise inside these 15 phases.

## 4. Pi subagent execution contract

### Roles and routing

- **Parent/integrator:** owns user intent, this plan, candidate dispositions, interfaces, source snapshots, root integration, runtime/gate coordination and final acceptance.
- **Source scouts:** read-only upstream/local tracing. Separate repository responsibilities; no duplicate broad audits. Reuse retained evidence unless the chosen source revision changed.
- **Workers:** one bounded seam with an exclusive file list, an isolated worktree and the exact reviewed overlay. No shared-cwd concurrent writers, staging, commits, dependency churn or child spawning.
- **Independent reviewers:** fresh context, read-only review of actual owned diff and acceptance contract; financial/auth/shared changes get appropriate cross-layer review. Reviewer verdict is not proof that tests ran.
- **Gate executor/monitor:** at most one active parent-controlled verifier. A monitor observes that exact run; it does not launch another suite.

Discover executable agents/capabilities through Pi before launch. Use one top-level async workflow for an authorized multi-step/fan-out wave, bounded to the active batch, not all 15 phases. Read the installed pi-subagents skill/workflow guide before composing advanced orchestration. Use named run keys, human-readable labels and managed output bindings; retain actual output references.

### Ownership and dependency rules

- Phase 1 precedes all implementation. Phases 2–5 establish shared contracts before dependent feature work. Gates A and B are hard dependency barriers.
- Sequence phases within each batch by default. Parallelize only independently owned seams after explicit overlap analysis. Phase numbers are milestones, not an invitation to launch 15 writers.
- Shared `FormSheet`, `StepFlow`, `AppSelect`, query/session helpers and settlement components have one writer at a time. Other workers consume the reviewed version or wait.
- Root has existing uncommitted work. Never allocate a clean worktree at HEAD and assume the overlay followed it. Use the supported clean-source worktree flow or a parent-created isolated baseline plus a verified overlay; record preimage/postimage hashes. Do not commit solely to obtain a worktree.
- Parent integrates only approved owned deltas after preimage checks. If a target changed concurrently, stop and reconcile rather than copying an entire worker tree over root.
- Authoring regression tests is part of the writer deliverable; scheduled execution remains parent-controlled. Reviewers must not independently launch duplicate gates.
- Reject false positives and optional redesign suggestions that lack a gap or violate scope. A real blocker found outside the phase is recorded and escalated, not silently added to a worker's authority.

### Child task template

```text
Phase / candidate IDs:
Objective and staff problem:
Repository / cwd / branch / reviewed HEAD + overlay manifest:
Read: AGENTS.md, README.md, docs/refinement/pos-source-refinement-plan.md, relevant local docs.
Pinned upstream evidence: repository, commit, exact paths/symbols/tests, licence disposition.
Local evidence: paths/symbols, current behaviour, reproduction and existing safeguards.
Exclusive owned files / forbidden paths:
Shared interfaces and dependencies:
Invariants: exact decimals, immutable posting, roles, tenant/session fencing, design preset.
Deliverable: minimal owned diff + regression cases + evidence-based handoff.
Testing: author cases now; scheduled Gate A/B/C executes integrated suite.
Any approved narrow test exception and reason:
Stop/ask: missing authority, licence uncertainty, new financial policy, ownership conflict,
           infrastructure failure, production/private-data requirement.
Output: managed report reference, changed paths, diff/hash evidence, risks and next action.
No staging, commits, deployment, cleanup, unrelated dependency changes or child spawning.
```

## 5. Progress, evidence and resumption

### Phase board

Use statuses: `not-started`, `researching`, `ready`, `implementing`, `reviewed-awaiting-gate` (Batch B: `implemented, reviewed, awaiting Gate B`; Batch C phases 11–14: `implemented, reviewed, awaiting Gate C`; Phase 15: `readiness report delivered; awaiting Gate C`), `accepted`, `blocked`, `no-change-needed`. Do not use `complete` for code waiting on its gate.

| Phase | Topic | Candidate IDs | Status | Gate / evidence |
| --- | --- | --- | --- | --- |
| 01 | Baseline and actual upstream source research | — | accepted | Corrected evidence readiness review READY (`d52f6c47…`); research only, no new gate |
| 02 | Draft/container reliability | C01–C03 | accepted | Gate A: full Money task retained at entry/payment/review/pending across presentation changes; C01/C03 count once. |
| 03 | Search/selection identity | C04–C06 | accepted | Gate A: explicit selected identity retained on missing results; C05/C07 count once; C04 deferred and C06 bounded no-change. |
| 04 | Lists/details/actions | C07–C09 | accepted | Gate A: unavailable expanded bill recovery/focus, phone full identifiers and dark/RTL containment; C08 bounded no-change. |
| 05 | Validation/recovery + Gate A | C10–C12 | accepted | Gate A: 279+1 Rust, 815 frontend/107 files, 32 Python, matching 254 DB/PDF tests, both audits and browser acceptance; source-map-js1.2.2 integrated. See dated report for composed checks and failures. |
| 06 | Sale counter/cart/posting | C13–C15 | accepted, bounded software | B02–B04 passed scanner/cart, definite correction and uncertain retry; physical scanner remains separate. |
| 07 | Sales work/fulfillment | C16–C18 | accepted, bounded software | B08 accepted-order partial fulfillment and unit prerequisites passed; deferred candidate scope remains unchanged. |
| 08 | Purchasing/receiving | C19–C21 | accepted, bounded software | B01/B07 passed dual-identifier intake and partial receiving with authoritative stock/journal readbacks. |
| 09 | Returns/warranty | C22–C24 | accepted, bounded software | B05/B06 passed partial eligibility, immutable identity and preview recovery; physical/provider scope separate. |
| 10 | Inventory operations + Gate B | C25–C27 | accepted, bounded software | B09–B11 passed stale/rebase, Posted/read-only confirmation, partial transfer and loaded Lots identity. Gate B: 11 pass / 1 hardware gap. |
| 11 | Parties/payments/tills | C28–C30 | implemented; partial browser acceptance | C01–C03/C05 passed accounts, cents/caps and till recovery. C04 multiple-till fixture gap; C18 backend guidance unconfirmed. |
| 12 | Accounting/reports/artifacts | C31–C33 | implemented; partial browser acceptance | C06/C07 passed applied-scope CSV and journal readback. C08 actual PDF gap: renderer unavailable. |
| 13 | Auth/settings/team | C34–C36 | implemented; partial browser acceptance | C09/C10/C17 passed legacy roles, session revocation and repeated creation. C11/C12/C15 managed fixtures missing; C16 logout still fails. |
| 14 | Accessibility/performance/readiness | C37–C39 | implemented; partial browser acceptance | Readiness wording and linked rehearsal/sample keyboard/responsive states passed; C38 performance remains deferred, not measured. |
| 15 | Final gate and handoff | — | readiness report delivered; Gate C incomplete | 8 October: C has 11 pass / 2 fail / 5 gaps. Residual logout, API rebuild and provider/managed fixtures require follow-up; human approvals separate. |

### Candidate ledger template

Keep one entry per candidate in this file or a linked phase evidence file. Do not duplicate content across many competing plans.

```text
ID / phase / title:
Disposition: proposed | confirmed | already-satisfied | rejected | deferred | blocked
Reason and priority:
Upstream source evidence and licence decision:
Local baseline evidence and reproduction:
Approved scope / owned paths / dependent consumers:
Worker run / reviewer run / durable output references:
Integrated diff / preimage and postimage hashes:
Regression tests authored / commands actually executed:
Scheduled gate / browser cases / actual result:
Residual risk / next action:
```

Completed count includes only independently reviewed, integrated and gate-accepted improvements with distinct staff value. Tests, documentation-only bookkeeping, already-satisfied features and repeated fixes to the same defect do not inflate it. If fewer than 30 genuine gaps remain, report that result and ask before expanding product scope.

### Gate receipt template

```text
Gate A/B/C / UTC start and finish / verdict:
Repo / branch / HEAD / overlay manifest:
Commands / runner platform / existing environment variables:
Exact verifier process identity / log / final exit receipt:
Unit / integration / frontend / Python totals:
Audits / format / types / lint / design / build:
CI inventory coverage, when applicable:
Browser fixtures / roles / viewports / artifacts / saved-state readback:
Failures / narrow reproductions / repairs / skipped checks:
Source hash comparison / post-gate changes:
Reviewer verdict and limits:
Next unlocked phase or blocking owner decision:
```

### New-session recovery checklist

1. Read this plan, current docs and the latest gate receipt. Check current worktree state; do not rely only on conversation summaries.
2. Find the first unfinished phase and its dependencies. Reuse accepted work and source references; do not restart phase 1 unnecessarily.
3. Inspect known active Pi run IDs and verifier process/receipt before launching anything. Native attention notices alone are not deadlock evidence.
4. Confirm isolated runtime ownership and available evidence. Old `/tmp` paths are hints, not permission to stop services or reuse databases.
5. Restore the lane board and exact file ownership. Give every child the phase/candidate IDs, evidence paths, acceptance contract and output binding.
6. Continue the current batch; do not execute the next gate early without a recorded exception. Stop at failed gates or decisions needing owner authority.
7. Before yielding, update phase status, active run IDs, integration state, tests actually run, blockers and the next concrete action.

### Latest checkpoint — Gate B/C browser, 8 October 2026

[Browser report and case results](pos-source-refinement-gate-bc-20261008.md): Gate B **11 pass / 0 fail / 1 gap**; Gate C **11 pass / 2 fail / 5 gaps**. Five frontend defects confirmed repaired in one affected confirmation pass; logout still fails on a retired session request. The till conflict message has a source/unit repair but the supervisor's API binary needs rebuilding. CSV files and 85 exact API invariants passed; actual PDF, managed expiry/tenant/Team fixtures and multi-till eligibility remain explicit gaps. Hardware and human approvals are separate.

Safety-limited normal checks passed 274 Rust units + 1 CLI, 1,034 frontend/108 files and 32 Python; nine unapproved-port cases filtered, 253 ignored, integrations/audits not rerun. See the report for exact commands and the uncommitted 24-file overlay manifest under `/tmp/kawave-gate-bc-browser/`. This checkpoint supersedes older browser-pending statements below; Gate C is not accepted and no further batch is unlocked by its partial result.

### Historical handoff — Batch C, 7 October 2026

- Starting clean `main` at `761dd22ec7b4b22a071457154553578ec59c0a6f`; phases 1–10 retained. Batch C remains uncommitted/unstaged; no branch/worktree or application/database startup. Owner instruction directed continuous Phases 6–15, authorizing Batch C to proceed on **Gate B automated evidence only**. Disjoint shared-checkout agents were authorized; full Gate C/Docker/browser and commit/push were reserved for the supervisor.
- Phases 11–14: **implemented, reviewed, awaiting Gate C**; Phase 15: **readiness report delivered; awaiting Gate C**. Six adapted candidates C30/C31/C32/C34/C35/C39; five bounded already satisfied C28/C29/C33/C36/C37; C38 deferred. Rejected speculative residual-credit/cosmetic proposals do not count as new improvements; performance remains deferred without measurement.
- Prior handoff results (7 October 2026): 168 frontend tests across 8 files, 95 new cases; two new Rust units passed. Existing ignored readiness DB case strengthened/compiled, unexecuted. Per-phase independent reviews PASS. Root normal gate failed (272 passed/9 failed/254 ignored) on unchanged sandbox binds; separate final frontend 991/108, CLI 1 and Python 32 passed. Fresh final claim review and exact receipts are recorded in [Batch C evidence](pos-source-refinement-evidence.md#batch-c--7-october-2026).
- Evidence root `/tmp/kawave-batch-c-20261007/` holds baseline, actual patches/hashes, author/review reports and exact test receipts. Fresh upstream fetches unavailable because GitHub is blocked; no copied code, dependency/environment/migration change.
- Next: supervisor reviews integrated diff and runs full Gate C, both audits, all 254 real DB/PDF checks and linked-workflow browser/readback. **Gate B and Gate C browser acceptance remain open** despite the baseline's completed automated checkpoint. Period guards, broader BusinessProfile uncertainty, late CSV error scope, earlier planning child recovery/C18 and unmeasured performance remain bounded decisions. Hardware/provider/owner/accountant/legal approval is separate; no production acceptance claimed.

- Supervisor correction (8 October 2026): six review fixes addressed; affected frontend tests **293 passed / 7 files**, Accounting rerun **41 passed / 1 file** after a test-only lint repair. Formatting, `tsc -b`, zero-warning lint and design lint passed. Rust/socket/root/full/browser checks were not rerun; exact commands and receipts are in the evidence ledger.

### Historical handoff chronology (superseded by checkpoints)

- Full-plan execution authorized through the structured next-step decision on 5 October 2026. **Phase 1 research accepted; Phase 2 reviewed six-file delta integrated after preimage/index checks, awaiting Gate A. No gate-accepted new improvement or Gate A/B/C result yet.**
- Current local branch: `feat/pos-refinement-20261004`; HEAD: `3f251ae5a77f7727bd4a182a96cb69b97eddaa8b`. Preserved 49 changed/untracked overlay files before execution bookkeeping; index untouched.
- Recovery/evidence root: `/var/folders/x7/9mg5rs6x1bqg971bch0m8fhm0000gn/T/kawave-source-refinement-s7s6z0i3`. `baseline-manifest.json` records SHA-256 preimages; `tracked-overlay.patch`, `overlay-files/`, `status-before.z` and `worktrees-before.txt` preserve the existing overlay. This temporary evidence must be checked for availability on resume.
- Completed research workflow: `467e144f-bd31-4694-bc1f-ae2ce9c05616`; mission: `da756372-1dc0-46be-bf0d-1134371af969`. All four scouts and fresh evidence reviewer completed. Original review blocked unsafe/inaccurate dispositions; original reports are preserved. Parent accepted and corrected all four findings in [execution evidence](pos-source-refinement-evidence.md).
- Corrected-readiness workflow `f1ff77ec-10a5-4177-a004-259d325cea35` completed; fresh reviewer `d52f6c47-32aa-4459-9eba-5cfebd276a5c` returned **READY**, no findings. Parent accepts Phase-1 research only. C01/C03 are one full task-lifecycle fix; C11 remaining Money outcome guidance is Phase 5; C15 must not recount it.
- Initial Phase-2 workflow `4197be6e-f335-4cf2-ac56-e7f9a5d0e5cd` completed. Writer `2a2556ea…` changed six owned files; fresh reviewer `bb67e400…` returned **BLOCK** for missing real responsive, deferred-rejection and Money session-generation regressions. Ownership design is source-review coherent, but no delta integrated. Parent independently hashed all 901 baseline files: exactly six owned changes, no new/missing/staged paths; root seam preimages still match. Source-only artifacts: `phase2-parent-incremental-scope.json` and `phase2-parent-incremental.patch`.
- Repair-1 workflow `8765c542-2ea6-43c5-a411-9c68097742b1` completed; fresh review `31685ad4…` returned **BLOCK** because three coverage requirements were only partly resolved. No source delta integrated. Narrow parent financial-safety reproduction was recorded: first attempt ran zero tests because linked `node_modules` was rejected; owned link was preserved and frozen offline dependencies provisioned. Same source then ran six new responsive/session tests: **1 passed, 5 failed, 13 other cases skipped**, exit 1, no source hash changes. Logs/receipts: `phase2-safety-repro{,-installed}{.log,-receipt.json}`; dependency setup has its own receipt. This is not Gate A and does not establish the broader suite.
- Final repair workflow `75fb0534-3776-476c-b4f7-13d84864d483` completed: writer `62f13405-5377-404b-9ff3-3b00ff7f119e`, fresh reviewer `8231d24f-c972-4984-a00e-8fd772260965`. Verdict **BLOCK**: real responsive rejection resolved in authored source; full-command equality and actual retired Money callback/fresh-draft coverage incomplete, with a new sole-till reset assertion contradicting automatic selection. Source ownership approval stands. Budget exhausted and execution stopped for owner choice; owner subsequently explicitly authorized one extra targeted round. Prior BLOCK remains recorded, not waived.
- Parent final attestation `phase2-parent-repair2-final-scope.json` and `.patch` independently checked 901 baseline files: exactly six owned changes, zero new/missing/staged paths, eight root preimages unchanged; worker post hashes match. Corrected worker metadata: its twelve purported new paths are inherited untracked overlay, and its UTC copied baseline time. No root product integration. Latest tests unexecuted; prior failed narrow run is not current validation. Worktree/artifacts preserved, no cleanup/commits.
- Writer owns MoneyForm/MoneyWorkspace and their tests, with a controlled StepFlow seam only for an actual Money consumer. FormSheet/UI primitives, HTTP/session/idempotency helpers, backend/dependencies/docs and root are not writer-owned. Regression cases are authored now; scheduled parent Gate A executes integrated work after Phase 5.
- Owner-authorized extra workflow `cf106b2d-7bf2-4a7f-adb1-248fc6eebb49` completed: writer `e9c94ba4-d4e4-40ea-b25a-394579f8c003`, fresh reviewer `7afe699c-6f97-46e2-8f40-8b00d3fa75dd`. **BLOCK** again: whole-command/actual-callback/till fixes accepted in authored source; rejection race now queries unmounted date control, pre-replacement period/allocation reset evidence still absent, rejection callback lacks all-fetch freeze and fresh-key inequality. No production defect found; no confirmation run. Worker completeness claims exceed source in these remaining areas.
- Parent `phase2-parent-repair3-final-scope.json`/`.patch` independently verified 901 files: six original owned changes, only `money-workspace.test.tsx` changed since repair2, zero new/missing/staged paths, eight root preimages unchanged, worker hashes match. No integration; latest tests unexecuted; prior failed run is not latest validation.
- Repair3 stopped; owner explicitly selected **Parent targeted repair**, authorizing native parent test-only work in isolated lane, narrow safety execution, then fresh review. Only Money workspace test changed versus repair3; runtime hashes frozen. Parent fixed real step navigation, pre-setter reset evidence via transparent public React child-prop observation (real StepFlow/guards unchanged), rejection all-fetch freeze/key inequality. First run 7 passed/1 failed/13 skipped exposed pre-existing bad raw-error fixture expectation; corrected to exact HTTP-normalized staff message without weakening task/key/retry assertions. Confirmation: **8 passed/13 skipped**, exit 0, source seal unchanged. Logs/receipts/preimage/report: `phase2-parent-fix1-*`; not Gate A.
- Parent final scope checked 901 baseline files, six original owned changes, zero new/missing/staged paths, eight root preimages unchanged; passed sealed source matched. Fresh review workflow `98603291-bcf6-476b-9c57-5c9002b69e0c` completed; reviewer `86054a12-e055-446c-83b5-9df0b8ba4ea9` returned **OK with notes**, known findings resolved. Parent rechecked all seals/preimages, applied only approved six-file patch and verified root bytes match tested lane, no unrelated paths changed and index hash unchanged. Receipt: `phase2-integration-receipt.json`. Phase 3 now unblocked; Phase 2 remains reviewed-awaiting-Gate-A/browser acceptance, not accepted. Money lifetime guidance updated in DESIGN.md; no new tokens/styles or counted documentation improvement.
- Phase-3 evidence workflow `ddc3541b-db90-4191-b846-4b3f6d8d9511` completed: scout `51017baf…`, reviewer `cf890ce4…` returned BLOCK for five packet inaccuracies, not code changes. Parent accepts corrections in `phase3-corrected-evidence.md`, original reports preserved. Fresh readiness workflow `f2ead4a2-6f2e-413f-9acd-f51bceb791ff`, reviewer `1cdba4ac…`, returned READY. C04 reset is pending semantics/repro, Warranty departure deferred; C05 wide fallback lacks explicit-ID protection, pending rendered proof; C06 bounded browse/Lots/scanner no-change, task-form Enter not misclassified.
- Parent prepared detached `<evidence-root>/worktrees/phase3-query-identity`, byte-matched 901 current integrated root files and retained four seam preimages; `phase3-lane-baseline.json`, `phase3-preimages/`, root index unchanged. Frozen offline frontend dependency provisioning exited 0, source unchanged; real node_modules, protected env/services untouched.
- Diagnostic workflow `e806b2f0-31cd-4556-a96a-7974c54e9e71` completed: author `d9a57755…`, reviewer `e2b3bb2c…` READY TO RUN. Parent independently rehashed 901 files (only two test files changed; production/root seams/staging unchanged), sealed and ran exactly two cases: **2 passed/31 skipped**, exit 0, source unchanged. Receipt/log/manifest: `phase3-diagnostic-*`. This confirms BAD current rendered behavior (explicit A → same-filter server omission → pane B), not a passing fix or Gate A. Positive-bad sources preserved `phase3-observed-diagnostic-files/`, will not ship unchanged.
- Four-file identity seam workflow `18cc801b-d4f5-4ae9-9a4e-18074a886fb0` completed: writer `9e5035a6…`, reviewer `028d1f80…` OK with notes; no production defect found. Preserve initial-null default; missing explicit ID cannot select another record; truthful unavailable reader and original/new explicit recovery authored. Parent applied exact P2 reorder guard recommendation (A becomes second, cannot pass via first-row fallback).
- Targeted confirmation first **3 passed/1 failed/31 skipped**, exit1: async scoped find bound to reader node replaced after real query notification. Bounded test-only live-pane polling repair retained all assertions/no timeouts/skips. Confirmation **4 passed/31 skipped**, exit0, source seal unchanged. Artifacts `phase3-identity{,-repair}-confirmation-*`, `phase3-parent-confirmation.md`, parent final scope/full patch/async delta. Parent independently checked901 files, exactly four owned changes, no new/missing/staged paths, four root preimages match; production unchanged since source review.
- Fresh parent-test repair review workflow `0cb738b8-0707-40e9-9173-394f13042223`, reviewer `b4537278-095c-4fb7-9d69-472079f18a24`, **OK with notes**, no issues, prior P2/async locator resolved. Parent rechecked901-file passed seal/four root preimages/patch checksum, then integrated exactly four approved files; root bytes match tested/reviewed lane, unrelated paths/index unchanged. Receipt `E/phase3-integration-receipt.json`. `DESIGN.md` Devices/Parties guidance updated; no global primitive/query/router/session/backend/persistence changes. C05/C07 one count, C04 deferred semantics/proof, C06 bounded no-change. Phase3 reviewed-awaiting-gate, not accepted/countable; full/type/lint/build/browser/dark/RTL/focus checks await Gate A. Phase4 source revalidation unblocked.
- Phase4 source workflow `73c88820-518b-4eb5-ab87-3a9191304fcc` completed: scout `4e6f4327…`, reviewer `732e020d…` BLOCKed evidence overclaims, originals preserved. Parent corrected `E/phase4-corrected-evidence.md`: PurchaseBillBrowser outside integrated fix, invoice transition/freshness bounds, accumulated50-row server-filtered pages/authority, caller-owned recovery and real clipping proof. Independent follow-up `07527699-0e54-4c76-8387-ad62e8ebfb65`, reviewer `7153db5c…` **READY with notes**, diagnostic author only. Current-root date handler citation verified399–403; semantic note resolved.
- Prepared `E/worktrees/phase4-bill-identity`,901 overlay files verified,3 preimages/root index unchanged/backend.env absent; frozenoffline dependencies exit0/source unchanged. Active workflow `c1ea09ac-9102-4634-be0f-574e66f65366`: one PurchasesWorkspace page-shift diagnostic author then fresh source review. Only existing purchases-workspace.test.tsx owned; true reader/GET/pressed/return-form origin,50-row boundary, allGET/no posting, no state/cache injection. Initial author `ede245b0…`/reviewer `5a3892b6…` complete; review BLOCK4 proof defects (page-boundary model, ID/request chain, fullfilter equality, GETaudit). Parent independently901 hashes/one test change, preserved initial unexecuted patch/source/scope. Repair1 workflow `64405d37-e70f-4a07-bfd0-8c4523107b25` complete, reviewer `8206bc8a…` READY TO RUN, exact4 resolved. Parent sealed901files/onlytestchange/root3preimages+index unchanged. Firstlaunchzero tests (owned Vite+ manifest/dist missing), exited1; infrastructure checkpoint/partialdiff preserved, causeunknown. ONE same-protocol frozenoffline reprovision afterpreservingmalformedtree exit0/sourceunchanged, runnerfilesverified; no fallback/newversions/cleanup.
- Identical sealed purchase diagnostic **1 passed/13 skipped**, exit0/sourceunchanged. `E/phase4-diagnostic{,-reprovisioned}*`, infrastructure/reprovision receipts retained. Actual explicitA→pageboundaryomission→reader/pressed/query/realreturnoriginC, allGET/nopost, confirmsBADcontrolledrenderedbehavior notfix/browser/GateA. Positive source `phase4-observed-diagnostic-test.tsx` preserved.
- Active approved writer/fresh review `aada82ec-aabe-4747-aa56-52f347465eb6`, twofilesonly purchase-bill-browser.tsx/test: distinguish null default/missingexplicit, unavailable/nootheractions/query, retainedID Loadmore/reappearance/newchoice; preserveexisting resets/modes/13cases. No globalhelper/workspace/API/backend/deps/persistence/policy changes; no childexecution. Writer `e49cb716…`/reviewer `1a570df0…` complete: BLOCK P1expandedMissing trapsreader (no Showlist/Close/Loadmore), coreidentityguards correct. Parent901check/twofilesonly, unexecutedproposal preserved. Productrepair1/fresh review `48d550c7-7fa2-4e5e-86c2-3ce86b5054c4` complete: writer `ae5e83b2…`, reviewer `93fdb623…` OKwithnotes/noissues, expanded controls/focus recovered. Parent901scope/2files/root3seams/index checked; missing saved browserpreimage restored from checksum-matched root (zero-test packaging stop, receipt preserved), no source change. Narrow confirmation **5 passed/13 skipped**, exit0/sourceunchanged, `phase4-identity-confirmation-*`.
- Parent finalseal/patchchecksum/preimages/index recheck then exactly2files integrated; rootmatchesreviewed/passedlane, unrelatedpaths/indexunchanged. `E/phase4-integration-receipt.json`; Purchases DESIGN guidance updated. Phase4 reviewed-awaiting-gate, C05/C07 jointclass no acceptedcountyet; C08bounded,C09 real390px/narrow/darkRTLfocus/overflow matrixpending,C04deferred. Phase5 source investigation unblocked; GateAafter5.
- Completed Phase5 source workflow `d6b0ecc9-1833-49e7-84a7-d4954b2fde92` (actual review BLOCK): `phase5-validation-recovery-source` then fresh `phase5-validation-recovery-evidence-review`. C10–C12 inspect current integrated root; Money generic known-rejection/unknown-outcome feedback versus existing local retained-command/API/idempotency/epoch rules primary. No new policy/automatic repost/key/persistence, no C01/C15/baseline31 recount, alert-with-focus not focus trap. No source edits/execution/product writer until actual packet review/disposition. GateA full normal+audits/owned DB/browser/390px/darkRTL/focus afterPhase5; Phase6 blocked until gate or explicit owner scope change.
- Phase5 independent review `3f86bf23-6dbb-4534-93b1-6255dd49c9db` BLOCK: incorrect common Money backend/409 commit claim; editable/discardable draft is not frozen command; overlooked Money prerequisite failures; demo CheckForm/upstream attribution overclaims. Originals preserved. Owner selected **Task-local exact retry** (retained payload/key, frozen edits/guarded task close-discard, explicit retry, in-memory/session retirement, no automatic posting/new-key escape). Parent corrected `E/phase5-corrected-evidence.md`; resumed independent readiness workflow `e61cd81a-d52e-405b-8047-a755a231e39f` completed: reviewer `1353f92d-9505-40e7-9cf6-17cf05cea48c` **READY with notes**, no issues; diagnostic preparation only and bounded C11 proposal, not implementation acceptance. C10 demo-only linkage deferred.
- Phase5 isolated `E/worktrees/phase5-money-recovery` prepared against all901 current-overlay files/four Money source-test preimages; root status/index unchanged, protected backend/.env absent. Frozen/offline dependencies exit0, source unchanged, runner present (`E/phase5-dependency-provision-receipt.json`). Mission-cwd then inline-text launch failures stopped before children; checkpoint/diff preserved; same native protocol file-backed retry from mission root successful. Diagnostic workflow `73bb3d43-313a-4b98-9b03-e112bbc58148` active: test-only author then fresh review, only money-workspace.test.tsx, two actual-workspace/all-GET cases. Allocation remains optional; targeted absent recovery distinguished from actual period/date controls. No diagnostic execution/product writer/GateA yet.
- Initial C12 diagnostic workflow `73bb3d43-313a-4b98-9b03-e112bbc58148` completed; reviewer `9fc37386-27bb-4c43-8e22-a6e9df2e74f4` **BLOCK**: empty-party cache observer selected; pathname-only query audit; closed-popup empty-choice predicate; unselected-period confound/unexercised refresh; accountant/runtime identity mismatch; hosted/BaseUI report errors. Parent independently compared all901: only money-workspace.test.tsx changed, no added/missing/staged, four root seams/preimages/index unchanged. Initial unexecuted bytes/patch/scope preserved. Test-only repair1 workflow `44675657-2665-47f6-b2ea-5bca607382be` active (author resume then fresh reviewer). All six corrections required; no assertion weakening/skips/timeouts; two unsuccessful repair rounds require owner decision. No test or product writer yet.
- Diagnostic repair1 `44675657-2665-47f6-b2ea-5bca607382be` completed; reviewer `60c6e0d6-8c37-490d-9dc8-f8eb1396fc60` **BLOCK**, repair1 unsuccessful: background refetch cached success is not completion; runtime biz-books mismatches mocked legacy-public business. Other four findings fixed. Parent independently resealed901/one test/no addedmissingstaged/four root seams+preimages/index unchanged; repair1 bytes/patch/scope preserved. Final bounded repair2 workflow `7796088c-748b-4565-bf7f-3068e72026f7` active: author resume then fresh review. Capture/increase both pre-refresh dataUpdateCounts plus success/idle before renewed party assertions; exact mocked accountant user without invented business, legacy-public scoped keys. If repair2 unsuccessful, two failed repair rounds require owner stop. No tests/product writer/GateA yet at that checkpoint.
- Final diagnostic review `23f714ca-5d23-417a-9f13-7b0fb99164e4` **READY TO RUN**, no issues. Parent independently reviewed actual patch and resealed901/only test/no addedmissingstaged/four root seams+preimages/index unchanged, then executed exact named cases: **2 passed/21 skipped**, exit0; lane/root source/status/index unchanged (`E/phase5-prerequisite-diagnostic{.log,-receipt.json,-source-manifest.json}`). C12 observed: party/allocation fetch errors shown as empty choices without targeted recovery; allocation remains optional. Positive-bad source preserved, not shipped.
- Parent bounded authority `E/phase5-money-fix-authority.md`: exactly four Money source/test files for owner-selected task-local exact command recovery and observed targeted prerequisite feedback/retry. Preserve epoch/historicalbank/currentcardref/decimals/Qatar/roles, guard local abandonment and background rewinds, no shared/backend/router/persistence/policy changes. Product workflow syntax failure stopped before children; unchanged901 checkpoint/diff preserved; native prompt-syntax retry launched `f13eb074-02de-4028-a265-716d48a4ad57` (fresh worker on declared registry `openai-codex/gpt-6.1-sol:high`, then fresh source reviewer). No product tests/integration/GateA yet; C01/C15/prior31 not recounted.
- Product writer supervisor checkpoint `e06cda92-391e-4ec9-81ae-85fd03a40ba1`: lane raw-index hash drifted from baseline c268ab1c… to27ac3e45…. Parent held edits/cleanup, preserved binary and audited with optional locks disabled: all889 mode/blob/stage entries exactly HEAD, no nonzero stages/staged raw diff, audit bytes stable; all901 source present, exactly4 owned changes/no addedmissing, root raw index+four seams/preimages unchanged (`E/phase5-product-lane-index-review.json`, checkpoint.bin). Original baseline binary absent: predates-writer/stat-refresh cause/time NOT established. Bounded permission to finalize E report only, no index reset/refresh/app edits/execution; fresh source review still required.
- Initial product workflow `f13eb074-02de-4028-a265-716d48a4ad57` completed; reviewer `43c55cc3-4e9c-4059-90a1-7dccd7593cf6` **BLOCK**: status-only 4xx releases unrecognized dispatched outcomes; live background removal contradicts frozen review facts with impossible reselection/Back guidance; key test proves remount rather than same-host rotation. C12 source coherent but unexecuted. Parent resealed all901/exactly4/no addedmissingstaged/root four seams+preimages/index unchanged; initial candidate preserved `E/phase5-money-fix-initial-files/` and parent patch/scope. Bounded product repair1 workflow `c709491f-4fa2-4a5a-8bf6-7f5331497ec8` active (resume original writer, fresh reviewer): Money-local recognized code/status pairs and malformed/empty/unrecognized real-HTTP cases; stable attempted review facts/guidance; same-host next command/key proof. No shared policy/source widening or execution; two unsuccessful product repair rounds owner stop.
- Product repair1 reviewer `5806fb49-ff9b-44d5-b0ed-f483c34e6e41` **OK with notes**, no issues. Parent inspected actual candidate and resealed901/exactly4/review hashes/full+incremental patch/root seams+preimages/index. Named two-file command (`-t 'task-local outcome recovery|Money prerequisite recovery'`) then **29 passed/3 failed/32 skipped**, exit1; source/root status/raw indices/tree unchanged (`E/phase5-money-confirmation{.log,-receipt.json,-source-manifest.json}`). Three C12 failures: recovered selectors assert expanded synchronously; cached-selection error queried immediately after cache state, not rendered completion. Parent diagnosis bounded/tentative, not product absence. Failed bytes/patch preserved. Final product repair2 workflow `bd7821e3-f2f0-417a-b9f5-8c5ed4df8540` active, narrowed to money-workspace.test.tsx; other three reviewed files sealed. Real live expanded/controlled visible-listbox/option and error/heading/retained-state predicates must remain, no weakening/timeouts/skips/forced nav; source contradiction requires checkpoint/renewed authority. If repair2 unsuccessful owner stop. No integration/GateA at that checkpoint.
- Final repair2 source reviewer `e74bac86-5e87-4310-ba83-cff43e49f7fd` **OK with notes**, no issues; actual incremental patch exactly3 test hunks, other3files unchanged. Parent prelaunch helper omitted return in HEAD-entry comparison; stopped before tests. Preserved helper/checkpoint/diff, independently889 entries HEAD/root seams+index unchanged, corrected evidence helper only. Parent reseal all901/exactly4/root inventory/seams/index and identical named command: **32 passed/32 skipped**, exit0. Execution seals unchanged (`E/phase5-money-repair2-confirmation{.log,-receipt.json,-source-manifest.json}`). Parent checked/applied only reviewed/tested4-file delta; unrelated paths/raw root index unchanged, bytes match (`E/phase5-integration-receipt.json`). DESIGN updated task-local uncertainty/prerequisite guidance. C10 bounded baseline/deferred CheckForm; C11/C12 integrated-awaiting-GateA. No full/type/lint/build/audits/database/browser acceptance at integration; Phase6 waits.
- GateA first normal `./scripts/verify-local.sh`: exit1 after backend format/clippy/279units+1regression (254ignored), frozen install and frontend typecheck pass; lint launcher missing oxlint through stale Phase2 NODE_PATH in root vp shim. All901/root status/index unchanged. Preserved log/receipt/seal/checkpoint/shim/module metadata; cause/time unproved, root dependencies untouched to protect incumbent5173.
- Fresh GateA verification lane `E/worktrees/gate-a-verification`, detached sameHEAD, exact901 current-overlay hashes; frozen/offline install0/root source/status/index/shim unchanged. Independent frontend lane invoked via bash (ci-checks.sh mode0644; direct invocation stopped before launch, preserved checkpoint). Real `bash scripts/ci-checks.sh frontend`: typecheck pass then lint **7 warnings/3 type errors**, exit1, source/index seals unchanged. Ref reads during render (MoneyForm3/MoneyWorkspace1), test observer render writes2, nonstring body conversion1; matchMedia function cast as MediaQueryList and2 retired-callback callable errors. No blanket suppressions/weaker tests. DESIGN lint/format/full frontend suite/build/Python/audits/ownedDB/browser unreached. Source fixes exceed final test-only repair2 authority; owner decision requested before renewed bounded GateA source repair. No GateA/new count/Phase6.
- Owner chose **Authorize bounded repair (Recommended)**: four Money files/reactive render facts/effect-safe typed harness, preserved policy/guards/assertions, no suppression; formatting only already-integrated owned files if needed. Synced only two updated plan/evidence docs into GateA lane; all901 match root, new4 preimages `E/gate-a-money-preimages/`, baseline `E/gate-a-money-baseline.json`; index/preimages unchanged. New fresh GateA writer (different cwd/task from completed Phase5 writer) then fresh reviewer workflow `40a2d740-975c-4d50-920f-5fbae3f31818` active. Children read/edit/hash only; parent owns actual lint/normal/full/audits/owned DB/browser/detector. Two unsuccessful new bounded GateA rounds owner stop. Source repair not yet reviewed/executed/integrated at that checkpoint; GateA remains blocked.
- GateA repair1 writer `d51b035f-d2c3-4b4d-b6da-d6975813eee1`; fresh reviewer `1801d10b-8001-410f-b01d-23d9fc30d3a9` **OK with notes — SOURCE**, no issues. Parent inspected patch and independently hashed901/exactly4/four saved seams/Root Money preimages/index; candidate preserved `E/gate-a-money-parent-files/`, parent.patch. Real native frontend: prior7warnings/3errors closed but4new TS7006 listener arrow parameter errors, exit1. Complete two-file Money command: **63 passed/1 failed**, no skips, exit1; old responsive receipt case expects editable Back after normalized transport uncertainty, contrary to owner-selected frozen C11. Both execution seals unchanged (`E/gate-a-{frontend-repair1,money-complete-repair1}{.log,-receipt.json,-source-manifest.json}`). No integration of GateA candidate.
- Final GateA repair2 workflow `41a55da6-2ba7-47a3-9bf8-8565b934af6e` active, original writer resume/fresh review. Narrowed to workspace test explicit listener types and old case reconciliation: frozen Back/Close/current Review/original cash+allocation/customer/period/date facts across unknown resize, explicit identical full command/key retry/success. Do not restore unsafe editing or simply remove retention assertions; other3 candidate files sealed/all63pass cases unchanged. Final unsuccessful source/execution requires owner stop, no third automatic repair. Parent authorized formatting only integrated owned files remains separate; full gates/browser/count/Phase6 pending at that checkpoint.
- Final GateA repair2 reviewer `32c315b4-fce8-4667-9217-789e097dc0ce` **OK with notes — SOURCE**, no issues. Transport rejection status0, not503 (normalized copy unchanged). Parent inspected/sealed exact one-file repair2 delta/all901/other3 unchanged/preimages/rootindex. Readonly format check reported10 already-integrated owned files; official formatter scoped onlythose10, no Root change. Legacy TS API helper stopped beforeformat; preservedcheckpoint/helper/diff, corrected to TS7 official sync AST. Initial postformat AST guard false: empty JSX nodes and explicit literal space vs trailingtextspace. Readonly diagnosis/full React-text-aware AST normalization proves all10equivalent, no formatterrerun/assertionweakening; preserved failures (`E/gate-a-format-react-ast-receipt.json`).
- Formatted tested bytes: complete Money **64passed/0skipped**, native frontend **815passed/107files**, type/lint0warnings/design/tokens/format/build pass. Source/indexsealsunchanged. Required `./scripts/verify-local.sh full`: backend format/clippy/279units+1regression pass, Rust auditpass, **254ownedDB/PDF pass**, frontend815+normalchecks pass, then npm audit **1high source-map-js1.2.1**, vulnerable>=1.0.0<1.2.2/patched>=1.2.2, GHSA-68fv-2mgg-jv7q (indexed-source-map offset event-loop DoS). Full exit1; Pythonunreached. Current audit60 transitivepaths via build/test/router/styledependencies, notproofruntimeexposure; don'twaiveaudit. Artifacts `E/gate-a-final-{money,frontend,full}{.log,-receipt.json,-source-manifest.json}`, audit.json. All901/root/lane indices unchanged/no stagedpaths. GateA repair+format candidate notintegrated. Dependencychange exceeds authority; owner decision required before security update. Browser/detector stillpending; no GateA/count/Phase6.
- Owner chose **Authorize minimal update (Recommended)**: isolated source-map-js1.2.2/narrow lock/config/scoped-age only ifneeded, preserveVP/Vitestpins/no auditwaiver/broadupgrade/protectedstate. Parent official `pnpm update source-map-js --lockfile-only` exit0; exactlylock changes leaf+snapshot/integrity/3incoming edges to1.2.2; package/workspace unchanged/no exceptionneeded, all901/root status/index unchanged (`E/gate-a-security-{baseline.json,update.log,update.patch,update-receipt.json,update-scope.json}`). Registryintegrity/nodeengine/BSD3 andGitHubfix metadata checked. Fresh independent lockreview workflow `47a9de27-8bcf-46f5-8eac-ec04f0163c98` active. No install/audit/newfullrun/securityintegration yet; currentfull remainsfailed, browser/Phase6/count blocked.
- Initial inventory found the earlier disposable refinement container on 55200 and frontend on 15200, plus a separate incumbent database on 55230. These are observations only, not current-session ownership or permission to reuse/stop them. Protected services and all incumbent runtimes remain untouched.
- Planning-session repository-required handoff check: `./scripts/verify-local.sh` passed on 5 October 2026 (279 Rust unit + 1 CLI, 761 frontend tests / 107 files, 32 Python checks, normal formatting/lint/type/design/build). This is not Gate A: the 254 live integrations and both audits were not rerun. Log: `/tmp/kawave-plan-handoff-M2Ek0i/verify-local.log`. Structural document validation found 15 ordered phases, 39 unique candidate IDs and no missing local links.
- Parent rehashed all 899 entries from the retained corrected full-gate source manifest: only `docs/pos-refinement.md` differs (its dated final evidence update). Matching product files support reuse of that historical baseline; no new full run was launched. Receipt exited 0 at 06:29:20 UTC on 5 October 2026. Details and child run IDs: `baseline-verification-comparison.json` in the new evidence root. This is not Gate A or acceptance of future changes.
- Current execution ran only recorded narrow Phase-2 safety reproductions/confirmation, latest **8 passed/13 skipped**, not normal/full verification or a product runtime. Approved six-file product delta now integrated; no gate-accepted improvement yet. Gate A/B/C remain pending. Match pending controls to their real accessible name (Spinner adds `Loading`) while retaining lock assertions. Historical bank/date/reason and current-day card/reference coverage must use separate valid commands; historical card posting remains forbidden.
- All three upstream sources are pinned and independently traced; upstream tests were not run. Licence disposition: independent behavioral adaptation only; no literal copying authorized. Midday licence wording remains unresolved for reuse, which is blocked rather than attempted. Current candidate ledger, corrections and bounded acceptance cases are in [execution evidence](pos-source-refinement-evidence.md).
- Scope changes needing approval: code/assets reuse with unresolved licence obligations; migrations/dependencies/new policies; persistent drafts; production/provider/security changes; hardware/accountant/legal signoff; commit/deployment/cleanup.

## 6. Non-negotiable safeguards

- Preserve QAR exact decimals, approved rounding, immutable snapshots, stock/costing, period, lock-order, idempotency and atomic-posting rules. Financial truth is server-confirmed.
- Preserve business/session fencing, permission-gated costs and identity. Client-selected business IDs never grant authority.
- Preserve Luma/cyan, DM Sans/Montserrat, Hugeicons and installed shadcn/Base UI primitives. Improve workflows; do not redesign the product to resemble the references.
- Protect PostgreSQL **5433**, services **5173/8080**, `backend/.env`, existing databases and unrelated containers. API/bootstrap startup migrates databases: use only verified disposable runtimes.
- No payment-provider charging/PAN storage, guessed tax rules, offline mode, multi-shop expansion, payroll, subscriptions, CRM pipelines, repair-workshop domain or automatic messaging from upstream feature parity.
- Do not install/run entire upstream platforms, copy their environment files, execute their setup scripts or import their datasets merely to read code. Source checkouts are read-only research material.
- No production acceptance claim from a local green suite. No new feature merely because an upstream product has it.


## 7 October 2026 — Gate A acceptance checkpoint

This checkpoint supersedes the pending/blocked Gate A statuses in the earlier chronological records above. Phases 1–5 are accepted locally; phases 6–15 remain. The final twelve-file correction/format/security integration preserves the original index and unrelated source. The root normal gate passed (279 Rust unit + 1 CLI, 815 frontend / 107 files, 32 Python); matching unchanged backend evidence supplies all 254 owned database/PDF passes, and both audits pass. Browser acceptance includes real lost-response receipt replay/readback, all Money entry/payment/review breakpoints, pending/unknown/recognized rejection, dirty close/Keep editing/Discard focus, targeted customer GET retry, explicit selection disappearance and expanded bill recovery, no-match/clear, phone dark/RTL identifiers and real two-tab managed-business clearing. See [the dated Gate A report](pos-source-refinement-gate-a-20261007.md) for exact commands, failures, source seals, artifact paths and limits.

Four distinct improvements are accepted: C01/C03 lifecycle, joint C05/C07 selection identity, C11 immutable uncertain-payment recovery and bounded C12 prerequisite recovery. No separate count for security, formatting, tests, documentation or existing safeguards. Phase 6 is unblocked and remains unimplemented; begin with the sale-specific C15 comparison. Gates B/C, physical hardware/providers, owner/accountant approvals and production acceptance remain pending. No commit/deployment/production mutation, new product environment variable or broad cleanup occurred.

## 7 October 2026 — Batch B implementation checkpoint

This supersedes the Gate A checkpoint’s then-current “Phase 6 unimplemented” status. Phases 6–10 are implemented, reviewed, awaiting Gate B. The current handoff and [Batch B ledger](pos-source-refinement-evidence.md#batch-b--7-october-2026) bind the final scope, tests and pending supervisor gate. No production acceptance or Git mutation is claimed.

## 7 October 2026 — Gate B automated gate

Supervisor review found one high defect (definite 409 `conflict`/`period_closed`/`version_conflict` rejections were treated as unknown outcomes, locking Sale/Money) and seven minor issues; all were fixed with regressions. `KHANECT_DOCUMENT_RENDERER_EXECUTABLE=<Chrome> ./scripts/verify-local.sh full` then exited 0: 279 Rust unit + 1 CLI, 254 owned database/PDF integrations, 896 frontend tests / 107 files, 32 Python checks, both audits. Gate B browser business cases (§3) were not run and remain the outstanding acceptance gap; C18 is deferred. Phase 11 may proceed on automated evidence only.

## 8 October 2026 — Gate C automated gate

Supervisor review found one high defect (a stale till selection hid Open till) plus five minor issues; all fixed with regressions, and the five rejection classifiers now share one helper. Full gate on the Batch C source: `./scripts/verify-local.sh full` exited 0 (281 Rust unit + 1 CLI, 254 owned database/PDF integrations, 991 frontend / 108 files, 32 Python, both audits). After the frontend/docs-only fixes, `./scripts/verify-local.sh` exited 0 (281 Rust unit, 1,026 frontend / 108 files, 32 Python); backend source was unchanged from the full run. Gate B/C browser business cases, clean-business rehearsal, hardware/providers and owner/accountant/legal approval remain open; no production acceptance is claimed.

## 8 October 2026 — Gate B/C browser acceptance

[Dated browser report](pos-source-refinement-gate-bc-20261008.md): on a disposable runtime, Gate B 11 pass / 0 fail / 1 gap (physical hardware) — **Gate B software cases accepted**. Gate C 14 pass / 0 fail / 4 gaps after supervisor confirmation of the PDF artifact, logout and till-conflict fixes. Remaining gaps: multiple eligible tills (one open till per business is enforced by `cash_sessions_one_open`; owner decision whether the case applies), expired managed capabilities, two-business isolation and managed Team flows (no managed identity/mail fixture). Gate C is therefore not accepted as a whole; hardware, providers, owner/accountant/legal approval and production acceptance remain open.

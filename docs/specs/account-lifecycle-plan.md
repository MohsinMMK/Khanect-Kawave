# Verified business accounts — implementation plan and council decision

## Authority and state

Requested 2 October: implement current account-entry UI end to end using Pi sub-agents and council. This document is a plan, **not evidence that registration or isolation already works**. Production deployment, protected database migration, DNS mutation and live account creation are not authorized in this task. Preserve existing source and financial history.

Confirmed choices:

- New business owner approves emailed single-use link and sets their own password; no manual platform approval.
- Initial account: Mohsin Khan, `mohsinkhanking1999@gmail.com`, business **Khanect Kawave**, isolated development only. Keep this real account pending until Mohsin personally approves/sets password; use fictional identities for automated activation tests.
- Use **Resend Free** for real delivery. Sender API key and verified domain are external prerequisites, not supplied. Private local mail capture proves development flows, never Gmail receipt. Never email a plaintext password.
- First business has one admin; that admin can invite staff and additional coequal business admins. No platform super-admin is implicitly created.

Protected: PostgreSQL 5433, existing 5173/8080 services, `backend/.env`, unrelated DB 55200, production VPS and existing mail DNS. Account preview DB55201/API18100/frontend15200 are owned but existing preview state should be preserved or replaced with a separately owned runtime, not silently reset. API/bootstrap applies migrations at startup.

## Council memo

Question: how to turn a single-shop POS/accounting application and nonpersistent signup into verified isolated-business accounts without weakening posting or permission boundaries?

Roster: fallback `oracle` (forked, context-aware) and `reviewer` (fresh); no executable `council-*` profiles installed. Two passes, no third pass. Local scout and primary-source security researcher supplemented independent advice. Pass 1 completed 4/4; council agreed on lifecycle security and isolation-first gating but disagreed on physical database versus schema tenancy. Pass 2 completed 2/2, converging on conditional pinned-schema application isolation.

**Parent adopts:** global explicitly qualified control-plane identity/business/membership/session/lifecycle tables, one schema per new business, immutable schema-only SQLx connection pools, and server-resolved authenticated membership. Tenant schema names come only from validated internally generated UUIDs. Never dynamic `SET search_path` on shared pools; never include public/control-plane in tenant search paths; never fall back to legacy business when context is invalid. Current public schema is explicitly registered as the legacy business; preserve its users, hashes, IDs and posted history. Legacy username authentication remains distinct from new globally unique email authentication. New business admin uses existing domain `owner` permission alias initially, with canonical membership role `admin` and UI terminology Admin.

This is **application tenancy, not a PostgreSQL privilege boundary**. Same runtime DB owner can access multiple schemas through qualified SQL. Compromise of that credential/application remains a broader boundary than database-per-business. Qualified business SQL and path changes require explicit review; never claim database-role isolation. A future stronger boundary requires separately approved privileged provisioning and credentials.

Accepted refinements:

1. Every HTTP business acquisition, media/import/export/report/readiness route, bootstrap and expiry job must use tenant context. New schemas receive their own migration ledger, structural seeds, actors and trigger functions; missing/failed provisioning denies login.
2. Migration `0039_transfer_lot_legacy_budget.sql` checks constraint names globally. Append a relation-scoped repair using `conrelid`; never edit historical migration checksums. Append removal of singleton-owner uniqueness where coequal admins require it; legacy bootstrap still creates first owner only.
3. Bounded connection budget, single-flight creation, lease-aware idle eviction (never close active requests), bounded acquire time and fail-closed saturation. Target initial **20 total application connections**, not 20 per business; exact allocation must be recorded and tested. One bounded durable provisioner, idempotent/retryable states and admission limits. Resource ceilings are not commercial billing or unlimited capacity promises.
4. Canonical membership authority, atomically synchronized per-schema historical actor projection, preserved actor IDs, serialized first/last-active-admin mutations, actor authority rechecked under lock and session revocation on access changes.
5. Settings currently reads/updates/audits separately. Fix locked read/merge/update/audit transaction before persisted onboarding; onboarding is configuration, not operational certification or opening stock/balances.
6. Strong random hash-only purpose/version/email/business-bound single-use tokens. Email outbox necessarily needs recoverable short-lived secret payload: encrypt it with a separately configured key, purge expired/sent sensitive payloads, lease/retry/dedupe delivery, never log tokens/passwords/API keys. External delivery is not exactly-once.
7. Reuse Argon2id, hashed sessions, Origin and CSRF protection, dummy verification and reset-versus-login synchronization. New password policy: at least 15 characters, allow password-manager/paste, no composition rules or forced periodic rotation; existing passwords remain usable until changed. Reset/change revokes sessions; change requires current password. No automatic login after setup/reset.
8. Invitations bind recipient, business, fixed role and issuing admin/version; recheck authority at redemption. Revoke/resend invalidates previous capability. Email cannot grant role chosen by recipient.
9. Identity/business transitions must clear Query cache and reset sale drafts; membership switching must issue/revoke tenant-bound sessions and never carry cached financial data across businesses.

Rejected/deferred: scout's tenant-column rewrite suggestion (changes every financial SQL/FK path); database-per-business now (stronger boundary but adds privileged provisioner incompatible with existing app role); manual platform approval (user explicitly rejected); MFA, social sign-in, payments and live rollout (not requested). Email-address changes are a separate sensitive identity workflow, not silent settings edits.

Confidence: high in identified seams/defects; medium in proposed isolation until exhaustive two-business tests and all legacy DB tests pass. Proof failure changes recommendation or blocks public signup, never weakens gate. Different proposed pool capacities were engineering options, not unresolved council disagreements; parent selects conservative 20-connection ceiling pending measured evidence.

Evidence: `backend/src/{db.rs,main.rs,auth/extract.rs,auth/session.rs,domain/users.rs,domain/settings.rs,http/catalog_media.rs,http/settings.rs,http/business.rs}`, migrations `0001`, `0007`, `0018`, `0036`, `0039`, `docs/operations.md`, frontend auth/query/sale-workspace source. Primary sources: OWASP Authentication, Forgot Password, Email Validation and Verification, Password Storage cheat sheets; NIST SP800-63B-4; Resend domain/pricing documentation. Research workflow `4d7686a7-781d-4475-a013-c66c11cd7599`; advisors `6783aff0-b729-41ad-ab1d-d4e74b3e11ae` and `f3bd6a86-6597-4bb2-9ba1-fa51b5d15412`. Cross-exam workflow `568b5667-6114-436a-a92c-76a425f329b5`; latest advisors `42c461bb-517e-4874-b891-be6e5ed78610` and `4898ba2d-c88a-452a-a3cc-32ce6268e0ab`. Raw reports are runtime-managed artifacts, not source authority.

## Implementation topology and lane board

**Multi-seam:** tenancy/data routing, email transport/outbox, identity lifecycle, business-admin membership, frontend/state and integration are independently testable contracts. No issue-wide writer. Existing uncommitted checkout cannot safely seed managed git worktrees; use explicit private source snapshots excluding secrets/builds/history. One writer per isolated cwd, no commits/push/deploy. Reports bound to managed subagent output; record changed file list and focused commands before handing off. Integration-only owner imports exact component changes with baseline checks; parent owns final acceptance.

| Lane | Decision / exclusive scope | Isolation path | Gate / durable handoff | Why separate |
| --- | --- | --- | --- | --- |
| A: tenant foundation | `backend/src/tenancy*`, `db.rs`, `lib.rs`, `main.rs`, auth context/session routing, business HTTP pool acquisitions only; append business compatibility + control base migrations; tenant tests. No signup/email/team UI. | `/tmp/kawave-account-lifecycle/tenant-foundation` | fmt/clippy/unit plus new disposable two-business isolation tests; interface/file map and managed report | Existing posting must be isolated before signup is reachable |
| B: email component | `backend/src/email*`, Cargo manifests/lock, control-plane email-outbox migration; `lib.rs` module registration only. No auth/session/business routing. | `/tmp/kawave-account-lifecycle/email-component` | crypto/expiry/escaping/provider/outbox-focused tests; adapter interface/file map and managed report | Provider/secret delivery tested independently without credentials |
| I0: core integration | Merge A/B only into separate snapshot, resolve module registration; no new product feature | `/tmp/kawave-account-lifecycle/backend-core-integration` | core compile/tests and fresh read-only foundation review | Own integration, not overlapping implementation |
| C: identity lifecycle | New signup/activation/reset/change/login/session/business-switch endpoints and token/config migrations, using A/B interfaces. No team UI or financial-domain redesign | `/tmp/kawave-account-lifecycle/identity-lifecycle` | disposable activation/token/replay/rate-limit/session/legacy-login tests; finalized API contract | Credential and activation authority |
| D: team/onboarding | Business invitations/admin/member access, last-admin race protection, actor projection, atomic settings/onboarding and audits. Reuse C tokens/outbox | `/tmp/kawave-account-lifecycle/business-access` | adversarial invite/admin/concurrency/settings rollback/onboarding tests; finalized contract | Business authorization separate from identity credential ownership |
| E: frontend wiring | Auth forms/routes, typed client/state, managed team/account settings, persisted onboarding, cache/draft boundaries; preserve approved UI | `/tmp/kawave-account-lifecycle/account-frontend` | frontend unit/types/lint/build and desktop/phone browser acceptance | Client UX/state never substitutes for server authorization |
| I1: final integration | Exact component changes into original main checkout only after handoffs; docs/runtime glue and bounded integration fixes only | repository root, sole writer | `./scripts/verify-local.sh full`, independent security/tenancy and regression reviewers, fixture browser E2E | Publication/acceptance stays with parent |

All paths refer to snapshots of this repository's current `main` source, not clean historical HEAD. A and B can run in parallel; dependent lanes run serially from integrated predecessor snapshot. At each barrier parent consumes report, fixes accepted blockers in same component ownership and approves next scope. If native child tooling/protocol fails, stop, preserve partial state, report exact error and retry only same protocol; no silent CLI/foreground fallback.

## Current implementation checkpoint — 2 October

Changes remain in private component/integration snapshots; the original signup/onboarding runtime remains a preview. Core completion is not account-system completion.

- Core recheck `d88f1707-9a20-4ec3-b3a5-9e2d597e5088` cleared actor/context binding, legacy schema pinning, decrypted-message Debug privacy, rolling quota concurrency and parsed trusted-URL validation. It still **blocked** replacement-pool publication before close and provisioning that could outlive its durable lease without physical serialization. Tenant-distinct posted report/CSV proof also remained incomplete.
- Reviewed integrated evidence: 183 unit tests passed, 146 ignored; 9 tenancy and 16 email disposable-DB tests passed. This does not cover the full legacy suite, audits, lifecycle, team or browser acceptance.
- Final tenant correction child `440c1cef-f3e3-4d6a-8632-35b8b32b4b61` stopped with `Connection error.` before producing its required handoff. Partial source survived; its last transcript recorded normal tenant-snapshot tests at 142 passed/132 ignored, but final disposable-DB evidence and acceptance were unavailable.
- Parent preserved `/tmp/kawave-account-lifecycle/tenant-connection-checkpoint.tgz` and `tenant-before-connection-retry.json`: 34 baseline-changed paths, zero deletions, historical business migrations 0001–0046 unchanged. Recovery workflow `191980a3-e187-4d8f-8c3e-9d6f975cf247` resumes the exact retained Pi child/model, then integration and the bounded third core review. No CLI, foreground or model fallback.
- Lane A may narrowly add a connection-bound seed wrapper, retaining `seed(pool)` and all existing seed SQL/values, solely to hold database serialization through provisioning. No financial-domain redesign. Identity lane C starts only after parent accepts core proof; Mohsin's account is not yet created or activated. Actual Gmail delivery still requires private Resend configuration and sender verification.

### Recovery outcome and remaining admission fix

Recovery completed with 183 unit tests passed/149 ignored, 12 tenancy DB tests and 16 email DB tests passed. Third core review `fd151f62-e443-4044-9421-cc2eef64c8b0` confirmed all seven original findings and tenant-distinct posted report/CSV proof corrected, but **blocked** one introduced regression: dedicated provisioning connections opened before acquiring the registry semaphore. Concurrent queued callers could therefore exceed the stated one-provisioner connection budget.

Workflow `312282c6-64d9-4daa-a1ac-750c5510484d` applies only admission-before-connect ordering and an owned-DB queued-connection/lease regression, then integrates and reruns exact-head gates. Three core review rounds are complete; no broad fourth review loop. Parent must inspect the minimal patch and measured timeout/cancellation evidence before accepting core and opening identity lane C. Final integrated security/regression review remains required at I1. Source inventory at the reviewed head: 46 changed paths, zero deletions, historical migrations 0001–0046 unchanged; recovery-only delta has five paths. Account creation, activation and Gmail receipt remain unproven.

### Parent core acceptance and identity staging

Parent accepted corrected core after reading actual permit-before-connect source, queued-call/lease regression and integrated logs: 183 unit tests passed/150 ignored, 13 tenancy DB tests and 16 email DB tests passed. Final semaphore fix was parent-checked after the third review's BLOCK, **not** a fourth independent clean verdict. Full legacy suite, audits and final combined independent security/regression review still remain at I1. Core acceptance permits isolated implementation, not public registration release.

Lane C is staged in one exclusive snapshot, `/tmp/kawave-account-lifecycle/identity-lifecycle`, with separate parent barriers:

- **C1 credentials/sessions:** canonical email and private legacy login, current-password change, credential/session locking and revocation, own-session controls, authorized business switching, compatible `me` metadata and reusable credential policy/helpers. Fresh read-only review before C2.
- **C2 verified lifecycle:** signup/approval/password setup, resend, forgot/reset, bound single-use capabilities, encrypted outbox/dispatcher wiring and recoverable first-admin provisioning, using accepted C1 helpers. No team or frontend work.

Input baseline is `/tmp/kawave-account-lifecycle/identity-input-baseline.json`; source snapshot excludes secrets/history/builds and has a private cloned Cargo target. Later component D owns invitations/admin access/settings/onboarding; E owns client/cache wiring. Original runtime remains preview until I1 acceptance.

### C1 credential review checkpoint

C1 produced ten changed paths with no deletions or historical migration changes; control migration 0004 adds managed login throttling (next ordinal 0005). Review `ae92ca02-bf64-4202-b15d-c3ae98b5a8b9` **blocked** revoked-presenter session resurrection during business switching and an unauthorized-business authentication/throttle bypass. These are accepted credential-authority defects, not optional polish.

Existing native evidence records 191 unit tests passed/157 ignored, seven credential, thirteen tenancy and sixteen email DB tests. Full DB suites preceded a final response-field edit; native tool records lack explicit numeric exit codes. These observations are not exact-head acceptance. Correction workflow `1e1bcdae-dd1a-4a7f-bf8f-dda2bb44664a` adds deterministic presenter-revocation/concurrent-switch and throttle-parity regressions, captures explicit exits, reruns all affected exact-head suites and performs C1 review round two. C2 stays blocked; no real account, signup activation or Gmail receipt is claimed.

### C1 accepted; C2 verified lifecycle authorized

Final C1 reviewer `4a15adc4-9567-4f6f-b0c0-e38930ed46b5` returned **READY FOR C2**. Parent accepted the stage after source/evidence inspection: 191 unit tests passed/163 ignored, 13 credential, 13 tenancy and 16 email DB tests passed, six explicit exits zero, matching 176-entry current/pre/post source manifests. Expiry during advisory and presenter-row waits is rejected using live clock and final conditional consume. DB suites preceded one final docs-only sentence; format/unit were rerun after resealing. This is isolated stage acceptance, not production/account-system acceptance.

C2 now owns signup intent/capability approval, password setup/resend/forgot/reset, encrypted delivery/runtime wiring and recoverable first-admin finalization, using accepted C1 credentials. Input is `/tmp/kawave-account-lifecycle/identity-c2-input-baseline.json` (551 source files); next control migration ordinal 0005. Registration remains opt-in and unavailable with incomplete delivery configuration. An already verified/password-ready email must not trigger an unsolicited reset or duplicate business via public signup; additional memberships use D invitations, while separate authenticated additional-business creation is deferred. Mohsin's real account remains uncreated and unactivated; tests use fictional identities only.

### C2 infrastructure recovery

C2 child `01ae481c-fda8-4eb0-af8e-742779ae5105` stopped with `Connection error.` before its required lifecycle handoff. Last trace showed Rust transaction-borrow and changed-signature compile errors; lifecycle gates and independent review had not completed. Parent preserved eleven C2-relative changed paths, zero deletions and historical migrations unchanged in `/tmp/kawave-account-lifecycle/identity-c2-partial-delta.json`, plus `identity-c2-connection-checkpoint.tgz`.

Recovery `d252a2ce-6a29-4481-aad4-e778a4e17037` resumes the exact retained Pi child/model/tools in the same isolated snapshot, finishes compilation/evidence, then runs the fresh C2 review. No CLI, foreground or model fallback; original checkout/runtime and real account remain unchanged. Partial lifecycle code is not accepted functionality.

### C2 first review — lifecycle fixes required

Recovered C2 has fourteen changed paths; 180 current source/API/SQL hashes match identical pre/post manifests. Evidence records 194 unit tests passed/172 ignored, nine lifecycle, thirteen credential and sixteen email DB tests passed. Initial tenancy gate failed with `conflict` instead of `pool_saturated`; isolated and full thirteen-test reruns passed. The claimed load-flake cause is unproven and the failure remains in evidence.

Reviewer `4215569c-6e8c-4e93-a969-0d9f86d66aed` **blocked** atomic cooldown, identity-serialized capability rotation, approved-intent recovery after horizon, and locked live pending-intent expiry. Accepted P2 fixes cover exactly-once first-admin audit/finalization effects, password-change capability invalidation/inspection, matching reset eligibility and cheap bounded pre-KDF abuse admission. Correction workflow `119c3f74-1f5f-4eac-bea1-4637e01c949b` keeps the same exclusive lifecycle writer and performs bounded C2 review round two after real concurrency/horizon regressions and exact-head gates. D/E and real signup/account activation remain gated.

### C2 final bounded schedule correction

Round-two review `0cb7dbfb-cffc-4b10-a270-2e35deb6265f` cleared approved-horizon recovery, transactional single-audit finalization, credential-change capability invalidation, complete reset eligibility and cheap bounded pre-KDF checks. It remained **BLOCK**: intent-before-identity lock inversion on issuance versus approval; reset issuance using a credential version read before advisory wait; resend checking intent horizon before that wait; cooldown installing an insert-time deadline after conflict-row wait.

The five-path correction had matching 180 current/pre/post hashes and seven exits zero (194 unit tests passed/185 ignored, 22 lifecycle, 13 credentials, 13 tenancy, 16 email DB tests passed). These gates did not cover the remaining forced schedules and are not acceptance. Workflow `b9c62491-93c2-4ee9-9af0-9ec3206fa856` corrects these four seams and performs third/final bounded C2 review. Before source is preserved in `identity-c2-before-final.tgz`; no broad fourth-review loop is authorized by this stage. D/E, actual mail receipt and real account activation stay gated.

### C2 capped review outcome and narrow parent gate

Third/final reviewer `135205f5-9509-43f2-8566-38459362bd76` found no remaining P0/P1 but retained one **P2 BLOCK**: resend's SQL expiry filter can evaluate before an unchanged intent-row lock wait, followed by mint/mail after expiry. Existing identity-wait proof does not cover that schedule. Gates passed (195 unit/190 ignored, 27 lifecycle, 13 credentials, 13 tenancy, 16 email DB tests; seven exits zero, 180 matching current/pre/post hashes) but C2 remains unaccepted.

Parent accepted the finding for a narrow corrective proof in workflow `46eaf676-f2b4-42d4-84ac-5be2b03e67ba`: explicit database-clock recheck after locked intent read returns, plus genuine failing-before/passing-after intent-row-only wait regression. No fourth independent review is launched; parent must inspect source and executed effects before stage acceptance. Before source is preserved in `identity-c2-before-rowwait.tgz`. Validation gaps remain explicit: suspended-business redemption/same-cap retry was not actually demonstrated by the existing test, and KDF abort recovery does not prove forced timeout/maximum saturation. Those remain I1, not claims of completed proof. D/E and real delivery/activation remain gated.

### Parent C2 acceptance and D staging

Parent accepted C2 after inspecting the three-path resend patch, fresh database clock after locked-read return, forced intent-row-only regression and native failing-before output (cap count 1→2, not merely a failed coordination probe). Corrected test passed within all 28 lifecycle tests; final evidence has 195 unit passed/191 ignored, 13 credentials, 13 tenancy, 16 email DB tests passed, seven explicit exits zero and 180 current/pre/post matching source hashes. Native failure lacked a separate retained exit file and stopped before its mail-count assertion, so extra mail was not independently demonstrated by that failure. Acceptance is parent corrective-gate disposition after the capped BLOCK, **not a fourth independent clean review**.

D begins serially from accepted C2 in a separate exclusive `business-access` snapshot: **D1** invitation/admin/member authorization and managed-versus-legacy user-mutation containment; **D2** atomic settings/onboarding persistence after D1 acceptance. Each has bounded fresh read-only review and parent barrier. Additional coequal admins are not platform admins; canonical roles remain admin/accountant/cashier. Full legacy/audits/browser, KDF timeout/maximum saturation, suspended-business reset same-cap retry and external delivery prerequisites remain I1. No backend source is imported to the original checkout yet; Mohsin remains uncreated/unactivated.

## Target lifecycle/API contracts

Freeze exact field/method contracts in API docs after implementation handoffs, before frontend wiring. Proposed routes below are acceptance targets, not currently delivered endpoints:

- Signup: name/email/business name → generic accepted response, pending identity/link, no business schema allocation before approval, no pending business session. Activation/resend respects privacy/cooldown/admission quotas.
- Email setup link → explicit approval/password setup, token consumed atomically, durable idempotent provision, exactly one first admin, no auto-login. Registration rejects incomplete email configuration rather than pretending delivery.
- Existing `/api/auth/login` continues accepting `{username,password}`; new accounts use normalized email in same identifier slot. `me` adds identity/current-business/onboarding metadata with backward-compatible legacy fields. Login requires verified password-ready active identity/membership/business with completed provisioning.
- Forgot/reset: generic request, short-lived purpose-bound token, current account eligibility rechecked, password replaced under auth lock, sessions/tokens revoked and security notification queued.
- Authenticated password change: current password + new password, Origin/CSRF, same locks/revocation; require sign-in again. Sanitized session listing and revoke-other-session capability; never expose raw secrets.
- Authorized business list/switch for multiple memberships; fixed server-derived tenant context; rotate/revoke sessions and force client cache/draft boundary.
- Business-scoped team list, invitation create/resend/revoke, accept, member role/status changes. Roles admin/accountant/cashier. Current password step-up for additional admin grants and sensitive role/status changes. Preserve at least one active admin under concurrency. Existing password-setting `/api/users` mutations must not bypass new managed-account authority; keep legacy workflow separately authorized.
- Onboarding GET/save/completion: admin-only, actual business/profile settings plus completion marker atomically persisted, structural seed chart/location/settings only, QAR and tax-unconfigured policies retained. Never create stock, sales or balances to satisfy checklist.
- Account settings: own verified email/name display, password change, sessions; team settings: invitations, additional admins, role/status and last-admin explanation. No public global-business/user enumeration.

Setup/reset/invite URLs use trusted configured frontend origin, preferably fragment tokens rather than access-log query strings; clear fragment from visible history after capture, send token in POST body. No-referrer/no-store guidance applies. Tracking must remain disabled for credential emails. Mail transport must escape user-controlled HTML and reject header injection.

## Verification / release gates

1. Exhaustive source route/job pool inventory: every business handler uses authenticated context; only liveness/control-plane/preauth paths may access control pool. Invalid context fails closed. No untrusted schema identifiers or search-path mutation.
2. Two businesses with identical seeded IDs/SKUs: guessed foreign IDs, media/ETags, imports/replay, exports/reports/readiness, parallel requests, sweeps and triggers stay local. Each schema has its own full migration ledger, constraints (including 0039 repair), foreign-key namespaces, seeds and actor rows. Pool admission/leases/eviction/provision retries bounded.
3. Activation pre-login rejection, token expiry/purpose/replay/resend invalidation, duplicate requests/races, password change/reset versus login, CSRF/Origin/throttle/generic responses, email outage/retry/encrypted retention and no secret logging.
4. Invitation recipient/role/business binding, stale/deactivated inviter, foreign team IDs, ordinary-user denial, simultaneous last-admin changes, self/admin transfer, session revocation and atomic rollback/audit.
5. Fresh-context independent reviewers cover security/tenancy and regression/evidence. Fix blockers and rerun affected gates. Run **all** legacy ignored disposable-DB tests and dependency audits with normal checks: `./scripts/verify-local.sh full`. Report environment blockers honestly.
6. Browser fixture signup → local captured verification → setup → login → saved onboarding → invite/admin/user → settings/password/re-login; second-business exclusion and state transition checks. Desktop/phone, approved light/dark layout, stable tab anchors and help interactions.
7. Only after proof, submit Mohsin's pending signup in owned development runtime. Mohsin approves privately. Actual Gmail delivery remains blocked without configured Resend key + verified sender; no false sent/received/approved claims. Production requires separate reviewed rollout, all-schema backup/restore plan and explicit approval.

## Delivery prerequisites

Resend Free currently $0, 3,000 transactional emails/month, 100/day; no free overages. Reference: https://resend.com/pricing.md. Recommend a sender subdomain such as `notify.khanect.com`; adding DNS verification must preserve current website and root mail records. A sender address is not a purchased inbox. Domain verification: https://resend.com/docs/dashboard/domains/introduction.

Credentials must be supplied through private runtime environment configuration, never chat/Git. Define and document exact new environment names in component handoffs. Keep `backend/.env` untouched. Development local capture is opt-in, loopback/insecure-cookie-only and private on disk; production mode must reject it. Free provider and VPS ceilings mean admission controls are required; do not promise unlimited businesses or guaranteed delivery.


## Upgrade integration checkpoint (2026-10-02)

S1 imported the retained lifecycle/backend foundation into isolated branch `codex/kawave-upgrade/identity`, commit `400c0083390615c84bb9d6fb4ae7d57848f31e0e`, based on baseline `20d1fe1c284214a435875c5f7eeef5293a59d8d5`. [Foundation provenance](../identity-foundation-provenance.json) pins source pre/post/import hashes; business migrations 0001–0046 remain unchanged. Historical C2 results above remain bounded evidence, not a fresh combined acceptance run.

The current S1 feature work implements canonical invitations/member commands with control migration 0006, coequal admin operations, serialized last-usable-admin checks, prompt session revocation and managed local-user bypass containment. Credential change prepares bounded KDF proofs before opening an authority transaction and revalidates the presenter session plus credential version/hash under locks. Authenticated saturation remains 503. Shared capabilities and a registered-business resolver preserve pinned tenant leases; a separate authenticated quote-mail envelope binds immutable business/document/revision/snapshot/grant/delivery/recipient/expiry for S3/S5. No upstream licensed source is copied.

New real-DB fixtures cover competing demotion/leave and reciprocal removal, inactive projection as a last-admin counterexample, foreign scope and cashier denial, receipt/replay/version mismatch, revoked sessions, audit-failure rollback, legacy user compatibility, invitation role/recipient/password/replay/resend/revocation/issuer/suspension, and unchanged invitation-row expiry wait. Additional fixtures target suspended reset same-token retry and forced maximum KDF timeout/cancellation recovery. Authored tests are not passed evidence; exact source/commands/results are recorded by the scheduled validation handoff.

Foundation verification runs in the coordinator's clean detached `foundation-check` checkout at 400c008 with exclusive slot and separate `/tmp/kawave-foundation-check-target`. Feature source is excluded. S1 feature validation, independent review, S6 desktop/phone onboarding/cache acceptance, combined legacy/financial/tenant/recovery acceptance and real external delivery remain separate gates. No production credentials, protected database, actual signup/account activation or publication is touched by this lane.

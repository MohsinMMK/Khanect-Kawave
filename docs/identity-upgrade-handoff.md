# S1 identity and business access handoff

## Outcome and exact source

Foundation commit `400c0083390615c84bb9d6fb4ae7d57848f31e0e` imports the hash-pinned retained account/tenant/encrypted-mail implementation without changing historical business migrations 0001–0046. The new isolated S1 feature checkpoint implements canonical team/invitation APIs, coequal-admin safety, session revocation and shared capabilities; it also hardens credential KDF preparation and freezes authenticated encrypted quote mail for S3/S5.

Branch `codex/kawave-upgrade/identity`; worktree `/Users/mohsinkhan/Documents/Codex/kawave-upgrade-worktrees/identity`; baseline `20d1fe1c284214a435875c5f7eeef5293a59d8d5`. Main, source snapshots, other lane files, frontend, protected databases/services and environment files are untouched. No provider call, actual account activation, push or deployment occurred. Conceptual reference study used pinned Meteroid/Midday patterns; no licensed source was copied.

## Foundation results and resource release

Coordinator grant `foundation-exact-commit-validation-02` executed through `heavy_slot.py identity -- python3 /tmp/kawave-s1-foundation-validation.py`. Clean detached `/Users/mohsinkhan/Documents/Codex/kawave-upgrade-worktrees/foundation-check` remained at 400c008 before/after, target `/tmp/kawave-foundation-check-target`, two build jobs, database test threads one. All commands from its `backend/` returned zero:

```sh
cargo fmt --all -- --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo test --locked live_tests_credentials -- --ignored --test-threads=1
cargo test --locked live_tests_lifecycle -- --ignored --test-threads=1
cargo test --locked live_tests_tenancy -- --ignored --test-threads=1
cargo test --locked email::live_tests -- --ignored --test-threads=1
```

Results: 195 unit tests passed / 191 ignored; credentials 13, lifecycle 28, tenancy 13 and email 16 real-DB tests passed (70 total). No owned test container remains; the same incumbent IDs/ports 55200/55201 were present before/after. The runner removed its owned heavy-slot lock on completion. [Manifest](identity-foundation-validation.json) records exact command arrays, elapsed seconds, log SHA-256, source cleanliness and container inventory. Full logs are `/tmp/kawave-s1-foundation-validation-400c008/`. Foundation gate completion is not independent acceptance or combined release certification; coordinator owns acceptance/propagation.

## Feature checkpoint and next tests

Feature changes are excluded from the foundation evidence. Coordinator grant `identity-feature-validation-03` completed the commands below against HEAD `3b23f3c8243a31b76b0a46f099056e2f054a3587` plus the exact four-file correction hashes recorded in [feature manifest](identity-feature-validation.json). Formatting, Clippy, 200 unit tests, 12 business-access/configuration + 13 credential + 29 lifecycle + 13 tenancy + 16 email disposable-DB tests passed (83 DB total), plus one forced KDF saturation/timeout/cancellation/recovery test. Source hashes and incumbent Docker inventories were identical before/after. No owned container or heavy-slot lock remains. Earlier authored test failures (incorrect stock table and saturation code expectations) and SQLx/Clippy compile corrections are preserved in `/tmp/kawave-s1-feature-validation/`; they are not suppressed or claimed as passes. This feature gate is not independent review or combined release certification.

Current source includes eight ignored business-access tests: last-admin demotion/leave race, reciprocal removal, scope/replay/version/revocation/atomic rollback/legacy compatibility, invitation purpose/fixed role/suspension/issuer/replay, unchanged invitation-row expiry wait, resend and existing-identity password preservation, inactive local-admin projection, and registered-business pool clone/pinned transaction/schema-selector rejection. Additional ignored tests target suspended-reset same-token retry and forced four-worker KDF saturation/30-second timeout/cancellation recovery. Four quote crypto unit tests cover binding transplants, tamper/key/expiry/purpose confusion and privacy. These fixtures passed in the recorded feature run; independent acceptance remains required.

The feature runner used `/tmp/kawave-foundation-check-target`, two jobs, threads one, and exact commands:

```sh
cargo fmt --all -- --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo test --locked live_tests_business_access -- --ignored --test-threads=1
cargo test --locked kdf_forced_maximum_saturation_timeout_and_cancel_recovery -- --ignored --test-threads=1
cargo test --locked live_tests_credentials -- --ignored --test-threads=1
cargo test --locked live_tests_lifecycle -- --ignored --test-threads=1
cargo test --locked live_tests_tenancy -- --ignored --test-threads=1
cargo test --locked email::live_tests -- --ignored --test-threads=1
```

Coordinator must schedule aggregate `./scripts/verify-local.sh full` on the exact combined HEAD, historical compatibility, restore, tenant/financial/browser/real-delivery gates and fresh independent review. No independent final review has happened for this checkpoint.

## Shared interfaces and requests

[Contract v1](upgrade-contract-v1.md) contains exact managed context/registered-business lease, capability strings, safe conflict envelope, member routes and frozen quote sealing/opening API. S3 seals subject/text with raw approval URL under existing key and all immutable binding fields, then enqueues S5's SealedNotification in the grant transaction. S3 must implement a fresh locked dispatch guard and post-lock live expiry; S5 owns dedicated PDF transport/attachments/uncertainty/terminal ciphertext purge. No lifecycle transport rewrite is required. S6 consumes [API details](api.md#managed-business-access-upgrade-s1) and owns all UI/cache/draft/onboarding presentation.

Control migration 0006 is consumed. No S1 feature environment variable is added. Retained foundation configuration names are `KHANECT_REGISTRATION_ENABLED`, `KHANECT_EMAIL_MODE`, `KHANECT_PUBLIC_APP_URL`, `KHANECT_EMAIL_FROM`, `KHANECT_RESEND_API_KEY`, `KHANECT_EMAIL_OUTBOX_KEY`, `KHANECT_EMAIL_SPOOL_DIR`; defaults keep signup/mail closed. Real delivery requires separately configured private provider credentials/verified sender; no values were requested or used here.

**Essential persistence follow-up authorized by parent:** S1 now owns and implements the narrow transactional settings refactor, managed business_setup domain/HTTP modules, migration 0065 and dedicated settings fixtures. GET/PUT `/api/business/onboarding` and POST `/api/business/onboarding/complete` take expected_version/idempotency plus SettingsPatch. Response `{business_id,settings}` includes configuration version, completion and optional issuer contacts/document defaults. Existing PATCH settings stays compatible. Me/login/switch uses stored completion; QAR/tax scope and operational postings are preserved. Four new real-DB fixtures test persistence/replay/metadata/no postings, admin CAS race, atomic audit rollback and cashier/revoked/legacy access. These four fixtures passed in the feature run above; independent acceptance is pending.

**Shared integration dependencies:** Parent requests S4 HTTP mounting and S5 production transport/worker bridge. S4 pinned service commit `da8279245700e5ded777935e5488bc110ce35448` is absent from this branch; S5 service commits `11e77b2`/`7eeb977` and S2 snapshot types likewise require controlled import. S1 will own credit HTTP/mounts and separate email/document transport/runtime files; S4/S5-owned service files remain unchanged unless their owners supply a narrow correction. Shared mounts cannot be compile-accepted against absent dependencies. Coordinator remains final integration owner.

Native outbound parent messages have repeatedly returned `An earlier turn submission is not yet confirmed` or 503; delivery of those messages is not claimed. This handoff and branch are the durable relay for foundation result/slot release/contracts and follow-up requests.

**Prepared shared payment mounting patch:** `/tmp/kawave-s1-payment-http-mount.patch` and JSON manifest target exact S4 `8faca2d01efd2175a3b4c23bade6c7dde3d0fe30`; `git apply --check` passed. The seven shared files add only capabilities/Me metadata, credit handlers, cashier balance-pointer redaction and six route mounts. It is source preparation, not compile acceptance. Payment tests already live under `domain::subledger::live_tests_payments_upgrade` (ten ignored); the initially proposed root registration was cancelled and removed.

**Frontend contract:** `/tmp/kawave-s1-frontend-contract-v1.json` gives saved onboarding/profile/default shapes and the additive server context assertion being implemented next. Rich customer/PO/reference mutation DTOs remain S2-owned.

**Delivery integration:** `/tmp/kawave-s1-document-transport.rs` and `/tmp/kawave-s1-document-dispatch-guard.rs` prepare the required-PDF provider adapter and canonical fresh source guard. `/tmp/kawave-s1-dispatch-lock-requirement.json` documents the S5-owned service correction required to retain source locks through the bounded provider call while writing the durable dispatch marker separately; committing guard locks before send does not satisfy stronger revoke/revise serialization. These files require controlled dependencies, scheduling and measured integration tests; real provider calls remain prohibited in implementation.

## Accepted scoped context follow-up (development evidence)

Source after `bbc2b9f12c6b55a8a22c811e9a9e7d0aaf986369` adds the frozen `business_context` object and `X-Kawave-Business-Context` comparator. Current cookie/session/membership resolves before comparison; headers never select pools. Actual server-session, canonical role and credential/membership versions bind the opaque key. Tests prove switch/Me agreement, stale old-UI GET/PATCH rejection before writes, successful current-context save, old-cookie revocation, managed metadata isolation and legacy login/Me/omission compatibility.

The same coordinator grant ran `cargo fmt --all -- --check`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked`, `cargo test --locked live_tests_business_access -- --ignored --test-threads=1`, and `cargo test --locked live_tests_credentials -- --ignored --test-threads=1` from identity/backend. All returned zero:202 unit tests,14business/context and13credential real-DB tests. [Context manifest](identity-context-validation.json) pins every source hash; before/after sources and incumbent Docker inventories match. No owned container or shared lock remains. This bounded follow-up reuses prior full feature evidence only for unchanged components; it is not a fresh full aggregate or independent review.

[Frontend contract](identity-frontend-contract-v1.json) provides exact saved configuration and context API shapes. [Narrow S4 mount patch](integration-patches/payment-http-mount.patch) applies only to S4 exact8faca2d01efd2175a3b4c23bade6c7dde3d0fe30 (source apply-check passed, compile acceptance pending). No duplicate payment test registration exists; list the ten existing nested tests at runtime.

**Remaining coordinator dependencies:** Controlled S2/S3/S4/S5 owned-source imports into identity are absent. S1 is ready to mount/compile the prepared payment/quote/artifact routes and required-PDF transport/canonical guard/runtime after those imports. S5's held-authority-through-send correction and concurrent source-revocation tests are required before enabling the prepared worker. Partial provider/runtime source drafts live only under `/tmp`, are uncompiled, and do not count as completion. Aggregate `./scripts/verify-local.sh`/full, independent review, browser/real-delivery/load/restore/publication remain coordinator gates, deliberately not run outside this S1-only grant. No new environment variable is required by the committed S1 context/configuration source; draft document runtime proposes explicit disabled-by-default enable/renderer variables only.

## Shared route packet after slot handback

S1 remains clean at the tested context source while dependencies are coordinator-controlled. [Combined prepared patch](integration-patches/combined-http-registration.patch), [prerequisites and SHA](integration-patches/combined-http-registration.json) target context commit9431368; only `git apply --check` has passed. The patch registers S3/S5/S4 library/HTTP interfaces, credit/balance and seven artifact/delivery routes, explicit deterministic dependency injection and S1 runtime/canonical guard drafts. It is not applied or compiled; it requires the listed current owned dependency imports. Quote staff routes are merged before staff Origin middleware; only the resource-bearer public router is merged after that middleware. No global Origin exemption is introduced, and its existing private/no-referrer/nosniff/error/body-bound guarantees remain. Existing nested quote and payment test registrations are retained.

S5 latest04969c3 owns the production required-PDF provider bridge. S1's draft now consumes it, discarding the competing transport draft and duplicate quota reservation. [Dispatch lock/admission request](integration-patches/dispatch-lock-requirement.json) requires S5 owner reconciliation of source locks held through bounded send and quota admission before the final live-expiry check, without double reservation or burning attempts merely on budget exhaustion. S1 additionally needs a live post-lock DB-clock quota API under contention; existing caller-time reserve_quota is not claimed to prove this gate. Main startup/image configuration is deliberately pending those safe integration boundaries and measured tests. No worker/provider/container-renderer was activated or external provider called.

Current slot release report `/tmp/kawave-s1-slot-release.json`: active command none, no failure being fixed, lock absent, no owned containers, only incumbent ports55200/55201. S4 may receive the next grant. Native parent outbound notification still returns `An earlier turn submission is not yet confirmed`; branch/docs and final-turn notification are the durable relay.

## S1 mail-clock follow-up (scoped validation completed)

The quota contention finding now has S1 source: `email::reserve_quota_live` samples the DB clock in a separate statement after the durable per-service row lock. Lifecycle production drain consumes it; explicit timestamp-directed reserve remains compatible with deterministic window simulations. S5 should consume the new live API in its reconciled admission boundary; no second quota engine is introduced. A new ignored real-DB fixture observes the waiter's PostgreSQL Lock state, releases the actual pacing-row lock, and requires reservation/event timestamps at or after release. The latest source was formatted and `git diff --check` passed. Compile/unit/email17DB follow-up remains unrun because S4 owns the heavy slot. Earlier feature/context manifests do not cover this source change; coordinator must schedule its exact-commit gate and owner review. No environment variable is added.

Static follow-up after d0b9f1c: shared mount signatures are unchanged on S3 54156049/S4 ad7e29a/S5 8850f73; runtime draft fixture now uses actual `DatabaseState::Missing`. S5 dirty held-source transaction change follows required source-before-delivery order but quota admission remains after the guard/marker and the provider fixture references nonexistent `email_quota_events`; correction was returned through parent, with `email_send_events` as the current retained table. Ordinary S2 snapshot capture and S3 quote issue still freeze null issuer contacts despite saved S1 configuration; owners must consume `to_jsonb(shop_settings)->>'business_address'/'business_phone'/'business_email'` in future issue snapshots while preserving old immutable bytes. These are explicit observed integration gaps, not fresh acceptance claims. S2 was assigned fresh tenant migration0069; canonical optional accepted_offer DTO/init/display fixes remain owner work.

Further static packet correction: legacy-public is registered in `kawave_control.legacy_business`, not in managed `businesses`. The prepared worker now enumerates both registries and the canonical legacy guard locks/verifies its explicit public-schema row; managed guards still require ready status and exact directory schema. Real managed/legacy dispatch/cross-schema tests remain required after controlled imports; an apply-check is not runtime evidence.

## Quota-clock admission gate and explicit slot release

Coordinator grant `identity-live-quota-validation-05` ran through `heavy_slot.py identity -- python3 /tmp/kawave-s1-feature-validation.py quota-live-clock fmt clippy unit email_list email` against exact clean HEAD `0fb85d63808eedcbcc2bdc02947d934e07f4b433`, containing backend quota fix `d0b9f1c4e69d043420ba959c65c3a96291d2096a`. All commands below returned zero from `identity/backend`, with target `/tmp/kawave-foundation-check-target`, two build jobs and one DB test thread:

```sh
cargo fmt --all -- --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo test --locked email::live_tests -- --ignored --list
cargo test --locked email::live_tests -- --ignored --test-threads=1
```

202 unit tests passed and 208 were ignored. The ignored email list contained exactly17 tests, then all17 passed, including `production_quota_clock_is_sampled_after_real_row_lock_wait`. [Quota manifest](identity-quota-validation.json) records clean unchanged HEAD/status, identical tracked/untracked source hashes, exact command arrays, durations and log hashes. Original manifest SHA-256 is `e1770febaefcaf26ec5d1ce12d0e31ae6acb56a170c0cec964943c327f368ad1`; logs remain `/tmp/kawave-s1-feature-validation/quota-live-clock/`. All owned test databases were removed; the same two incumbent container IDs and ports55200/55201 remained before/after. The runner exited0 and removed the shared heavy-slot lock. **S1 explicitly releases the heavy slot; there is no active S1 heavy command or failing gate being repaired.**

This result replaces the prior pending quota compile/unit/email17 gate; it does not compile the prepared combined route packet or validate S5's current dispatch correction. Coordinator-controlled assembly, combined resource/authorization/financial/browser/restore checks and independent review remain pending. No production provider, protected database, new environment variable, remote push or deployment was used. The parent outbound notification again returned `An earlier turn submission is not yet confirmed`; this evidence commit is the durable relay.

## Narrow combined-source tenant inventory correction

Parent returned combined `3d2bc926` unit failure to S1: document delivery's reviewed `authorized_document(state: &AppState, user: &AuthUser, ...)` correctly resolves `user.tenant_pool(state)`, but the existing spelling inventory accepted only `tenant_pool(&state)`. The narrow correction accepts either AuthUser method-call spelling; it does not allow a free `tenant_pool(state)` call, another state selector, direct database/control-pool access, or search-path mutation. Existing module coverage threshold and control-plane exclusions remain. New pure regression `route_pool_inventory_accepts_borrowed_state_and_rejects_pool_bypasses` covers both accepted spellings and negative cases, including a valid lookup combined with a bypass. Static inventory remains bounded source evidence rather than behavioral tenant isolation proof.

Non-compiling `rustfmt --edition 2024 backend/src/live_tests_tenancy.rs` and `git diff --check` passed. Lightweight read-only spelling checks passed14 positive/negative cases and all20 identity/23 combined business HTTP modules, recorded at `/tmp/kawave-s1-tenant-inventory-followup.json`. This mirror is not Rust test execution. Coordinator is importing the correction and owns the actual targeted Rust fixture, corrected combined units, resource scheduling and final independent review. No protected DB/service, other lane source, heavy test run or environment variable was changed.

## Actual API startup runtime wiring packet

Parent returned combined7054d44 startup gap: actual `main.rs` used deterministic `app(state)` and did not inject the configured renderer or start the document worker. [Startup source patch](integration-patches/startup-runtime-wiring.patch) and [exact prerequisites/hash manifest](integration-patches/startup-runtime-wiring.json) target7054d441d80eef6da240de477b6b61b2708473b6. The three-file patch constructs existing DocumentRuntime before background jobs, injects app_with_document_runtime, and starts one explicitly enabled worker after listener bind. Renderer-only exports remain possible with provider transport disabled; malformed explicit configuration fails closed with generic logging. Existing router middleware, scopes and transport source are unchanged.

A watch shutdown channel stops new document units while an active bounded unit can finish durable acknowledgement. Main owns/joins its worker handle after HTTP graceful shutdown, with90second drain cap and cancellation preserving existing uncertain-marker recovery. Pure regression `document_runtime::tests::worker_shutdown_wakes_without_database_or_dispatch` is authored. The packet updates development guidance for existing renderer/enable flags and local/mail requirements; no new environment variable, actual credential, environment-file change, provider request or production activation occurred. Non-compiling rustfmt (skip_children for temporary source) and `git apply --check` against the actual combined checkout passed; Rust compilation/unit/PDF/browser acceptance remain coordinator-scheduled. S1 backend source stays at its validated branch plus tenant inventory correction; this packet must actually be applied and checked in combined before acceptance.

## Supported local already-ready tenant migration CLI

Parent assigned the persistent Mobitron0071 gap and approved source7172e2376b83226ae4c83745c6acb2b286f55733. New `local_business_upgrade` library plus `khanect-migrate-business` operator binary implements default dry-run/explicit backup-and-pause-gated apply for one canonical managed UUID. It uses a literal loopback target supplied only through `KHANECT_LOCAL_MIGRATION_DATABASE_URL`, confirms database/port/latest version, rejects protected targets/URL schema options, resolves the exact ready control mapping, pins a dedicated schema connection, takes the existing provision advisory lock, protects/rechecks the registry row, validates checksum/contiguous clean ledger and runs existing `migrate_business_on`. No provision/seed/bootstrap/control/public migration path is invoked. Control/public ledgers are rechecked unchanged; target after ledger must match all compiled migrations.

[Operator usage and backup/rollback gates](local-business-upgrades.md) explains current complete private dump/hash/readability after coordinated form pause, source/binary freeze, explicit expected71, and public+managed verification. The backup header/hash/private-file check is not a completeness/restore claim. No actual durable environment, database, Mobitron account/data, volume, source launcher, real credentials or provider was changed. Historical migration files are untouched.

Authoring uses the existing identity lane's older source; `/tmp/kawave-s1-local-business-upgrade.patch` plus hash/prerequisite manifest `/tmp/kawave-s1-local-business-upgrade.json` deliberately target exact7172e23 and passed `git apply --check` in the coordinator checkout. The identity branch itself bundles older migrations and cannot supply the accepted71 production/local CLI binary until controlled base import. Coordinator must apply the five-file source patch on7172e23 before scoped validation, rather than accidentally compiling65 or newerunaccepted72 from another branch/shared target. New source/guard/disposable regressions are authored; non-compiling rustfmt and whitespace checks passed. Heavy compile/unit/DB validation is queued after S4grant s4-date-foundation-18. Scope/test commands are in the usage document; independent review and current-volume backup/pause approval precede any Mobitron apply.

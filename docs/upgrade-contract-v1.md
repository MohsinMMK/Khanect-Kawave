# Kawave upgrade contract v1

Interface v1 follows the parent-approved capability separation, migration blocks and lock order. Baseline: `20d1fe1c284214a435875c5f7eeef5293a59d8d5`. These are integration targets; source implementation and evidence are tracked separately. Product-specific snapshot fields remain S2-owned; artifact/delivery details remain S5-owned. Existing payloads and role policies remain compatible.

## Authorized business and capabilities

Staff handlers accept `AuthUser` resolved from hashed session cookies and call `user.tenant_pool(&state)?`. Managed `TenantContext` carries `ManagedSessionMeta { session_id, identity_id, business_id, actor_user_id, canonical_role, credential_version: i32, membership_version: i32 }` plus lease-pinned pool/schema. Legacy business ID is `legacy-public`; canonical managed role `admin` aliases domain `owner`. Client business IDs are selection hints, never membership proof; schema identifiers are never request fields. Cached pools never authorize roles.

S1 adds `AuthUser::require_capability(Capability) -> Result<(), AppError>`. Initial capability variants: `SalesDocumentRead`, `SalesDocumentWrite`, `SalesDocumentIssue`, `CustomerPaymentRecord`, `SupplierPaymentRecord`, `CorrectionIssue`, `DocumentExport`, `FinancialExport`, `DeliveryRequest`, `MemberManage`, `BusinessConfigure`, `CreditOverride`. All staff may use the three sales capabilities/customer payment. Owner/accountant may use supplier payment/correction/financial export. Owner/admin may manage members/configure business/override credit. DocumentExport/DeliveryRequest additionally enforce document-kind and projection restrictions so cashier access never exposes purchase/cost/financial data. Existing cashier sales-return permission survives and is distinct from standalone correction issuance.

`MeResponse` retains existing fields and adds `capabilities: Vec<Capability>`; capability strings are snake_case. Frontend uses capabilities for presentation only; server checks remain mandatory.

Public quote handlers may call S1 helper:

```rust
pub async fn resolve_registered_business(
    state: &AppState,
    business_id: &str,
) -> Result<RegisteredBusinessLease, AppError>;
```

The helper validates UUID, resolves only a registered ready managed business through control-plane directory and TenantRegistry, and returns its pinned lease. Explicitly registered `legacy-public` uses the fixed connect-time-pinned public pool. `RegisteredBusinessLease` exposes `business_id()`, `pool()` and `schema()`; managed leases stay alive across clones/transactions. It accepts no schema. Resolving a business grants no access: S3 must validate token shape, hash, purpose, recipient, resource, revision, current status/expiry/revocation inside that lease before read/mutation. Anonymous audit writes may use the already-nullable `audit_events.actor_user_id = NULL` with explicit external evidence, never fabricated staff IDs.

## Mutation identity and conflicts

Version fields use `i32`, matching existing sales-work and membership versions. Request keys preserve current 1–80 trimmed-character validation. Every new retryable mutation accepts:

```json
{"expected_version": 1, "idempotency_key": "client-generated-key"}
```

Membership APIs use the descriptive existing authority name `expected_membership_version`. Server computes SHA-256 over normalized typed command data, business, actor and operation; no client-supplied request hash is trusted. Keys are scoped to business plus actor plus operation. Same authorized key/hash returns committed safe response; same key/different command conflicts. Secret inputs (password/token) are excluded from persisted hashes and require independent proof before replay. A cached replay never bypasses current authorization.

Keep the existing error envelope, with optional safe conflict detail:

```json
{"error":{"code":"version_conflict","message":"resource changed; reload and retry","details":{"current_version":2}}}
```

Codes: `unauthenticated` 401; `forbidden` 403; `not_found` 404 for inaccessible scoped resources; `validation_failed` 400; `version_conflict`, `last_active_admin`, `idempotency_mismatch` 409. Infrastructure saturation stays 503, not a misleading authentication failure. No foreign resource/version evidence in error responses.

## Document, settlement, delivery and artifact boundaries

S2 owns canonical document DTO/snapshot and its deterministic serialization. Cross-lane identity is `{business_id, resource_kind, resource_id, revision: i32, snapshot_sha256}`; money stays decimal strings, currency `QAR`, posted financial and tax behavior unchanged. Quote acceptance freezes terms/prices/identities; it never posts stock/revenue/AR or implicitly reserves. Existing fulfillment posts sale once through current financial engine.

Document state, settlement state and delivery state are separate fields/services: receiving or sending an email is no financial posting; provider acceptance is no recipient receipt. Residual customer AR derives from allocations/credits/returns, separately from supplier AP. S2 and S4 publish concrete state enums with backward-compatible views rather than introducing a second ledger.

S5 artifact identity extends snapshot identity with `{artifact_id, template_id, template_version, media_type, content_sha256, byte_length}`. A delivery request binds exact artifact, recipient and requested document revision; regenerating for a new revision produces another identity, never mutates previous bytes.

S5 owns a **dedicated document transport** (`document_delivery::transport`), verified PDF attachments, provider disposition and queue/lease/retention policy. Lifecycle `email::EmailTransport` and its existing encrypted envelopes stay compatible; document attachments do not require a lifecycle transport change. A transport timeout/disconnect after possible acceptance is `Uncertain`, never safely-unsent retry. Provider acceptance records a provider ID, not confirmed recipient delivery. No real provider experiment is authorized.

### Frozen encrypted quote notification interface

S1 implementation: `backend/src/email/quote_notification.rs`, re-exported from `email`. No dependency on S5 or S3 modules, no database migration and no new environment variable. Use the existing separately configured email outbox key via `state.lifecycle.resolve_mail()` and the returned `MailCtx.key`; key and plaintext stay in memory.

```rust
pub struct QuoteNotificationBinding {
    pub business_id: String,
    pub document_id: String,
    pub revision: i32,
    pub snapshot_sha256: String,
    pub grant_id: String,
    pub delivery_id: String,
    pub recipient_email: String,
    pub expires_unix: i64,
}
pub struct QuoteNotificationContent { pub subject: String, pub text: String }
pub fn seal_quote_notification(
    key: &[u8; 32], binding: &QuoteNotificationBinding,
    content: &QuoteNotificationContent,
) -> Result<String, /* sanitized crypto error */ CryptoError>;
pub fn open_quote_notification(
    key: &[u8; 32], expected: &QuoteNotificationBinding,
    sealed: &str, observed_unix: i64,
) -> Result<QuoteNotificationContent, CryptoError>;
```

The envelope is AES-256-GCM with random nonce and authenticated associated data containing domain/version/purpose `kawave-notification-v1`/`quote_approval` plus **every binding field**. Ciphertext moved to a different business/document/revision/snapshot/grant/delivery/recipient/expiry cannot decrypt. Lifecycle ciphertext cannot be reinterpreted as a quote envelope. Both binding and plaintext have redacted Debug; plaintext content deliberately has no Serialize implementation. The encrypted subject/text contain the raw approval link; neither raw token, link, plaintext nor key enters DTOs, errors, request hashes, audit or logs.

S3 creates a server-side delivery ID and recipient-bound grant, freezes snapshot and expiry, seals the notification, then invokes S5 `repository::enqueue(tx, access, snapshot, request, Some(&SealedNotification { delivery_id, envelope, grant_id, revision }))` **in that same tenant transaction**. Persist only ciphertext and safe immutable bindings. On retry preserve the original snapshot/recipient/grant/delivery binding; never regenerate from mutable party data. S5 clears ciphertext on terminal and expiry paths.

S3's `DispatchGuard` reconstructs the expected binding exclusively from the locked current grant, quote revision and S5 claim. It rechecks grant/recipient/revision/revocation/ready business and obtains live database time **after lock waits** before opening. Crypto success does not authorize delivery. Guard returns S5's `Send(PreparedMessage { subject, text })` only after those checks; other states suppress. S5 then adds its checksum-verified immutable attachment and calls its dedicated transport. This guard is mandatory, with no permissive default. A safe S5 failure maps crypto details to integrity/suppression; never include ciphertext or plaintext in logs.

S1 unit gates cover round trip, all eight binding transplants, expiry, wrong key, tamper, lifecycle-envelope confusion, header/identity bounds, random nonce and Debug privacy. S3/S5 must add real transactional tests for enqueue rollback, stale revision/grant suppression, post-lock expiry, terminal ciphertext purge and uncertain transport; these remain separate from crypto unit evidence.

## Team commands and lock order

Initial routes: GET `/api/business/team`; POST `/api/business/invitations`; POST `/api/business/invitations/{id}/resend`; POST `/api/business/invitations/{id}/revoke`; PATCH `/api/business/members/{identity_id}`; POST `/api/business/leave`; POST `/api/auth/invitations/accept`; POST `/api/auth/invitations/inspect`. Team records expose invitation/member IDs and versions, role/status/email/display name/expiry, never raw capability, token hash or credential data. Sensitive admin/role/status changes require current-password proof. Managed legacy `/api/users` mutations are denied; legacy public users retain existing APIs.

All leave/remove/demote/admin grants serialize on one business row. Order: email advisory lock if needed; all involved identity-auth advisory locks sorted by identity; business FOR UPDATE; invitation/member rows; session/projection/audit writes. Revalidate current actor identity/session/membership/credential versions and ready business under locks. Last-active-admin count and mutation occur in the same transaction. Preserve actor rows and attribution history; synchronize canonical membership, projected role/status, session revocation and audit atomically in the pinned schema transaction.

Invitation recipient/business/fixed role/issuer membership version are immutable bindings. Resend/revoke invalidates old capability. Redemption rechecks issuer active-admin, recipient identity proof, current ready business, live-clock expiry after waits and conditional single consume. Existing password-ready identity cannot have its password replaced by invitation. New identities can choose their own password after email proof. No automatic login after setup/accept.

## Audit and frontend cache

Staff audit evidence includes server business, actor, action/resource, prior/new versions, safe normalized command summary and idempotency identity. External quote evidence includes `actor_kind: external_recipient`, token record ID (not token/hash), exact quote/revision/snapshot, recipient-bound evidence and approval instant. Sensitive data never enters audit payloads.

S6 clears Query cache and sale draft on login/logout/business switch/access loss; query keys include business ID. Business switch rotates/revokes old session and CSRF before loading another workspace. Lost authority fails closed; UI capability flags are no substitute for server enforcement.

## Approved migration registry

Preserve baseline through business 0046. Foundation business 0047/0048, control 0001–0005. S2 0049–0052; S3 0053–0056; S4 0057–0060; S5 0061–0064; S1 0065–0068 and control 0006–0009. Each lane owns only its reserved SQL. Unused numbers remain gaps. S1 mounts shared modules/routes/dependencies. Historical checksums remain unchanged.

## Verification boundary

Contract approval/source implementation/unit checks/disposable DB checks/independent review/browser/real delivery/release are distinct evidence. Cross-business, invite schedules, last-admin concurrency, reset suspension retry, bounded KDF, pinned transactions and legacy compatibility require real assertions. Heavy checks are scheduled by coordinator. No provider/payment/SMTP/production experiment. Final aggregate checks and publication remain coordinator-owned on the exact combined commit.


## Essential business configuration API (S1, frozen)

S1 backend and S6 UI share persisted setup; optional guided-onboarding polish is deferred. GET `/api/business/onboarding` returns `{business_id, settings}` for the active managed admin. PUT on the same path saves and POST `/api/business/onboarding/complete` saves plus marks completion. Both take `{expected_version:i32,idempotency_key:string,settings:SettingsPatch}`. The server derives business/actor; no schema or business selector is accepted. These routes have Origin/CSRF and fresh locked canonical admin/session/credential/projection checks. No current password is required for basic business profile edits; credential/member authority still has its own step-up requirements.

Existing `/api/settings` GET/PATCH payloads remain compatible. Both managed and legacy patch now lock read/merge/update/audit in one transaction; managed patch additionally locks/revalidates current authority and synchronizes the directory display name. New saves are optimistic/versioned/idempotent and reauthorize before replay. Concurrent same-version admin saves have one winner. A failed audit rolls back settings/version/completion/directory name/receipt. No documents, stock, money or accounts are created to satisfy setup.

`ShopSettings` keeps prior fields and adds `configuration_version:i32`, `onboarding_completed_at: RFC3339|null`, optional `business_address`, `business_phone`, `business_email`, and `document_template_default: simple|detailed` / `document_paper_default: a4|a5|thermal`. Initial version is 1, defaults simple/a4, completion and contacts null. SettingsPatch accepts optional contact/default fields plus prior shop_name/business_profile/capabilities/warranty/tax flags. Omission preserves fields; an empty contact string clears that contact. Bounds: address 2000 chars (line breaks allowed), phone 80, email 254 valid email; templates/paper use fixed enums. Email is optional business contact, never a required walk-in customer email. QAR/tax-calculation/compliance scope is unchanged.

Completion stores the first successful server clock instant; later settings saves preserve it. `/api/auth/me`, managed login and business switch report `onboarding:{managed:true,complete:<stored marker exists>}`. Capability flags and completion do not certify accounting readiness. S6 clears caches/drafts on business boundaries and derives explicit artifact selection from these defaults when creating a new artifact/delivery; persisted artifact/quote snapshots never silently change after settings edits.

S1 tenant migration `0065_business_configuration.sql` owns these columns. S2 must consume `business_address/phone/email` when freezing future issuer snapshots (a narrow interface request); existing immutable snapshots are preserved. No new environment variables or jurisdiction fields are added.

## Server context assertion and UI cache contract (S1/S6, frozen)

Me, login and switch add `business_context:{business_id,identity_id,credential_version,membership_version,context_key}`. Managed identity and versions come from the freshly authorized session/directory; legacy identity/versions are null and business is `legacy-public`. `context_key` is opaque lowercase SHA256 v1 binding identity kind, canonical business/identity/actor, actual server session ID, role and credential/membership versions; it is not a bearer, schema, pool selector or replacement authorization. No plaintext token/hash/session ID is exposed in this object.

New S6 authenticated requests send `X-Kawave-Business-Context: <context_key>`. The AuthUser extractor resolves and verifies current cookie/session/membership first, then compares the assertion before the handler/CSRF check. Malformed/duplicate/mismatching assertions return HTTP409 `business_context_changed` without alternate-business data. No header can select another pool/business/schema. Absence preserves existing clients; the new S6 wrapper always asserts its current key. Bootstrap Me omits the assertion to recover the current context. A switch sends the current key and applies the returned new key only after success. A request sent with a switched cookie and old UI key fails409; UI must also discard late responses that completed under the previous context before switching. Cache/draft keys include the authoritative context; logout/login/switch/401/409 discard old contexts. Metadata is for isolation, never an instant revocation cache: every server request rechecks live authority.

The persisted configuration API above remains unchanged. S2 owns rich customer/supplier contact DTOs, customer PO/document references and future immutable issuer snapshot consumption; S1 owns business settings/defaults and shared mounting. Fields are optional for ordinary retail and supplier AP remains distinct from customer AR.

## Shared mail quota clock follow-up (S1)

Production lifecycle dispatch uses `email::reserve_quota_live(pool,&QuotaConfig)`. It locks the same durable lifecycle service row first, then samples `clock_timestamp()` in a separate statement before pacing/window/event decisions. Timestamp-directed `reserve_quota(pool,quota,clock)` remains for explicit simulations/compatibility; S5 production provider/admission must consume the live API. This adds no budget, provider account, credentials or environment variable. It does not solve S5 source-lock/admission sequencing by itself. The new real row-lock contention fixture requires scheduled execution; this follow-up is excluded from prior accepted feature/context evidence.

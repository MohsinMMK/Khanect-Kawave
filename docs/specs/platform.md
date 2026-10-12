# Platform: identity, businesses and shared contracts

Governs: account lifecycle, sessions, business membership and switching, capabilities, idempotency and conflicts, business context assertion, client cache fencing, encrypted quote notifications and business onboarding configuration.
Implemented in: `backend/src/auth/` (`capabilities.rs`, `business_context.rs`, `lifecycle.rs`, `credentials.rs`, `managed.rs`, `extract.rs`), `backend/src/tenancy.rs`, `backend/src/domain/business_access.rs`, `backend/src/domain/business_setup.rs`, `backend/src/http/auth.rs`, `backend/src/http/business_access.rs`, `backend/src/http/business_setup.rs`, `backend/src/email/`, `backend/control_migrations/`, `frontend/src/lib/session-runtime.ts`, `frontend/src/lib/http.ts`, `frontend/src/lib/session-workspace.tsx`, `frontend/src/lib/use-business-action.ts`, `frontend/src/lib/use-business-mutation.ts`, `frontend/src/lib/account-lifecycle.ts`
Related: [architecture](../architecture.md), [api](../api.md), [development: environment variables](../development.md#environment-variables), [operations](../operations.md), [quotes](quotes.md)

## Businesses and tenancy

- Each managed business has its own PostgreSQL schema and a pinned SQLx pool. The control plane (`kawave_control`) holds identities, businesses, memberships, sessions, invitations, lifecycle intents and the email outbox.
- The original `public` schema is registered as the legacy business `legacy-public`. Legacy username users, hashes and history are preserved.
- Staff handlers take `AuthUser` (hashed session cookie) and call `user.tenant_pool(&state)?`. Schema names come only from internally generated UUIDs; no request field, header or business ID ever selects a schema or pool. Invalid context fails closed and never falls back to the legacy business.
- This is application tenancy, not a PostgreSQL privilege boundary: the runtime DB role can read all schemas.
- `resolve_registered_business(state, business_id)` (public quote and invoice routes) accepts only a valid UUID of a registered ready business, or `legacy-public`; anything else is 404. Resolving grants no access; the route must still validate its own token.

## Roles and capabilities

Canonical membership roles are `admin`, `accountant`, `cashier`. `admin` maps to the domain role `owner`. There is no platform super-admin; additional admins are coequal business admins.

| Capability | Owner/admin | Accountant | Cashier | Per-person |
| --- | --- | --- | --- | --- |
| `sales_document_read`, `sales_document_write`, `sales_document_issue`, `document_export` | yes | yes | yes | no |
| `financial_export` | yes | yes | no | no |
| `member_manage`, `business_configure`, `credit_override` | yes | no | no | no |
| `price_override` (change item prices on a sale, quote, order or trade-in; replace a promotion with a manual discount) | yes | yes | no | accountant off; cashier on |
| `backdate` (record sales and payments on an earlier date) | yes | yes | no | accountant off; cashier on |
| `sale_return` (take returns and refund customers) | yes | yes | yes | accountant, cashier off |
| `customer_payment_record` (customer payments, deposits and deposit refunds) | yes | yes | yes | accountant, cashier off |
| `delivery_request` (email documents, reminders, share links) | yes | yes | yes | accountant, cashier off |
| `party_write` (add and edit customers and suppliers) | yes | yes | yes | accountant, cashier off |
| `correction_issue` (credit notes) | yes | yes | no | accountant off |
| `document_reverse` (reverse saved documents) | yes | yes | no | accountant off |
| `purchase_record` (purchases, supplier returns, purchase orders, trade-ins) | yes | yes | no | accountant off |
| `supplier_payment_record` (supplier payments, advances, advance refunds, expenses) | yes | yes | no | accountant off |
| `catalog_write` (add and edit items, brands, images and prices) | yes | yes | no | accountant off |
| `stock_manage` (stock counts and transfers) | yes | yes | no | accountant off |

- Role defaults are `Capability::allowed`; `Capability::adjustable` and `Capability::effective` apply per-person adjustments (owner decision 12 Oct 2026). Handlers call `user.require_capability(..)` or `user.can(..)`; document-kind checks and redaction still apply after the coarse gate (for example cashiers never see purchase, cost or financial data through export or delivery, even with a price-change grant).
- Per-person adjustments: the owner (admin) may turn a default-on permission off for an accountant or cashier, and turn `price_override` or `backdate` on for a cashier. Nothing else is per-person: member management, configuration, credit override, stock count approval, stock corrections, transit loss, periods/journals, cost and profit visibility and reading/writing/issuing sales documents stay role-only. Owners/admins always keep every permission and ignore stored rows.
- Storage: `staff_permission_overrides (user_id, permission, allowed, updated_by, updated_at)` holds only differences from the role default; unknown keys and rows not adjustable for the current role are ignored. `users.permissions_version` is the compare-and-set token.
- Changes: `PUT /api/business/staff/{user_id}/permissions` replaces the whole set ([api](../api.md#staff-permissions)). Managed: `member_manage` + current-password step-up under the team lock order; legacy: owner + current password rechecked under the owner's auth lock. Audit `staff.permissions_update` with prior/new version and the stored set. A role change, or an accepted invitation (a fresh membership), clears the person's adjustments and bumps `permissions_version` in the same transaction as the projection.
- Session effect: adjustments are read with the session on every request (legacy and managed), so a change applies on the person's next request with no sign-out. The earlier-date check re-reads the adjustment inside the posting transaction after the actor row lock. Clients see new `capabilities` and reset session state as for any capability change.
- `GET /api/auth/me` (and login/switch responses) return `id`, `username`, `role`, `capabilities` (snake_case, effective set), `business_context`, `identity`, `current_business {business_id, display_name}` and `onboarding {managed, complete}`. The UI uses capabilities for presentation only.

## Account lifecycle

Public pre-auth routes enforce Origin (no CSRF; no session yet). Responses never reveal whether an account exists.

| Route | Purpose |
| --- | --- |
| `GET /api/auth/lifecycle-status` | `{registration_enabled, email_configured, signup_open}` |
| `POST /api/auth/signup` | `{name, email, business_name}` -> 202 `{accepted: true}` |
| `POST /api/auth/signup/resend` | `{email}` -> 202 |
| `POST /api/auth/caps/inspect` | `{token}` -> purpose/details of a setup, reset or invite token |
| `POST /api/auth/setup/approve` | `{token, password}` -> `{approved, ready}` |
| `POST /api/auth/password/forgot` | `{email}` -> 202 |
| `POST /api/auth/password/reset` | `{token, new_password}` -> `{reset}` |

- Registration is off unless `KHANECT_REGISTRATION_ENABLED` is `1`/`true`/`TRUE`/`yes`. When disabled, signup returns the generic 202 with no side effects. When enabled but email delivery is misconfigured, signup/resend/forgot return 503.
- Signup creates a pending identity, a pending intent and a single-use setup capability, and queues a sealed email. It never creates a schema or a session. An already verified, password-ready email gets the same generic response with no mail, reset or duplicate business.
- Setup link: approves the intent, sets the password, provisions the business and exactly one first admin (durable, idempotent, recoverable by a background worker). There is no automatic login; the user signs in afterwards.
- Reset: generic request, purpose-bound token, eligibility rechecked, password replaced under the auth lock, all sessions and outstanding capabilities revoked, security notice queued when mail is configured. No automatic login.
- TTLs: setup link 24 h, reset link 1 h, signup intent 7 d, invitation 48 h. Pre-auth write cooldown 60 s per endpoint + IP + email. Login has an atomic reserve-before-verify throttle (8 attempts per 15 minutes per client IP + username, `rate_limited`, 429), and the public bearer routes plus setup and reset redemption share a small per-IP request throttle (120 per minute).
- Client IP: pre-auth throttles and cooldowns use the TCP peer. Only when `KHANECT_TRUST_LOOPBACK_PROXY` is truthy (default off) and the peer is loopback is it the right-most `X-Forwarded-For` entry, which is the address the same-host proxy (Caddy) saw. Caddy ignores and replaces client-supplied `X-Forwarded-*` values unless `trusted_proxies` is configured, so a visitor cannot choose it. Without the setting, behind Caddy every visitor shares one address and the throttles collapse to per-username (login) or one global bucket (cooldowns).
- Tokens: 32 random bytes, base64url; only hashes are stored; the outbox keeps the message encrypted with `KHANECT_EMAIL_OUTBOX_KEY` and purges it after sending or expiry.
- Links use the trusted `KHANECT_PUBLIC_APP_URL` with the token in the fragment (`/setup#t=`, `/reset#t=`, `/invite#t=`). The browser removes the fragment from history immediately, keeps the token in memory only and posts it in the request body. Never put tokens in query strings, query keys or browser storage.
- Password policy (managed accounts): 15-256 Unicode characters, no control characters, no composition rules, paste allowed. Existing legacy passwords stay valid until changed.
- Mail modes (`KHANECT_EMAIL_MODE`): `disabled`, `local` (spool directory capture; loopback app URL and `COOKIE_SECURE=false` only) and `resend`. Local capture proves development flows only, never real delivery. Provider acceptance is not proof of receipt. See [environment variables](../development.md#environment-variables).

## Sessions and business switch

| Route | Notes |
| --- | --- |
| `POST /api/auth/login` | `{username, password}`; an email identifier takes the managed path only, otherwise legacy username login |
| `POST /api/auth/logout` | clears cookies |
| `GET /api/auth/sessions` | own sessions `{session_id, business_id, created_at, expires_at, last_seen_at, current}`; no secrets |
| `DELETE /api/auth/sessions/{id}` | revoke own session; foreign IDs 404; revoking the current one clears cookies |
| `GET /api/auth/businesses` | authorized businesses `{business_id, display_name, role}`; legacy callers see one |
| `POST /api/auth/switch` | `{business_id}`; revokes the presenting session and issues a new business-bound session and CSRF token |
| `POST /api/auth/password-change` | `{current_password, new_password}`; revokes every own session, clears cookies, returns `{signed_out: true}` |
| `PATCH /api/auth/profile` | `{display_name}` (trimmed, 1-80 characters, no control characters); managed identities only (legacy `403 profile_not_editable`); the name belongs to the identity and shows in every business; returns the `/me` shape |

Login requires a verified, password-ready, active identity with an active membership in a ready business.

## Team and membership

| Route | Capability |
| --- | --- |
| `GET /api/business/team` | `member_manage` |
| `POST /api/business/invitations` `{email, role, idempotency_key, current_password}` | `member_manage` |
| `POST /api/business/invitations/{id}/resend` and `/revoke` `{expected_version, idempotency_key, current_password}` | `member_manage` |
| `PATCH /api/business/members/{identity_id}` `{role?, status?, expected_membership_version, idempotency_key, current_password}` | `member_manage` |
| `PUT /api/business/staff/{identity_id}/permissions` `{overrides, expected_permissions_version, current_password}` | `member_manage` |
| `POST /api/business/leave` `{expected_membership_version, idempotency_key, current_password}` | any member |
| `POST /api/auth/invitations/inspect`, `POST /api/auth/invitations/accept` `{token, current_password?, new_password?, display_name?}` | token holder |

- Every team mutation requires current-password step-up; the KDF proof is computed before the transaction opens.
- A business always keeps at least one active admin; violations return 409 `last_active_admin`.
- Lock order: email advisory lock (`lifecycle-email:{email}`) when needed -> identity credential advisory locks sorted by identity -> business row `FOR UPDATE` -> invitation/member rows -> session, projection and audit writes. Actor session, membership and credential versions and business readiness are rechecked under the locks.
- Invitations bind recipient, business, fixed role and issuer membership version. Resend/revoke invalidates the old token. Redemption rechecks issuer is an active admin, recipient proof, business readiness and live-clock expiry, then consumes once. An existing password-ready identity proves its current password; a new identity sets one. No automatic login.
- Membership changes synchronize the canonical membership, the per-schema actor projection, session revocation and audit atomically. Actor rows and attribution are preserved.
- Managed businesses cannot use legacy `/api/users` mutations (403); legacy users keep them.
- Team records expose IDs, versions, role, status, email, display name and expiry; team list members (and legacy `GET /api/users` rows) also carry `permissions` and `permissions_version`. Never token hashes or credential data.

## Idempotency, versions and errors

- Retryable mutations carry `idempotency_key` (trimmed, 1-80 chars) and an `i32` `expected_version` (membership APIs use `expected_membership_version`).
- The server hashes normalized typed command data with business, actor and operation; client hashes are never trusted. Keys are scoped to business + actor + operation. Same key and hash returns the committed response; same key with a different command is 409 `idempotency_mismatch`. Passwords and tokens are excluded from hashes and need fresh proof before replay. Replay never bypasses current authorization.
- Error envelope: `{"error": {"code", "message", "details"?}}`. Stale versions return 409 `version_conflict` with `details.current_version`.
- Shared codes: 400 `validation_failed`, 401 `unauthenticated`, 403 `forbidden` / `csrf_rejected`, 404 `not_found` (also for inaccessible scoped resources), 409 `conflict` / `version_conflict` / `idempotency_mismatch` / `last_active_admin` / `business_context_changed`, 429 `rate_limited`, 503 `pool_saturated` / `database_unavailable` / `statement_timeout` / `try_again` (deadlock or serialization rollback; nothing saved, safe to resend). Saturation is never reported as an auth failure. Errors never include foreign resource or version evidence. Full list: [api](../api.md).

## Business context assertion

- `business_context`: `{business_id, identity_id, credential_version, membership_version, context_key}`. Legacy sessions have null identity/versions and `legacy-public`.
- `context_key` = lowercase hex SHA-256 over `kawave-context-v1`, kind, business, identity, actor, actual session ID, role and (managed) credential/membership versions. It is not a bearer token and selects nothing.
- Clients send `X-Kawave-Business-Context: <context_key>`. `AuthUser` extraction resolves the session and live authority first, then compares. Duplicate, malformed or mismatched values return 409 `business_context_changed`. Absence is allowed for compatibility.
- The frontend omits the header on `/api/auth/me` and `/api/auth/login`, sends it on everything else, and applies a new key only after a successful switch. It also sends `X-Kawave-Expected-Business`, which the server currently ignores (client-side check only).

## Client cache fencing

- `SessionRuntime` holds the server-observed user and an `epoch`. The epoch advances when business, user, context key, role or capabilities change, on `beginCheck` (session recheck) and on forced adoption.
- `SessionWorkspace` keys the workspace by epoch: each generation gets a new `QueryClient`; retiring one cancels queries, clears the cache and unmounts editors and drafts.
- `businessQueryKey` prefixes keys with `["business", business_id, user_id, "session", epoch]`.
- `apiRequest` captures the epoch at dispatch and checks it before sending, after network failure and before consuming the response; late responses throw `BusinessScopeChangedError`. Manual callbacks use `useBusinessAction`; mutations use `useBusinessMutation`.
- `business_context_changed`, or a 401 on a business GET, starts a session recheck (`beginCheck` plus the in-tab `kawave-session-invalidated` event).
- The `me` query refetches on window focus, on reconnect and every 60 s while the tab is visible. Login, logout and switch notify other tabs through `BroadcastChannel` (with a `localStorage` fallback), which then recheck.
- A switch is confirmed only by a 2xx response plus a fresh session showing the requested business, the same identity and a rotated context key. Otherwise the switch-not-confirmed warning stays.
- Logout, login, switch, 401 and 409 context errors discard old caches and drafts. UI capability flags never replace server checks.

## Encrypted quote notification

`email::seal_quote_notification(key, &QuoteNotificationBinding, &QuoteNotificationContent) -> String` and `open_quote_notification(key, expected, sealed, observed_unix)` in `backend/src/email/quote_notification.rs`.

- AES-256-GCM, random nonce, key `KHANECT_EMAIL_OUTBOX_KEY`. Associated data is the JSON of `("kawave-notification-v1", "quote_approval", binding)`.
- Binding: `business_id`, `document_id`, `revision`, `snapshot_sha256`, `grant_id`, `delivery_id`, `recipient_email`, `expires_unix`. Changing any field, using a lifecycle envelope, an expired binding or a wrong key fails to open.
- Content `{subject, text}` contains the raw approval link; it has redacted Debug and no Serialize. Token, link, plaintext and key never enter DTOs, errors, hashes, audit or logs.
- Opening succeeding does not authorize sending; the quote dispatch guard decides (see [quotes](quotes.md#send-and-delivery)).
- Production mail quota uses `email::reserve_quota_live`, which locks the quota row and then reads `clock_timestamp()`.

## Audit

- Staff audit: server business, actor, action and resource, prior/new versions, safe command summary and idempotency key.
- External quote evidence: `actor_kind: external_recipient`, grant record ID (never the token or hash), quote/revision/snapshot, bound recipient and time; `audit_events.actor_user_id` is null.
- Secrets never enter audit payloads.

## Business onboarding configuration

| Route | Capability |
| --- | --- |
| `GET /api/business/onboarding` -> `{business_id, settings}` | `business_configure`, managed admin |
| `PUT /api/business/onboarding` `{expected_version, idempotency_key, settings: SettingsPatch}` | same |
| `POST /api/business/onboarding/complete` (same body; also records completion) | same |

- Business and actor come from the session. Origin/CSRF and a fresh locked admin/session/credential check apply. No current password is needed for profile edits.
- `ShopSettings` adds `configuration_version` (starts 1), `onboarding_completed_at` (first successful completion, kept on later saves), optional `business_address` (2000 chars, line breaks allowed), `business_phone` (80), `business_email` (254, valid email), `document_template_default` (`simple` | `detailed`, default `simple`) and `document_paper_default` (`a4` | `a5` | `thermal`, default `a4`).
- Omitted patch fields are preserved; an empty contact string clears it.
- `/api/settings` GET/PATCH stay compatible; both now read/merge/update/audit in one transaction, and managed saves also sync the directory display name. Concurrent same-version saves have one winner; a failed audit rolls everything back.
- Completion is a setup marker only. It creates no documents, stock, money or accounts and certifies nothing.
- Settings are defaults for future documents and artifacts. Issued snapshots, accepted quote revisions and stored PDFs never change after settings edits.

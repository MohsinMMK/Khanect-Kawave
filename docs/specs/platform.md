# Platform: identity, businesses and shared contracts

Governs: account lifecycle, sessions, business membership and switching, capabilities, idempotency and conflicts, business context assertion, client cache fencing, encrypted quote notifications and business onboarding configuration.
Implemented in: `backend/src/auth/` (`capabilities.rs`, `business_context.rs`, `lifecycle.rs`, `credentials.rs`, `managed.rs`, `extract.rs`, `google.rs`, `google_account.rs`, `shop_access.rs`, `console.rs`), `backend/src/http/google_auth.rs`, `backend/src/http/shop_access.rs`, `backend/src/http/console.rs`, `backend/src/outbound.rs`, `backend/src/tenancy.rs`, `backend/src/domain/business_access.rs`, `backend/src/domain/business_setup.rs`, `backend/src/http/auth.rs`, `backend/src/http/business_access.rs`, `backend/src/http/business_setup.rs`, `backend/src/email/`, `backend/control_migrations/`, `frontend/src/lib/session-runtime.ts`, `frontend/src/lib/http.ts`, `frontend/src/lib/session-workspace.tsx`, `frontend/src/lib/use-business-action.ts`, `frontend/src/lib/use-business-mutation.ts`, `frontend/src/lib/account-lifecycle.ts`, `frontend/src/lib/google-sign-in.ts`
Related: [architecture](../architecture.md), [api](../api.md), [development: environment variables](../development.md#environment-variables), [operations](../operations.md), [quotes](quotes.md)

## Businesses and tenancy

- Each managed business has its own PostgreSQL schema and a pinned SQLx pool. The control plane (`kawave_control`) holds identities, businesses, memberships, sessions, invitations, lifecycle intents and the email outbox.
- The original `public` schema is registered as the legacy business `legacy-public`. Legacy username users, hashes and history are preserved.
- Staff handlers take `AuthUser` (hashed session cookie) and call `user.tenant_pool(&state)?`. Managed session tokens are issued with the `km1.` prefix (outside the base64url alphabet of legacy tokens) and resolve through the control directory only; an unprefixed token is looked up in the legacy sessions first and, on a miss, in the control directory, which keeps managed sessions issued before the prefix working. Schema names come only from internally generated UUIDs; no request field, header or business ID ever selects a schema or pool. Invalid context fails closed and never falls back to the legacy business.
- One managed account can belong to several shops with a role in each (owner of one, cashier in another) and switches between them; each shop keeps its own books, stock and team. A signed-in person can start another shop they own (`POST /api/auth/businesses`, owner decision 21 Oct 2026): it reuses the Google signup path (an approved intent with an already-consumed setup capability, then `ensure_provisioned` and `finalize_first_admin`), so an interrupted creation is finished by the recovery worker. The session stays on the current shop; the client then switches to the new one and runs setup. A person may own up to 3 shops that are not open yet (being set up, waiting or declined); a fourth is refused (`409 shop_waiting`).
- This is application tenancy, not a PostgreSQL privilege boundary: the runtime DB role can read all schemas.
- `resolve_registered_business(state, business_id)` (public quote and invoice routes) accepts only a valid UUID of a registered ready business, or `legacy-public`; anything else is 404. Resolving grants no access; the route must still validate its own token.

## Roles and capabilities

Canonical membership roles are `admin`, `accountant`, `cashier`. `admin` maps to the domain role `owner`. No shop account is a platform super-admin (Console accounts are separate); additional admins are coequal business admins.

| Capability | Owner/admin | Accountant | Cashier | Per-person |
| --- | --- | --- | --- | --- |
| `sales_document_read`, `sales_document_write`, `document_export` | yes | yes | yes | no |
| `financial_export` | yes | yes | no | no |
| `member_manage`, `business_configure`, `credit_override` | yes | no | no | no |
| `price_override` (change item prices on a sale, quote, order or trade-in; replace a promotion with a manual discount) | yes | yes | no | accountant off; cashier on |
| `backdate` (record sales and payments on an earlier date) | yes | yes | no | accountant off; cashier on |
| `sales_document_issue` (complete sales, issue invoices and quotes, run the till) | yes | yes | yes | accountant, cashier off |
| `kitchen_update` (move kitchen tickets) | yes | yes | yes | accountant, cashier off |
| `rooms_update` (mark rooms clean or dirty in Housekeeping) | yes | yes | yes | accountant, cashier off |
| `agents_manage` (add, change, switch off and archive agents; choose how long chats are kept and which jobs may chat; clear chats; 12 Dec 2026) | yes | no | no | manager, accountant on |
| `sale_return` (take returns and refund customers) | yes | yes | yes | accountant, cashier off |
| `customer_payment_record` (customer payments, deposits and deposit refunds) | yes | yes | yes | accountant, cashier off |
| `delivery_request` (email documents, reminders, share links) | yes | yes | yes | accountant, cashier off |
| `party_write` (add and edit customers and suppliers) | yes | yes | yes | accountant, cashier off |
| `schema_manage` (add, change and remove a table's fields; save views shared with the shop; owner decision 15 Nov 2026) | yes | yes | no | accountant off |
| `correction_issue` (credit notes) | yes | yes | no | accountant off |
| `document_reverse` (reverse saved documents) | yes | yes | no | accountant off |
| `purchase_record` (purchases, supplier returns, purchase orders, trade-ins) | yes | yes | no | accountant off |
| `supplier_payment_record` (supplier payments, advances, advance refunds, expenses) | yes | yes | no | accountant off |
| `catalog_write` (add and edit items, brands, images and prices) | yes | yes | no | accountant off |
| `stock_manage` (stock counts, transfers, location create/edit, lot settings and lot attribution) | yes | yes | no | accountant off |

- Jobs (owner decision, 11 Dec 2026): a person has a job on top of their role, kept in `users.job` and on an invitation, and shown to people as their role. Manager and Accountant use the accountant role with the same access; Cashier, Waiter and Kitchen use the cashier role. A job sets the starting permissions in code and stores no adjustment rows: a waiter starts without `sales_document_issue`, `customer_payment_record`, `sale_return` and `delivery_request` (the owner may turn each on), and a kitchen person has `kitchen_update` alone, is refused wherever a role is asked for, and nothing more can be given. A job must fit its role; a role changed alone takes that role's own job.
- Job defaults are `Capability::allowed`; `Capability::adjustable` and `Capability::effective` apply per-person adjustments (owner decision 12 Oct 2026). Handlers call `user.require_capability(..)` or `user.can(..)`; document-kind checks and redaction still apply after the coarse gate (for example cashiers never see purchase, cost or financial data through export or delivery, even with a price-change grant).
- Per-person adjustments: the owner (admin) may turn a default-on permission off for an accountant or cashier, turn `price_override` or `backdate` on for a cashier, and turn `agents_manage` on for a manager or accountant. A permission a job starts without but its role has can be turned on too. Nothing else is per-person: member management, configuration, credit override, stock count approval, stock corrections, transit loss, periods/journals, cost and profit visibility and reading/writing sales documents stay role-only. Owners/admins always keep every permission and ignore stored rows.
- Storage: `staff_permission_overrides (user_id, permission, allowed, updated_by, updated_at)` holds only differences from the job's default; unknown keys and rows not adjustable for the current role are ignored. `users.permissions_version` is the compare-and-set token.
- Job defaults (12 Dec 2026, migration 0137): the owner may change a job's starting value for any permission that job can have adjusted, except `price_override` and `backdate`, which stay per-person grants only ([policies](../policies.md)) and are refused `per_person_only`, in `job_permission_defaults (job, permission, allowed)` (owner excluded; no rows means the built-in defaults). A person's own row for a permission wins; without one their job's row applies; without either the built-in default applies. Sessions read the merged set from the `staff_permission_adjustments` view. A person's stored rows and the team list's `default` are measured against the job's default. A change or reset bumps `job_permission_settings.version` (the compare-and-set token) and every affected person's `permissions_version`, and is audited `job_permissions.update` / `job_permissions.reset`. Both need the owner and the same password step-up as a per-person change (managed: proved before the transaction and rechecked under the team lock order before the defaults' own lock; legacy: rechecked under the owner's auth lock). Routes in [api](../api.md#job-permissions). New jobs cannot be added: `users.job` is a fixed list checked in the database (`users_job_fits_role`) and in code.
- Agents (12 Dec 2026): `agents_manage` is the owner's by default and may be given to a manager or accountant; nobody else can have it. Who may chat with agents is `agent_settings.allowed_jobs` (the owner always), checked on every chat route.
- Changes: `PUT /api/business/staff/{user_id}/permissions` replaces the whole set ([api](../api.md#staff-permissions)). Managed: `member_manage` + current-password step-up under the team lock order; legacy: owner + current password rechecked under the owner's auth lock. Audit `staff.permissions_update` with prior/new version and the stored set. A role or job change, or an accepted invitation (a fresh membership), clears the person's adjustments and bumps `permissions_version` in the same transaction as the projection.
- Session effect: adjustments are read with the session on every request (legacy and managed), so a change applies on the person's next request with no sign-out. The earlier-date check re-reads the adjustment inside the posting transaction after the actor row lock. Clients see new `capabilities` and reset session state as for any capability change.
- `GET /api/auth/me` (and login/switch responses) return `id`, `username`, `role`, `job`, `capabilities` (snake_case, effective set), `business_context`, `identity`, `current_business {business_id, display_name}` and `onboarding {managed, complete}`. The UI uses capabilities for presentation only.

## Account lifecycle

Public pre-auth routes enforce Origin (no CSRF; no session yet). Responses never reveal whether an account exists.

| Route | Purpose |
| --- | --- |
| `GET /api/auth/lifecycle-status` | `{registration_enabled, email_configured, signup_open, google_sign_in, google_signup_open}` |
| `POST /api/auth/signup` | `{email, password}` -> 202 `{accepted: true}` |
| `POST /api/auth/signup/resend` | `{email}` -> 202 |
| `POST /api/auth/caps/inspect` | `{token}` -> purpose/details of a setup, reset or invite token |
| `POST /api/auth/setup/approve` | `{token, password}` -> `{approved, ready, signed_in}` + session cookies when signed in |
| `POST /api/auth/password/forgot` | `{email}` -> 202 |
| `POST /api/auth/password/reset` | `{token, new_password}` -> `{reset}` |

- Registration is off unless `KHANECT_REGISTRATION_ENABLED` is `1`/`true`/`TRUE`/`yes`. When disabled, signup returns the generic 202 with no side effects. When enabled but email delivery is misconfigured, signup/resend/forgot return 503.
- Signup asks only for the email and a password (the client asks for it twice). It creates a pending identity, a pending intent and a single-use setup capability, and queues a sealed email. It never creates a schema or a session. The password is stored as an unconfirmed Argon2 hash on the identity (`password_hash` set, `password_set_at` and `email_verified_at` empty), which nothing accepts until the email is confirmed: login, reset and invitation readiness all require `password_set_at`. Signing up again for the same unconfirmed email replaces that hash and the link. An invitation to an unconfirmed signup sets a new password, as for a new person. An already verified, password-ready email gets the same generic response with no mail, reset or duplicate business.
- Setup link: the person enters the password they chose; a different one is `400 password_mismatch` and the link stays usable. A match approves the intent, confirms the email and the password, provisions the business under the placeholder name `Khanect shop` and exactly one first admin (durable, idempotent, recoverable by a background worker), then signs the first admin in (session and CSRF cookies, `signed_in: true`) so they go straight to setup, where they name the shop. A business still provisioning answers `signed_in: false` and the person signs in later. `caps/inspect` reports `password_chosen` for a setup link whose signup stored a password.
- Reset: generic request, purpose-bound token, eligibility rechecked, password replaced under the auth lock, all sessions and outstanding capabilities revoked, security notice queued when mail is configured. No automatic login. A Google-only account is eligible too: proving the inbox gives it the password it would otherwise create on `/create-password`, and Google stays linked.
- TTLs: setup link 24 h, reset link 1 h, signup intent 7 d, invitation 48 h. Pre-auth write cooldown 60 s per endpoint + IP + email. Login has an atomic reserve-before-verify throttle (8 attempts per 15 minutes per client IP + username, `rate_limited`, 429), and the public bearer routes plus setup and reset redemption share a small per-IP request throttle (120 per minute).
- Client IP: pre-auth throttles and cooldowns use the TCP peer. Only when `KHANECT_TRUST_LOOPBACK_PROXY` is truthy (default off) and the peer is loopback is it the right-most `X-Forwarded-For` entry, which the same-host proxy (Caddy) sets itself ([operations](../operations.md#production-topology)). Without the setting, behind Caddy every visitor shares one address and the throttles collapse to per-username (login) or one global bucket (cooldowns).
- Tokens: 32 random bytes, base64url; only hashes are stored; the outbox keeps the message encrypted with `KHANECT_EMAIL_OUTBOX_KEY` and purges it after sending or expiry.
- Links use the trusted `KHANECT_PUBLIC_APP_URL` with the token in the fragment (`/setup#t=`, `/reset#t=`, `/invite#t=`). The browser removes the fragment from history immediately, keeps the token in memory only and posts it in the request body. Never put tokens in query strings, query keys or browser storage. A reload therefore loses the token, and the page asks the person to open the link from their email again.
- Password policy (managed accounts): 15-256 Unicode characters, no control characters, no composition rules, paste allowed. Existing legacy passwords stay valid until changed.
- Mail modes (`KHANECT_EMAIL_MODE`): `disabled`, `local` (spool directory capture; loopback app URL and `COOKIE_SECURE=false` only) and `resend`. Local capture proves development flows only, never real delivery. Provider acceptance is not proof of receipt. See [environment variables](../development.md#environment-variables).

## Sessions and business switch

| Route | Notes |
| --- | --- |
| `POST /api/auth/login` | `{username, password, code?}`; an email identifier takes the managed path only, otherwise legacy username login; `code` is needed once [two-factor sign-in](#two-factor-sign-in) is on |
| `POST /api/auth/logout` | clears cookies |
| `GET /api/auth/sessions` | own sessions `{session_id, business_id, created_at, expires_at, last_seen_at, user_agent, current}`; no secrets |
| `POST /api/auth/sessions/sign-out-others` | revokes every own live session except the presenting one (every shop for a managed identity); returns `{signed_out}` |
| `DELETE /api/auth/sessions/{id}` | revoke own session; foreign IDs 404; revoking the current one clears cookies |
| `GET /api/auth/businesses` | authorized businesses `{business_id, display_name, role}`; legacy callers see one |
| `POST /api/auth/switch` | `{business_id}`; revokes the presenting session and issues a new business-bound session and CSRF token |
| `POST /api/auth/password-change` | `{current_password, new_password}`; revokes every own session, clears cookies, returns `{signed_out: true}` |
| `PATCH /api/auth/profile` | `{display_name}` (trimmed, 1-80 characters, no control characters); managed identities only (legacy `403 profile_not_editable`); the name belongs to the identity and shows in every business; returns the `/me` shape |

Login requires a credential-ready, active identity with an active membership in a ready business. Credential-ready (`credential_ready_sql!` in `auth/credentials.rs`, the one shared rule) means the email is verified and the identity has either a usable password (hash set, not the `'!'` placeholder, `password_set_at` recorded) or a linked Google account. Password login also needs a usable password and a verified email. The same rule decides the step-up actor, the last-admin count and the invitation issuer recheck.

Ended sign-ins (expired or signed out) are deleted by the API's minute sweep 30 days after they end (`SESSION_RETENTION_DAYS`), in bounded batches. The newest row per shop and person, and per Console operator and device, stays, so last seen and the new-device alert keep working. Ended legacy sessions are deleted outright.

The first signed-in request of each session saves the browser's `User-Agent` (trimmed, at most 512 characters) on it, alongside the once-a-minute last-seen update. Settings › Security lists the person's sessions as devices (for example "Chrome on macOS", "Safari on iPhone") with when each was last active, marks this device, and lets the person sign out one device or all other devices. The name is read from the saved text only and is never trusted for anything else.

## Two-factor sign-in

- Optional per person, for legacy and managed accounts. A managed identity's factor lives in `kawave_control.identity_two_factor` (control 0012) and covers every shop it belongs to; a legacy user's lives in the business's `user_two_factor` (0091).
- Codes follow RFC 6238: an authenticator app, SHA-1, 30-second steps, 6 digits, one step of clock drift either way. The step of each accepted code is stored, so a code cannot be used twice.
- Setup: `POST /api/auth/two-factor/setup` takes the current password and returns a new secret and its `otpauth://` URI (Settings shows a QR code and the key); `enable` with a current code turns it on and returns ten recovery codes, shown once and stored only as SHA-256 hashes. `disable` and new recovery codes each need a current app or recovery code. Enable, disable and new codes are audited.
- With `KHANECT_TWO_FACTOR_KEY` set, secrets are saved sealed (AES-256-GCM, bound to the person); secrets saved before that are sealed at the next start. Without it they are saved as they are.
- Sign-in: a correct password alone answers `401 two_factor_required` with no session. The client asks for the code and sends the login again with `code`. A wrong or reused code is `401 two_factor_invalid`; login rate limiting still applies.
- Five wrong codes in a row, at sign-in, `disable` or new recovery codes, lock the factor for 15 minutes: every code, even a correct one, then answers `429 two_factor_locked`. Wrong codes are counted in their own write, so a request that fails still counts; a correct code resets the count. Starting setup again clears it. A recovery code (case and dashes ignored) works once. Only a correct password reaches the code step, so the answers reveal nothing to someone without it.
- Google sign-in is unchanged: Google's own account security covers it.

## Sign in with Google

Owner decision 17 Oct 2026. Google is on only when `KHANECT_GOOGLE_CLIENT_ID`, `KHANECT_GOOGLE_CLIENT_SECRET` and a valid `KHANECT_PUBLIC_APP_URL` are all set ([environment variables](../development.md#environment-variables)); otherwise its routes return `503 google_unavailable` and the pages hide the button. Routes: [api](../api.md#account-lifecycle-pre-auth) (start, callback) and [auth and sessions](../api.md#auth-and-sessions) (link, confirm, unlink, password-set).

| Purpose | Started by | On success |
| --- | --- | --- |
| `sign_in` | `POST /api/auth/google/start` | Session for the account linked to that Google subject |
| `sign_up` | `start` with `business_name` | New shop with this person as first admin, then a session |
| `invite` | `start` with the invitation token | Membership in the inviting shop, then a session |
| `link` | `POST /api/auth/google/link` after the current password | Google connected; sessions kept |
| `confirm` | `POST /api/auth/google/confirm` | A single-use step-up confirmation |

- Flow: OIDC authorization code with PKCE (S256), `state` and `nonce`, scope `openid email profile`, `prompt=select_account`. Each flow (start, link or confirm) writes one `kawave_control.oidc_flows` row holding the hashes of `state` and the browser binding, the nonce and the purpose's inputs (business name, invitation token hash, or session and identity). The PKCE verifier is derived from `state` and the binding and never stored. The binding is the `khanect_oauth` cookie (HttpOnly, SameSite=Lax, path `/api/auth/google`).
- A flow lasts 10 minutes and is consumed once: the callback matches it by state hash, compares the binding hash in constant time and marks it consumed before calling Google. A missing or different binding leaves the flow untouched; an unknown, used or expired flow returns `expired`. The recovery worker deletes flows an hour after expiry.
- ID token checks: RS256 only with a `kid`, at most 16 KiB, signature against Google's JWKS (cached by `Cache-Control` max-age within 30 s to 24 h, refetched at most every 30 s for an unknown key, stale keys used while Google is unreachable); `iss` `https://accounts.google.com` or `accounts.google.com`; `aud` the client ID (with several audiences, `azp` must be the client ID); `exp` not passed and `iat` at most 5 minutes old, with 2 minutes of clock skew; nonce equal in constant time; `sub` 1–255 printable characters; a valid email with `email_verified` true. Google calls share the bounded outbound client (`outbound.rs`: HTTPS only, 10 s timeout, no redirects).
- Accounts are found by Google subject only (`kawave_control.identity_links`, one Google account per identity and one identity per Google account). The email at link time is kept for audit and display, never for lookup.
- Email authority rule: a first Google sign-in or signup attaches to an existing account with the same email only when Google is authoritative for that address, meaning the token has `hd` (Google Workspace) or the email is `@gmail.com` or `@googlemail.com`. Otherwise the person gets `link_required`: sign in with the password, or finish the waiting email signup or invitation, and connect Google in Profile. A Google signup that takes over an unfinished account (a waiting signup or invitation, Google-authoritative only) drops any password on it and bumps its credential version, so links already sent stop working. Google sign-in never creates an account (`no_account`).
- Google signup needs open registration and Google configured, not email delivery. Google proves the email, so there is no setup link: an approved intent and an already-consumed setup capability keep provisioning on the same recoverable path as email signup. A new person, or a not yet credential-ready placeholder from an earlier signup or invitation, becomes a verified Google-only account (password `'!'`, no `password_set_at`; any unproven password is dropped and its sessions revoked). A credential-ready person (email authority rule) who already belongs to a ready shop is just signed in. One whose Google signup is still provisioning (approved intent, consumed setup capability, no membership yet), for example a second tab racing the first, finishes that signup instead of starting another, so a racing signup never gives one account two shops; the first shop name wins and the later tab's name is dropped.
- Google invite acceptance needs the Google email to equal the invited email (`email_mismatch` otherwise); a Google account linked to someone else, or a recipient linked to a different Google account, is `already_linked`. A new recipient becomes Google-only with a verified email. Unlike password acceptance it signs the person in.
- Google-only accounts are allowed in the database but not in the app: a managed session whose identity has no password is held on the required `/create-password` step (Google email shown locked, password and re-enter) until it creates one with `password-set` (owner decision 17 Oct 2026). The server holds it too: the session extractor reads the password state with the CSRF binding and refuses every authenticated route except `me`, `logout`, Google `confirm` and `password-set` with `403 password_required`, which sends the page to `/create-password`. Until then they step up with a Google confirmation only for `password-set`. Password acceptance of an invitation is refused for them.
- First-password proof: the callback records the session it issued on the verified sign-in, sign-up or invite flow. Within 10 minutes of that flow's verification, `password-set` from the same session needs no other proof and spends the flow (newest first, once). Later, or from another session, it needs a Google confirmation (`403 google_confirmation_required` otherwise). Either way the link is re-checked under the credential lock.
- Unlink bumps the credential version and ends every session. Password-set does too, then issues this browser a fresh session for the same business, so the person stays signed in; if that cannot be issued the response says `signed_out: true`.
- Google confirmation: `confirm` starts a flow bound to the current session and identity. When the callback verifies the same Google subject that is linked to the account, the flow is marked verified. The confirmation is accepted once, within 5 minutes of that, by the same session and identity, and only while that Google account is still linked; it is spent inside the command transaction, so a rolled-back command leaves it unused. It proves that someone holding this session just signed in to the linked Google account. That is weaker than a password: anyone signed in to that Google account in the same browser passes it without typing anything.
- Callback results are fixed app pages with at most `?google=<code>`; no return address is accepted. Link and confirm run in a small window that lands on `/auth/google/done?window=…`, reports the result to the opener over a same-origin channel and closes. `window` is a random 16-hex tag the start response returns; the opener accepts a result only with its own tag, so an old or second window cannot settle it.

## Shop access

Owner decision 17 Oct 2026. There is no paywall; a shop started by signup waits for the product owner before it opens. Routes: [api](../api.md#shop-access).

- State lives on `kawave_control.businesses` (control migration 0011): `access_status` `pending` or `approved` (default `approved`, so every shop that existed before 0011 is open), the code and link hashes, the failure count and lock, and when and how it was approved (`code`, `link` or `command`). The hashes exist only while the shop waits and are cleared on approval.
- Only the first-admin commit of a signup (email or Google) or of a signed-in person's new shop holds the shop as `pending`. Staff invitations, legacy and fixture businesses are never held.
- A waiting shop's sessions reach only `me`, `logout`, the business list, switch and create, the onboarding routes, `PATCH /api/auth/profile`, `POST /api/business/access`, the shop logos in the business list, the person's own picture (`/api/account/avatar`), email choices (`/api/account/notifications`), onboarding marks (`/api/account/onboarding`) and the staff picture list (`GET /api/staff/avatars`, ids and versions only), and the person's own account security (sessions list, revoke and `sign-out-others`, `password-change`, the two-factor routes, Google `link`, `unlink`, `confirm` and `password-set`), support requests (`/api/support/requests`), the announcement list and dismiss (`/api/announcements`) and `POST /api/business/access/ask-again` (`AllowAccessPending`); every other authenticated route returns `403 access_pending`, which sends the page to `/access`. `me` reports `current_business.access_pending`, and `GET /api/auth/businesses` reports `access_pending` and `status` per shop for Your shops (`/your-shops`), which the waiting page links to.
- Completing setup mints a 6-digit code (stored as a hash bound to the business id, so it opens only that shop) and a 32-byte approve-link token, once, in the setup transaction, and queues one email (`purpose` `shop_access`) to `KHANECT_ACCESS_APPROVER_EMAIL` with the shop name, the owner's email, the link `{KHANECT_PUBLIC_APP_URL}/approve-shop#t=` and the code. Without an approver address or mail, setup only records when the shop asked (`access_requested_at`), mints nothing and logs a warning; the operator command still works, and the code box says no code has been sent yet. Once an approver is configured, the recovery worker mints and emails each such shop once (up to 50 per pass).
- Code entry ignores spaces and dashes and needs 6 digits (`validation_failed` otherwise). A wrong code is `422 access_code_wrong`; every fifth miss locks the box (`429 rate_limited`, the right code is refused too until the lock ends): 15 minutes the first time, doubling each time after, up to a day. Misses add up until the shop is approved. Misses are committed even though the request fails. Entering a code for an approved shop succeeds.
- The approve link follows the fragment-token rules above. `POST /api/access/inspect` only shows the shop and owner; `POST /api/access/approve` lets the shop in and spends the link. Both are anonymous, share the public per-IP throttle and return `404 access_link_invalid` for unknown, used or approved links. The link does not expire on its own; the email leaves the outbox after 7 days.
- A declined shop (`access_status` `declined`, control migration 0014) answers like a waiting one: `me` reports `access_pending: true` and `current_business.access_declined` `{reason, declined_at, can_ask_again}`, and the waiting page shows the reason. The owner may ask again once (`POST /api/business/access/ask-again`): the shop waits again and the approver gets a new code and link. After a second decline `can_ask_again` is false and asking is `409 access_declined_final`.
- With the Console's `approval_required` off, a shop is approved when it first finishes setup (`access_approved_via` `automatic`) and nothing is sent to the approver. Setup in a country the Console has not opened is `422 country_not_open`.
- The waiting page rechecks `me` every 10 seconds and opens Home once the shop is approved, so link and command approvals need nothing from the shop.
- Operator backup: `khanect-shop-access list` prints waiting shops (id, requested time, whether the email was sent, owner email, name; no secrets) and `khanect-shop-access approve BUSINESS_ID` approves one ([operations](../operations.md#shop-access)). It reads only `DATABASE_URL`, never loads `.env` and never runs migrations.

## Console

Owner decisions 17 Oct, 23 Oct and 24 Oct 2026. Khanect's own system for running Kawave, with its own accounts. Routes: [api](../api.md#console). The 24 Oct decision is the [approved contract](#approved-console-contract), built in phases CON-1 to CON-9 ([status](../status.md#open-backlog)).

### Built so far

CON-1 to CON-9 are built and were released together on 24 Oct 2026; what is left is in the [status backlog](../status.md#open-backlog).

- CON-1 and CON-2: Console accounts, sign-in with a password and an authenticator, setup and email-change links, Profile, Security, the audit, the `khanect-console` command, the shared sidebar shell, and the shop list, record and approval. The email-matched Console (`KHANECT_CONSOLE_OWNER_EMAIL`, `identity.console` in `me`, Console routes on shop sessions) is gone. The owner's account and the shop clean-up are done ([moving from the released Console](#moving-from-the-released-console)).
- The Console reads the control plane (`kawave_control.businesses`, `memberships`, `identities`, sessions, the email outbox, its own `console_*` tables) and, for one shop's setup details and limit use, that shop's own schema through a schema-pinned lease (`resolve_registered_business`); never another schema by qualified name. A shop that is not ready shows no setup details and nothing used. No secrets, hashes or tokens are returned.
- The shop list holds at most 500 shops: waiting shops first (oldest request first), then shops still in setup, then the rest, newest first.
- Approving uses the same approval as the operator command and is recorded as `access_approved_via = 'console'`. Only a waiting shop (`pending` that finished setup) is let in; any other shop returns `approved: false` and changes nothing.
- CON-3 to CON-9 add every action in the [table below](#every-change), the [shop states](#shop-states), [plans and limits](#plans-and-limits), the Overview, Activity log, Sign-ins, Email and System pages, sign-up controls and maintenance, announcements, the Console team with its three roles, and [support, records and closing](#support-records-and-closing). Routes: [api](../api.md#console).
- Not built: the shop's Usage counts (customers, invoices and sales this month, last sale, storage); a shop record shows its plan and each limit's use instead. The tills limit waits for the tills work (POS-1).
- Every write follows [every change](#every-change): a reason (except notes, pins, retrying creation, marking a support request done and the test email), an idempotency key that replays the stored answer for the same action and target and is `409 conflict` for another, the role and code-again checks, and one `console_audit` row in the same transaction.
- Console mail (`console_setup`, `console_email_change`, `console_alert` and the shop and people emails) goes through the lifecycle outbox. Without mail the accounts and links still work, `khanect-console list` shows a setup email as `due`, and actions that only send an email answer `409 mail_off`.

### Approved Console contract

Owner decision 24 Oct 2026. CON-1 to CON-9 are [built](#built-so-far) and released; a later change that adds a migration follows the [manual release](../operations.md#manual-release). Each new control table takes the next free control migration number when its SQL is added ([migrations](../architecture.md#migrations)).

#### Accounts and roles

- Console accounts (operators) live in `kawave_control.console_operators`, apart from `identities`. An operator belongs to no shop: no membership, no shop session, no business context. A shop identity is never an operator. One email may be both, unlinked: each has its own password, authenticator and sessions, and changing one never touches the other.
- Roles: `super_admin` may do everything below. `support` reads and gives access help: reset link, resend a setup or confirm email, unlock, sign out a person, resend or revoke an invitation. `viewer` only reads. Only a super admin approves or declines a shop, suspends, reactivates or closes one, changes a person's role, permissions, email or account status, resets an authenticator, hands over ownership, changes plans, limits, Console settings or announcements, or manages the Console team. Support may also add and pin notes, send the test email and mark support requests done. Every role reads every Console page and manages its own account.
- Account states: `pending` (setup link sent; password or authenticator not set yet), `active` (both set), `disabled`. The Console refuses to disable or demote the last active super admin; the server command can, as the break-glass path.
- There is no browser sign-up. `khanect-console create EMAIL --name NAME` makes a pending super admin and queues a setup email (`purpose` `console_setup`) with a single-use link to `/console/setup#t=…` that lasts 24 hours. The page sets the password (the [shop password rules](#account-lifecycle), 15 to 256 characters) and then the authenticator, and only then is the account active. Other subcommands: `list` (no secrets), `reset-two-factor EMAIL` (removes the factor, bumps the credential version, ends every session and sends a new setup link), `disable EMAIL` and `enable EMAIL`. Like `khanect-shop-access`, it reads only `DATABASE_URL`, never loads `.env` and never runs migrations; each command is audited with `actor_kind` `command`. Only the owner chooses or types their password.

#### Sign-in and sessions

- `/console/sign-in` asks for the email and password, then the authenticator code or a recovery code. No Google, no password-only path. A wrong email or password, and a pending or disabled account, all answer `401 unauthenticated`. A correct password answers `401 two_factor_required` with no session. Codes follow [two-factor sign-in](#two-factor-sign-in): RFC 6238, a used step refused, five misses lock the code step for 15 minutes, and ten single-use recovery codes stored as SHA-256 hashes. Throttling reuses `login_throttle` with `console:` keys per email and per client IP, apart from shop keys and with the same limits.
- The authenticator secret is stored encrypted (AES-256-GCM) with `KHANECT_CONSOLE_TOTP_KEY`, a new 32-byte key in the server environment. Without a valid key the Console is off and startup says why.
- Sessions live in `console_sessions` with their own session and CSRF cookies (`khanect_console_session`, `khanect_console_csrf`: HttpOnly session, Secure, SameSite Strict). Shop routes never accept them, and Console routes never accept a shop session. A session lasts at most 12 hours and ends after 30 minutes with no request. Changing the password or authenticator, disabling the account and the command's reset bump the credential version and end every session of that operator.
- With no valid Console session, `GET /api/console/auth/me` answers `401 unauthenticated`, the sign-in and setup routes work, and every other Console route answers `404 not_found`. A Console session sent to a shop route counts as no shop session (`401`).
- Code again: an action marked so in the table below needs an authenticator or recovery code entered on this session in the last 10 minutes (`stepped_up_at`). Otherwise it answers `403 step_up_required`; the screen asks for the code and repeats the action with the same idempotency key.
- Profile: name, photo, email (a change is confirmed from the new inbox), language (English or Arabic), the time zone Console times show in, and theme. Security: change password, replace authenticator, new recovery codes, sessions as devices with Sign out for one or all, and sign-in history from the audit. The operator is emailed on a sign-in from a device name that account has not used before, and when the password, authenticator or recovery codes change.

#### What the Console reads

- From the control plane: shops, memberships, identities (never hashes), sessions (device name, shop and last seen), authenticator state (on or off, locked until, wrong attempts, recovery codes left; never the secret), invitations (never tokens), the email outbox (purpose, status, attempts, last error and times; never the body, link or token), sign-in blocks, plans and limits, and its own tables.
- Inside a shop, through a schema-pinned lease and never by qualified name: the setup details in `shop_settings` (as today), plus counts and dates only. Built: the counts each [plan limit](#plans-and-limits) uses (locations, products, document emails today), read when a shop's record opens. Planned for a Usage tab, not built: customers, invoices and sales this calendar month in the shop's time zone, the last sale and storage used. It never reads amounts, names or contact details of a shop's customers or suppliers, documents or stock. Counts are never read for a list.
- There is no "view as shop", no editing of a shop's records, and no deploy, restore or migration button.

#### Every change

- Each write needs the Console CSRF token and an idempotency key, has a per-operator rate limit, and needs a reason of 1 to 500 characters unless the table says otherwise. It rechecks the operator's role, session and credential version under lock, and writes one `console_audit` row in the same transaction; a failed audit rolls the change back. A refusal names the rule in plain words, for example "A shop must keep one active owner."
- The person a change affects, and for a change inside a shop that shop's active owners, get an email in the person's language. Reads, notes and Console-only settings send none. A plan, trial or allowance change emails the shop's owners (`shop_plan_changed`) only when the shop's plan, trial end or allowance really changed; editing a plan emails no shop.

| Action | Phase | Who | Code again | Effect and rules |
| --- | --- | --- | --- | --- |
| Approve shop | CON-1 | Super admin | Yes | As today; `access_approved_via` gains `console`. The owner gets a "you're in" email |
| Decline shop | CON-3 | Super admin | Yes | `access_status` `declined`, with a reason the owner reads by email and on the waiting page. The owner may fix the setup details and ask again once; a second decline is final |
| Ask for details | CON-3 | Super admin | No | Emails the owner the question; the shop stays waiting with `access_info_requested_at` |
| Resend approver email | CON-3 | Super admin | No | Mints a new link and code and emails them to the approver, so the old ones stop working |
| Suspend shop | CON-3 | Super admin | Yes | See [shop states](#shop-states) |
| Reactivate shop | CON-3 | Super admin | Yes | Clears the suspension; access returns on the next request |
| Retry failed creation | CON-3 | Super admin | No | Reruns provisioning for a `failed` shop and shows its stored error; no reason needed |
| Note on a shop | CON-3 | Super admin, Support | No | Private, pinnable, never deleted, audited, no email and no reason |
| Send password reset | CON-4 | Super admin, Support | No | Queues the ordinary reset email. The Console never shows the link |
| Resend setup or confirm email | CON-4 | Super admin, Support | No | Issues a fresh link by email and ends the old one |
| Unlock sign-in | CON-4 | Super admin, Support | No | Clears the authenticator's wrong attempts and lock, and that email's `login_throttle` keys |
| Sign out everywhere | CON-4 | Super admin, Support | No | Revokes every session of the person |
| Reset authenticator | CON-4 | Super admin | Yes | Removes the factor, bumps the credential version, revokes sessions and emails the person (closes SEC-1) |
| Suspend or reactivate person | CON-4 | Super admin | Yes | `identities.is_active`; suspending bumps the credential version and revokes sessions. Refused when it would leave a shop without an active owner |
| Change email | CON-4 | Super admin | Yes | Confirmed from the new inbox before it applies; the old address is told |
| Change role or permissions | CON-4 | Super admin | Yes | Through the shop's existing membership command path, so the last-admin rule, [staff permissions](#roles-and-capabilities) and plan limits apply as in Settings › Team |
| Remove from shop | CON-4 | Super admin | Yes | Membership `revoked`; refused for the last active owner |
| Hand over ownership | CON-4 | Super admin | Yes | Makes another active member of the shop an owner, then optionally changes the old owner's role |
| Resend or revoke invitation | CON-4 | Super admin, Support | No | Shop-side rules and plan limits apply |
| Change plan, allowance or trial | CON-5 | Super admin | Yes | See [plans and limits](#plans-and-limits); several shops may move at once |
| Offer data export | CON-9 | Super admin | No | Emails the shop's owners that they can download their records from Settings › Help › Your data; not for a closed shop |
| Close shop | CON-9 | Super admin | Yes | Only a suspended shop, after typing its name (an active shop is `409 shop_not_suspended`, "Suspend the shop before closing it."); a suspension the Console cannot undo (`closed_at`). Nothing is deleted. Deleting the data needs its own owner decision on a retention period |
| Mark support request done | CON-9 | Super admin, Support | No | No reason; a request already done answers `done: false` |

#### Shop states

- `businesses.status` keeps its meaning: whether the shop's schema is provisioning, ready or failed. Console suspension never uses status `suspended`, because sign-in, workers, public links and leases all select `ready` shops.
- `access_status` gains `declined`, with `access_declined_at`, `access_decline_reason` and `access_rerequest_count` (at most 1).
- Suspension sets `suspended_at` and `suspended_reason`, and in the same transaction revokes every session in that shop. Staff sign-in, switch and every staff route then answer `403 shop_suspended` ("This shop is paused. Contact Kawave."); a Google sign-in whose only shop is paused returns with `?google=shop_suspended` and the same words. Customer invoice links and their PDFs keep working; quote approve and decline links answer as unavailable, like an expired link. The shop's own scheduled emails (document reminders, staff notices) are skipped while it is suspended. Data is never touched. Reactivating clears both fields.
- `businesses.internal` marks the owner's own test shop (the 17 Oct Khanect Ai shop). It shows with an Internal tag and is left out of counts and trends.
- Stalled setup: once a shop has gone 7 days without finishing setup, the owner gets one nudge email (`purpose` `setup_nudge`). A shop still unfinished at 30 days is listed under Approvals › Over 30 days for the owner to remove after a backup. Nothing is deleted automatically.
- Waiting reminder: one email to operators who chose it when a shop has waited 24 hours.

#### Plans and limits

- Plans (`console_plans`) set limits, never charges ([SET-7](../status.md#open-backlog)). Each plan sets most people (`max_members`), owners, accountants and cashiers, locations, products and document emails per day, plus feature switches from a fixed list in code (only `document_email` today; without it emailing a document is `409 plan_feature_off`). There is no tills limit yet: a shop has one open till, and the limit waits for multi-till work (POS-1). A null limit means no limit. Each plan also sets how many Kawave AI questions it includes a month (`ai_questions_per_month`, 0 for none; [ai](ai.md#questions-in-the-shops-plan)); extra AI questions are a gift or a pack, not a `business_allowances` row. One plan is the default for new shops.
- Seed: `Unlimited` (every limit null) for every existing shop, so nothing changes the day it ships. `Starter` for new shops: 3 people, of whom 1 owner, and 1 location.
- Per shop: `business_plans` (plan and optional trial end) and `business_allowances` (extra for one limit, with an optional end date, for example 3 extra people until 31 Dec).
- People count as active memberships plus pending invitations. The API checks the limit, under the shop's membership lock, when an invitation is created or accepted, a member is reactivated or changes role, and a location or product is added; a document email counts against the day's limit when it is queued. Past the limit it answers `409 plan_limit_reached` with `{limit, allowed, used}` and the shop sees "Your plan allows 3 people. Contact Kawave for more." Lowering a limit below what a shop uses blocks new additions and removes nobody. Settings › Team shows "2 of 3 people".

#### Sign-up controls and maintenance

- `console_settings` (control migration 0019, one row) holds sign-up open, Google sign-up open, approval required, allowed countries (null for every country), blocked email domains and a maintenance window. The server environment still decides what is possible; the Console can only close more. A blocked domain is refused at sign-up (`422 email_domain_blocked`) and Google sign-up (`?google=email_blocked`).
- During the window (start ≤ now < end) staff can read but most changes answer `503 maintenance`; signing out, own account security, the announcement and support routes and the records download stay open. Routes without a staff session (sign-in, sign-up, public links) and the Console are not checked. Exact list: [api](../api.md#maintenance).
- Announcements (`console_announcements`, never deleted, ended instead) go to all shops, chosen shops or one country, in English and optionally Arabic, with an optional start and end. A shop sees at most five current ones; a person can dismiss one marked dismissible.

#### Support, records and closing

- A managed person in a shop, even one waiting for approval, can send Khanect a support request (topic, message up to 2000 characters, the page it came from) from Settings › Help › Contact support, at most five an hour, and sees their latest 20 with Waiting or Answered. Requests are never deleted; the Console's Support inbox lists them and marks them done. Legacy accounts cannot send one.
- The owner of a managed, approved shop can download the shop's records (Settings › Help › Your data): a ZIP with one CSV per shop table and a README. Sessions, idempotency keys, sign-in throttles, two-factor secrets, the migration log, secret-like columns and binary columns are left out, and cells are guarded against spreadsheet formulas. One download runs at a time per server and per shop, with 10 minutes between a shop's downloads; over 256 MiB is refused. Each download is recorded in `shop_exports` and shown on the Console's shop record. It works during maintenance.
- Closing a shop: the Console first offers the owners the download by email, then a super admin closes a suspended shop by typing its name. A closed shop cannot be reactivated from the Console and is never deleted; deleting its data waits for an owner decision on retention ([status](../status.md#open-backlog)).

#### Audit

- `console_audit` is append-only: a trigger refuses UPDATE and DELETE. Each row holds the actor (`operator`, `command` or `system` and its ID), the action, the target kind and ID, the shop when there is one, the reason, a safe before and after (JSON, never secrets, hashes, tokens or links), the session, the device name, the idempotency key and the time. Console sign-in, sign-out, failed sign-in and step-up are audited too. The Activity log page filters by operator, shop, person, action and date and exports CSV.
- A change made inside a shop (role, permissions, removal) is also written to that shop's own staff audit with `actor_kind` `console`, so the shop's history shows it.

#### Data model

| Phase | Control tables and columns |
| --- | --- |
| CON-1 | `console_operators` (operator ID, normalised email unique, display name, role, status, Argon2 password hash, password set at, credential version, locale, time zone, photo, created at and by, disabled at, last sign-in at). `console_operator_two_factor` (encrypted secret, last used step, recovery code hashes, wrong attempts, locked until, enabled at). `console_sessions` (token hash, CSRF token, operator, credential version, created, expires at 12 hours, last seen, stepped up at, revoked at and reason, device name, client IP). `console_setup_links` (purpose setup, reset or email change, token hash, operator, expires at 24 hours, used at). `console_audit`. Sign-in throttling reuses `login_throttle` |
| CON-3 | `businesses` gains `access_status` `declined`, decline time, reason and re-request count, `access_info_requested_at`, `suspended_at`, `suspended_reason`, `closed_at` and `internal`. `console_shop_notes` (shop, author, text, pinned, created) |
| CON-4 | No new table: people actions use `identities`, `identity_two_factor`, `memberships`, `sessions`, `login_throttle`, the membership command path and new outbox purposes |
| CON-5 | `console_plans` (name, limits, features, default for new shops, version). `business_plans` (shop, plan, trial ends at). `business_allowances` (shop, limit, extra, ends at) |
| CON-6 | `console_daily_totals` (day, metric, value), collected each night; days are UTC days, since shops may be in any country (O17). Operator notification choices |
| CON-7 | No table: the backup job writes a small status file the API reads (`KHANECT_BACKUP_STATUS_FILE`); expiring credentials are a reviewed list in code. Built with one column it did not plan: control migration 0018 adds nullable `email_outbox.business_id`, so each shop gets its own share of the staff notice budget |
| CON-8 | `console_settings` (sign-up open, Google sign-up, approval required, allowed countries, blocked email domains, maintenance window; the server environment is the default). `console_announcements` (English and Arabic text, kind, audience, start and end, dismissible) and their dismissals |
| CON-9 | `support_requests` (shop, sender, topic, message, page, done at and by) and `shop_exports` (shop, owner, tables, rows, size, time) |

#### Moving from the released Console

- The CON-1 release (24 Oct 2026) removed `identity.console` in `me` and the Console's use of shop sessions. The owner's operator account was made with the command and the owner set the password and authenticator. Then the 23 Oct shop made only to reach the Console was removed together with its identity, after an encrypted backup that was checked by a restore, and `KHANECT_CONSOLE_OWNER_EMAIL` left the environment file. Still to do: the 17 Oct shop is marked internal.

#### Privacy wording

- The privacy policy already covers protecting accounts and looking into problems, and the terms allow suspension. It does not yet say plainly what Khanect staff see. Proposed addition to "How we use it", for the owner's review with AUTH-5 and released with CON-3: "People at Khanect who run Kawave can see each shop's profile, the people in it and their sign-in activity, and counts such as how many invoices a shop has. They do not see the records themselves, such as customers, invoices, amounts or stock, and they cannot change them."

## Team and membership

| Route | Capability |
| --- | --- |
| `GET /api/business/team` | `member_manage` |
| `POST /api/business/invitations` `{email, role, idempotency_key, current_password}` | `member_manage` |
| `POST /api/business/invitations/{id}/resend` and `/revoke` `{expected_version, idempotency_key, current_password}` | `member_manage` |
| `PATCH /api/business/members/{identity_id}` `{role?, job?, status?, expected_membership_version, idempotency_key, current_password}` | `member_manage` |
| `PUT /api/business/staff/{identity_id}/permissions` `{overrides, expected_permissions_version, current_password}` | `member_manage` |
| `POST /api/business/leave` `{expected_membership_version, idempotency_key, current_password}` | any member |
| `POST /api/auth/invitations/inspect`, `POST /api/auth/invitations/accept` `{token, current_password?, new_password?, display_name?}` | token holder |

- Every team mutation requires step-up: the current password (KDF proof computed before the transaction opens) or a [Google confirmation](#sign-in-with-google), never both.
- A business always keeps at least one active admin; violations return 409 `last_active_admin`.
- Lock order: email advisory lock (`lifecycle-email:{email}`) when needed -> identity credential advisory locks sorted by identity -> business row `FOR UPDATE` -> recipient identity row `FOR UPDATE` (invitation acceptance) -> invitation/member rows -> `identity_links` insert (Google acceptance) -> session, projection and audit writes. Google sign-in, signup, link and unlink follow the same prefix: email advisory lock when needed -> credential advisory lock -> identity row `FOR UPDATE` -> `identity_links`. Actor session, membership and credential versions and business readiness are rechecked under the locks.
- Invitations bind recipient, business, fixed role and issuer membership version. Resend/revoke invalidates the old token. Redemption rechecks issuer is an active admin, recipient proof, business readiness and live-clock expiry, then consumes once. An existing password-ready identity proves its current password; a new identity sets one. No automatic login, except when accepting with Google, which signs the person in (owner decision 17 Oct 2026).
- Membership changes synchronize the canonical membership, the per-schema actor projection, session revocation and audit atomically. Actor rows and attribution are preserved.
- Managed businesses cannot use legacy `/api/users` mutations (403); legacy users keep them.
- Team records expose IDs, versions, role, job, status, email, display name and expiry; team list members (and legacy `GET /api/users` rows) also carry `permissions` and `permissions_version`. Never token hashes or credential data.

## Idempotency, versions and errors

- Retryable mutations carry `idempotency_key` (trimmed, 1-80 chars) and an `i32` `expected_version` (membership APIs use `expected_membership_version`).
- The server hashes normalized typed command data with business, actor and operation; client hashes are never trusted. Keys are scoped to business + actor + operation. Same key and hash returns the committed response; same key with a different command is 409 `idempotency_mismatch`. Passwords, Google confirmations and tokens are excluded from hashes and need fresh proof before replay. Replay never bypasses current authorization.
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
| `POST /api/business/onboarding/complete` (same body; also records completion and opens the shop's current calendar year (in its time zone) as the accounting period when none exists, in the same transaction and under the period-create lock) | same |

- Business and actor come from the session. Origin/CSRF and a fresh locked admin/session/credential check apply. No current password is needed for profile edits.
- `ShopSettings` adds `configuration_version` (starts 1), `onboarding_completed_at` (first successful completion, kept on later saves), optional `business_address` (2000 chars, line breaks allowed), `business_phone` (80), `business_email` (254, valid email), `document_template_default` (`simple` | `detailed`, default `simple`) and `document_paper_default` (`a4` | `a5` | `thermal`, default `a4`).
- Omitted patch fields are preserved; an empty contact string clears it.
- `/api/settings` GET/PATCH stay compatible; both now read/merge/update/audit in one transaction, and managed saves also sync the directory display name. Concurrent same-version saves have one winner; a failed audit rolls everything back.
- Completion is a setup marker. Besides opening the first year's accounting period (only when the business has none, so a repeat completion opens nothing), it creates no documents, stock, money or accounts and certifies nothing.
- Settings are defaults for future documents and artifacts. Issued snapshots, accepted quote revisions and stored PDFs never change after settings edits.

# API contract

HTTP contract for UI and integration writers. The router is `backend/src/http/mod.rs` plus the merged routers in `backend/src/http/quote_approval.rs` and `backend/src/http/invoice_followup.rs`. `GET /api/openapi.json` describes the health/ready probes only; this file is the authoritative index for every other route. Feature rules live in the linked specs.

Ports, proxy and disposable runtime setup: [Development](development.md). Paths below do not depend on the port.

## Conventions

### Response headers

Every answer, including errors, carries `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, unless the route sets its own policy.

### Shapes

| Kind | JSON |
| --- | --- |
| Identifiers | string (UUID text). Never numbers. |
| Money | decimal **string** in the shop currency at its minor units: QAR `"25.00"`, KWD `"25.000"`, JPY `"25"` (`current_business.location`). A two-decimal value that is exact at the shop scale, such as `"25.00"` in a JPY shop, is accepted. JSON numbers are rejected. |
| Quantity | decimal string, scale ≤ 4. |
| Date | `YYYY-MM-DD` (business dates use the shop's time zone, `Asia/Qatar` for existing shops) |
| Date-time | RFC3339 UTC |
| Booleans | JSON booleans |
| Role | `"owner"` \| `"accountant"` \| `"cashier"` (managed `admin` maps to `owner`) |
| Versions | integer (`i32`); `expected_version` fields are compare-and-set guards |
| Staff names | `staff_name`, `created_by_name`, `actor_name` and similar fields show the person's profile name, else their sign-in email in a managed shop, else the username; never `managed-<id>` |

Rounding is half away from zero at money scale. Extra money fractional digits are rejected, not rounded. Money must stay under 1 trillion in the shop currency and quantities under 100 million; larger values, and amounts that overflow a stored column, are `400 validation_failed`. Sale/purchase totals and settlements must match exactly as decimal strings.

Tax is not applied while `tax_status=not_configured`. Posted document responses include `tax_status` and `tax_applied` (false). Not legal guidance and not a compliance certification.

Mutating business posts are transactional: journal, stock, subledger and document either all commit or all roll back. The `memo` on receipts, supplier payments, deposits, advances and their refunds, expenses, purchases (including purchase-order receipts), trade-ins and device write-offs is at most 500 characters (`400 validation_failed`), as are the `memo` on sales, sale and purchase returns, opening balances, card settlements, reversals, manual journals (and each line memo) and till cash moves, and the till open and close `notes` (the close note becomes the variance document's memo). Every posting also refuses a document memo over 600 characters, which leaves room for the label the server puts before a 500-character note on stock adjustments, stocktakes and transfer losses. Posted documents are immutable; corrections are new linked documents, except the owner's in-place invoice correction below.

### Register pages

`GET /api/payments`, `/api/expenses` and `/api/trade-ins` are read-only registers paged like the Customers register: `{rows, has_more, total}`, where `total` counts every row matching the filters (0 on an empty page). `offset` 0–100000 (default 0) and `limit` 1–100 (default 50); other values are `400`. `status` is `posted` or `cancelled` (reversed, or with a posted reversal); both when absent. `date_from` and `date_to` are inclusive shop business dates (`transaction_date`, else the posting date); a start after the end is `400`. `search` words (≤120 characters) are case-insensitive and every word must match. `sort` is `<key>_asc` or `<key>_desc`; the default `date_desc` is newest first, ties by posting time; `number` orders by length, then text, so number 9 comes before number 10. `id` narrows to one record. Money fields are money strings.

### Errors

Every failed business/auth response uses one envelope (no stack traces, SQL or secrets). `details` is optional (for example `{current_version}` on a version conflict, or available-credit facts on a credit-limit breach). `message` is shown to staff as written, so it is a short plain sentence that says what happened and what to do, without field names, enum values or internal terms.

```json
{ "error": { "code": "validation_failed", "message": "safe message", "details": {} } }
```

| code | HTTP | Meaning |
| --- | --- | --- |
| `validation_failed` | 400 | Shape or business-rule validation |
| `password_mismatch` | 400 | Email confirmation with a password other than the one chosen at signup; the link stays usable |
| `unbalanced_journal` | 400 | Journal lines do not balance (checked before posting and again at commit) |
| `transaction_date_invalid`, `transaction_date_future`, `transaction_date_unsupported`, `transaction_date_reason_invalid`, `transaction_date_outside_period`, `transaction_date_before_source` | 400 | Transaction-date admission ([spec](specs/transaction-dates.md)) |
| `invoice_draft_link_invalid`, `invoice_draft_amount_too_large`, `pos_held_cart_link_invalid`, `pos_held_cart_amount_too_large`, `pos_held_cart_service_quantity_invalid` | 400 | Draft/held-cart content or linkage |
| `unauthenticated` | 401 | No valid session |
| `forbidden` | 403 | Role, capability or price-override refusal |
| `field_locked` | 403 | A shop property the owner made view only for the caller's role: "Only the owner can change this.", `details.field` the property id |
| `csrf_rejected` | 403 | Missing/foreign Origin or CSRF mismatch |
| `password_required` | 403 | Managed session whose account has no password yet; only `me`, `logout`, Google `confirm` and `password-set` answer until it creates one |
| `two_factor_required` | 401 | Correct password for an account with two-factor sign-in, but no `code`; send the login again with one |
| `two_factor_invalid` | 401 | Wrong, expired or already-used sign-in or recovery code (400 on the Settings two-factor routes, where the person is already signed in) |
| `two_factor_locked` | 429 | Five wrong codes in a row; every code is refused for 15 minutes (sign-in, two-factor `disable` and `recovery-codes`) |
| `two_factor_enabled`, `two_factor_not_enabled`, `two_factor_setup_missing` | 409 | Two-factor setup asked out of order: already on, not on, or enable without a started setup |
| `access_pending` | 403 | The shop is set up and waits for the product owner's approval; only `me`, `logout`, the business list, switch and create, onboarding, `PATCH /api/auth/profile`, `POST /api/business/access` and the person's own account security (sessions, sign-out-others, `password-change`, Google link, unlink, confirm, password-set, two-factor) and own Settings (`/api/account/*`, `GET /api/staff/avatars`) answer, plus support requests, the announcement list and dismiss, and `POST /api/business/access/ask-again`. A declined shop answers the same way |
| `access_declined_final` | 409 | Ask again after Khanect declined the shop a second time |
| `shop_suspended` | 403 | Khanect paused or closed the shop: "This shop is paused. Contact Kawave." Signing in or switching to it is refused; pausing ends its sessions, and a request on one read just before is refused too |
| `access_code_wrong` | 422 | Wrong shop access code |
| `shop_waiting` | 409 | Add shop refused: the person already owns 3 shops that are still being set up, waiting for approval or declined |
| `access_link_invalid` | 404 | Shop approve link unknown, used or already approved |
| `not_found` | 404 | Missing or out-of-scope resource (foreign scoped IDs are 404) |
| `invoice_link_unavailable`, `quote_link_unavailable` | 404 | Uniform public-link refusal |
| `conflict` | 409 | Stock, state, allocation or uniqueness conflict |
| `idempotency_mismatch` | 409 | Same key, different payload |
| `plan_limit_reached` | 409 | Adding one more would pass the shop's [plan limit](specs/platform.md#plans-and-limits); `details` `{limit, allowed, used}` |
| `plan_feature_off` | 409 | The shop's plan does not include the feature; `details` `{feature}` (only `document_email` today) |
| `version_conflict` | 409 | Stale `expected_version` (`details.current_version` when known) |
| `period_closed` | 409 | Posting into a closed period |
| `credit_limit_exceeded` | 409 | A sale or a correction's new customer goes over the customer's credit limit (message gives the available credit) |
| `credit_reason_required` | 400 | Over the credit limit by a user who may go over it, without `credit_override_reason` |
| `party_archived` | 409 | Notes or picture of an archived customer or supplier |
| `business_context_changed` | 409 | `X-Kawave-Business-Context` does not match the session |
| `last_active_admin` | 409 | Change would remove the last usable admin |
| `transaction_date_before_activity` | 409 | Date precedes existing financial/stock activity |
| `invoice_draft_changed`, `invoice_draft_closed`, `pos_held_cart_changed`, `pos_held_cart_closed`, `quote_revision_conflict` | 409 | Working-state CAS/lifecycle |
| `reminder_not_eligible`, `reminder_too_soon`, `share_link_not_eligible` | 409 | Invoice follow-up refusal |
| `rate_limited` | 429 | Login or public-route throttle, the shop access code box locked after five wrong codes, more than five support requests an hour, or a records download already running or within its 10-minute wait |
| `email_domain_blocked` | 422 | Sign-up with an email domain the Console blocks |
| `country_not_open` | 422 | Finishing setup in a country the Console has not opened |
| `export_too_large` | 422 | The shop's records are over 256 MiB, too much for one download |
| `internal` | 500 | Unexpected failure |
| `database_unavailable` | 503 | Database not ready, or lifecycle mail not configured |
| `maintenance` | 503 | A change during the Console's maintenance window ([scope](#maintenance)): "Kawave is being updated. You can look at your records, but changes wait until it is done." |
| `pool_saturated` | 503 | Connection pool or password checker busy; retry (a busy sign-in is not counted as a failed attempt) |
| `delivery_off` | 503 | Sending documents by email is turned off; nothing was queued |
| `request_timeout` | 503 | A request took over 90 s to answer (10 minutes for `POST /api/shop-data/export`; a live stream only has to open); the caller checks whether it was saved |
| `statement_timeout` | 503 | A database statement ran past its limit (30 s on every request connection; 10 s for financial reports); for reports, narrow the range |
| `try_again` | 503 | A database deadlock or serialization conflict rolled the change back; nothing was saved, resend the same request |
| `document_delivery_unavailable` | 503 | Renderer/storage/transport unavailable |
| `ai_off`, `ai_no_plan`, `ai_plan_ended`, `ai_limit_reached`, `ai_person_limit`, `ai_month_limit`, `ai_key_problem`, `ai_answer_pending`, `ai_no_key`, `ai_own_key_unavailable`, `ai_key_refused`, `ai_key_no_credit`, `ai_key_unreachable`, `ai_busy`, `ai_paused` | 409, 422, 429, 503 | An agent question or an AI setting was refused and nothing was saved or counted ([stops](specs/ai.md#stops)) |
| `google_unavailable` | 503 | Google sign-in is not configured on this server |

### Authentication, cookies and CSRF

- Session cookie `khanect_session`: HttpOnly, SameSite=Lax, Path=/, Secure only if `COOKIE_SECURE=true`. The token is high-entropy; only its SHA-256 hash is stored.
- CSRF cookie `khanect_csrf`: not HttpOnly, SameSite=Lax. Authenticated non-GET requests send header `X-CSRF-Token` equal to the cookie.
- Google binding cookie `khanect_oauth`: HttpOnly, SameSite=Lax, Path=`/api/auth/google`, max-age 1 hour, Secure only if `COOKIE_SECURE=true`. A random value that ties a Google sign-in to the browser that started it; an existing value is reused so two tabs can both finish. Only its hash is stored ([platform spec](specs/platform.md#sign-in-with-google)).
- Every non-GET request on staff and pre-auth routes needs an `Origin` (or `Referer` origin) listed in `ALLOWED_ORIGINS`. Public bearer routes (quote/invoice links) are mounted outside this check.
- Passwords are Argon2id hashes; no default owner password. Legacy staff passwords are 12–200 characters; managed passwords (and every self-service password change) are 15–256 characters without control characters.
- Login throttle: 8 attempts per 15 minutes per client address (IPv6 by /64) + case-insensitive username in `login_throttle`, on the legacy and the managed path. Each attempt is counted atomically before the password is checked, so a parallel burst cannot exceed the cap. The 8th attempt in the window returns `429 rate_limited` without checking the password and blocks the key until 15 minutes after that attempt; a successful login clears the count. An attempt that cannot be recorded fails closed (`500 internal`). The client IP is the TCP peer; with `KHANECT_TRUST_LOOPBACK_PROXY` on and a loopback peer it is the right-most `X-Forwarded-For` entry (see [development](development.md#environment-variables)). Password checks run on the bounded KDF pool, so a login flood cannot stall other requests. The API's minute sweep deletes throttle rows whose window and block have both expired, in bounded batches. When the password checker is busy, sign-in answers `503 pool_saturated` and the attempt is not counted. Each real client address (not unknown or loopback; IPv6 per /64) may also fail 30 sign-ins per 15 minutes across all usernames, then `429 rate_limited`. Entering the current password on a signed-in route (password change, team or invitation step-up, leave, staff permissions, job permission defaults, invoice correction, Google link or unlink) counts against the same 8 per 15 minutes per person, once across every shop the person belongs to, and answers `429 rate_limited` past it. The signup password on `POST /api/auth/setup/approve` counts the same way per setup link. On these checks a busy password checker answers `503 pool_saturated` and the try is not counted.
- Public route throttle: the public quote/invoice routes (`/api/public/businesses/…`), `POST /api/auth/signup`, `POST /api/auth/setup/approve`, `POST /api/auth/password/reset`, `POST /api/auth/google/start`, `GET /api/auth/google/callback`, `POST /api/access/inspect`, `POST /api/access/approve` and `POST /api/auth/email-change/confirm` allow 120 requests per minute per client IP, then return `429 rate_limited` ("Too many requests. Try again in a minute."). A repeated invoice PDF download counts once per link per 60 seconds.
- Body limit 256 KiB (brand JSON 730,000 bytes, variant image JSON 1,400,000 bytes, settings logo JSON 360,000 bytes; public quote commands 16 KiB, public invoice requests 4 KiB).

### Idempotency and versions

Mutating business posts take `idempotency_key` (trimmed, 1–80 characters), bound to actor + key + payload hash (managed commands also scope by business and operation). An exact replay returns the original result; the same key with a different body is `409 idempotency_mismatch`. Exact replays resolve before lifecycle, date and deadline validation. Password, Google confirmation and token values are excluded from receipt hashes; current authority and the step-up proof are rechecked before a replay is returned.

### Business context

Staff requests take business authority from the server session and its lease-pinned pool; no endpoint accepts a schema. Login, `GET /api/auth/me` and switch return `business_context` `{business_id, identity_id, credential_version, membership_version, context_key}` (legacy sessions use `business_id: "legacy-public"` with null identity/versions). Clients may send `X-Kawave-Business-Context: {context_key}` on authenticated calls; the header only compares and never selects a business. A malformed, duplicate or mismatched value is `409 business_context_changed` before any handler write. Omitting it remains compatible. After a switch, adopt the new key and discard late responses, caches and drafts from the old one. Rules: [platform spec](specs/platform.md).

### Maintenance

While the Console's maintenance window is on (start ≤ now < end), every staff-session request that is not `GET`, `HEAD` or `OPTIONS` answers `503 maintenance`, except: `POST /api/auth/logout`, `/api/auth/switch`, `/api/auth/password-change`, `/api/auth/password-set`, `/api/auth/google/confirm`, `/api/auth/google/unlink`, `/api/shop-data/export`, and everything under `/api/auth/sessions`, `/api/auth/two-factor`, `/api/announcements` and `/api/support/`. Reads keep working. Google link, `/api/account/*` and onboarding are refused. The check runs on the staff session, so routes without one are not checked: sign-in, sign-up and the other pre-auth routes, public quote and invoice links, and the Console. `GET /api/announcements` reports the window to the shop.

### Transaction dates

Only `POST /api/sales`, `/api/purchases`, `/api/opening-balances`, `/api/receipts`, `/api/payments`, `/api/deposits` and `/api/advances` accept optional `transaction_date` and `backdate_reason`. Any other JSON request carrying either key is rejected with `400 validation_failed`. Future dates are `transaction_date_future`; past dates need the effective `backdate` permission (owner/accountant by default, a cashier only when the owner grants it, re-read inside the posting transaction), a supported operation and a 1–500 character reason. `GET /api/transaction-date` `can_post_historical` reports the same effective permission. Absent fields keep existing request hashes. Rules: [transaction-dates spec](specs/transaction-dates.md).

## Permission matrix

Roles and effective capabilities are enforced on the server. `GET /api/auth/me` returns the effective capability list (role defaults adjusted by the person's [staff permissions](#staff-permissions)); the UI uses it for presentation only, and server role, business and resource checks stay authoritative.

| Capability | Owner/admin | Accountant | Cashier | Owner may change per person |
| --- | --- | --- | --- | --- |
| `sales_document_read`, `sales_document_write`, `document_export` | Y | Y | Y | no |
| `sales_document_issue`, `kitchen_update`, `rooms_update`, `customer_payment_record`, `delivery_request`, `sale_return`, `party_write` | Y | Y | Y | off for accountant or cashier |
| `price_override`, `backdate` | Y | Y | N | off for accountant; on for cashier |
| `supplier_payment_record`, `correction_issue`, `document_reverse`, `purchase_record`, `catalog_write`, `stock_manage`, `schema_manage` | Y | Y | N | off for accountant |
| `agents_manage` | Y | N | N | on for manager or accountant |
| `financial_export` | Y | Y | N | no |
| `member_manage`, `business_configure`, `credit_override` | Y | N | N | no |

A person also has a `job` (owner, manager, accountant, cashier, waiter, kitchen or housekeeping; housekeeping has `rooms_update` alone), which sets where these start: a manager starts as an accountant; a waiter as a cashier without `sales_document_issue`, `customer_payment_record`, `sale_return` and `delivery_request`; a kitchen person has `kitchen_update` alone, and every route that asks for a role answers `403`. `/api/auth/me`, team members, invitations and `/api/users` rows carry `job`.

In the action table below, a Y can be narrowed per person by the capability named in brackets. Per-person permissions never widen visibility: cost, profit and document-kind redaction follow the role.

| Action | Owner | Accountant | Cashier |
| --- | --- | --- | --- |
| `GET /api/auth/me`, `/api/auth/sessions`, `/api/auth/businesses`, `/api/auth/businesses/{id}/logo` (managed); `POST /api/auth/logout`, `/api/auth/switch`, `/api/auth/businesses` (managed), `/api/auth/password-change`, `/api/auth/sessions/sign-out-others`; `DELETE /api/auth/sessions/{id}` | Y | Y | Y |
| `GET/POST /api/auth/two-factor…`; `GET/POST/DELETE /api/account/avatar`; `GET/PUT /api/account/notifications`; `GET/DELETE /api/account/onboarding`, `PUT /api/account/onboarding/{mark}`; `GET /api/staff/avatars`, `GET /api/staff/{id}/avatar` (own account; legacy and managed) | Y | Y | Y |
| `GET/POST /api/users`, `PATCH /api/users/{id}` (legacy sessions only) | Y | N | N |
| `GET /api/business/team`, member patch, invitations; `GET/PUT /api/business/onboarding`, `POST /api/business/onboarding/complete` (managed only) | Y | N | N |
| `PUT /api/business/staff/{user_id}/permissions` (managed: `member_manage`; legacy: owner) | Y | N | N |
| `PATCH /api/auth/profile` (managed identities only) | Y | Y | Y |
| `POST /api/auth/google/link`, `/confirm`, `/unlink`, `POST /api/auth/password-set` (managed identities only) | Y | Y | Y |
| `POST /api/business/leave` (managed only) | Y | Y | Y |
| `GET /api/settings`, `GET /api/settings/logo`, `GET /api/business-logos/{id}` | Y | Y | Y |
| `PATCH /api/settings` | Y | N | N |
| `PATCH /api/settings/documents`, `POST/DELETE /api/settings/logo` | Y | Y | N |
| `GET /api/readiness` | Y | N | N |
| `GET /api/pos/bootstrap`, `/api/pos/sell-bootstrap`, `/api/pos/sell-variants`, `/api/pos/sell-customers`, `/api/pos/sell-stock`, `/api/home-summary`, `/api/operational-alerts`, `/api/transaction-date` | Y | Y | Y |
| `GET /api/calendar` (app dates follow the source reads), `POST /api/calendar/events`, `/api/calendar/events/{id}/update` (any event) | Y | Y | Y |
| `GET /api/calendar/activity`, `GET /api/calendar/activity/day` (each kind follows the register it comes from, see [Shop activity](#shop-activity)) | Y | Y | Y, narrower |
| `POST /api/calendar/events/{id}/remove` | Y (any) | Y (own only) | Y (own only) |
| `GET /api/accounts`, `GET /api/periods/open` | Y | Y | Y |
| `POST /api/accounts`; `GET/POST /api/periods`; `POST /api/periods/{id}/close`, `/reopen`; `POST /api/journals`, `GET /api/journals/{id}` | Y | Y | N |
| `GET /api/parties`, `GET /api/parties/customers`, `/suppliers`, `GET /api/parties/{id}`, `GET /api/parties/{id}/activity`, `/open-documents`, `/notes`, `/avatar` | Y | Y | Y |
| `POST /api/parties`, `PATCH /api/parties/{id}`; add, mark done, edit and remove party notes; set and remove the profile picture [`party_write`] | Y | Y | Y |
| Party pricing/terms/credit-limit fields; `GET /api/parties/{id}/statement` | Y | Y | N |
| `POST /api/parties/imports/preview`, `/commit` [`party_write`] | Y | Y | N |
| `POST /api/parties/{id}/archive`, `/restore` | Y | N | N |
| Catalog reads (`GET /api/products…`, `/api/variants…`, `/api/brands…`, `/api/catalog/…`, `/api/services…`) | Y | Y | Y |
| Catalog writes (products, variants, trims, brands, images, categories, base units, packs, unit profiles, services, catalog imports, label printers, saving quick keys) and `POST /api/catalog/lookup` with `GET /api/catalog/lookup/photo` (Add item's Scan to fill; saves nothing) [`catalog_write`] | Y | Y | N |
| `GET /api/variants/{id}/suppliers` | Y | Y | N |
| Pricing reads (`GET /api/pricing/groups`, `/api/customer-groups`, `/api/pricing/items/{kind}/{id}`, `/api/pricing/resolve`, `/api/promotions…`, `POST /api/promotions/preview`) | Y | Y | Y |
| Pricing writes (`POST/PATCH` pricing groups, customer groups, promotions; `PUT /api/pricing/items/{kind}/{id}`) [`catalog_write`] | Y | Y | N |
| `POST /api/sales` [`sales_document_issue`] (a changed price needs `price_override`, an earlier date needs `backdate`) | Y | Y | Y |
| `POST /api/sales/returns`, `/api/sales/returns/preview` [`sale_return`] | Y | Y | Y |
| `POST /api/receipts`, `/api/deposits`, `/api/deposits/applications` [`customer_payment_record`] | Y | Y | Y |
| Invoice drafts: all open items | Y | Y | N (own only) |
| POS held carts: all open items | Y | Y | Own only; all while table service is on |
| Sales work (`/api/sales-work…` reads, create, update, issue, cancel, fulfill, quote revisions; a changed price on create/update needs `price_override`) | Y | Y | Y |
| `POST /api/sales-work/{id}/accept`; reserve, release, extend reservations | Y | Y | N |
| Document reads (types limited for cashiers), activity, sales summary, page totals, register counts, sales KPIs, quote KPIs, stage counts, invoice sources, artifacts, `GET /api/documents/{id}/balances` | Y | Y | Y |
| Reminders, share links, deliveries and quote sends [`delivery_request`] | Y | Y | Y |
| Credit notes (`/api/credit-notes…`, `GET /api/sales/{sale_id}/credit-notes`) [`correction_issue`] | Y | Y | N |
| `POST /api/purchases`, `/api/purchases/returns`; purchase order create, update, confirm, cancel and receive [`purchase_record`] | Y | Y | N |
| `POST /api/payments`, `/api/advances`, `/api/advances/applications`, `/api/advances/refunds` [`supplier_payment_record`] | Y | Y | N |
| `GET /api/payments`, `/api/payments/{id}` (cashiers: customer receipts, deposits and deposit refunds only) | Y | Y | Y |
| `GET /api/trade-ins`, `/api/trade-ins/{id}`, `GET /api/expenses`, `/api/expenses/{id}` | Y | Y | N |
| `POST /api/trade-ins` [`purchase_record`; a changed sale price also needs `price_override`] | Y | Y | N |
| `POST /api/deposits/refunds` [`customer_payment_record`]; purchase order reads | Y | Y | N |
| `POST /api/expenses` [`supplier_payment_record`]; `POST /api/documents/{id}/reverse` [`document_reverse`] | Y | Y | N |
| `POST /api/documents/{id}/corrections` (current-password step-up) | Y | N | N |
| `POST /api/opening-balances`, `/api/card-settlements`; expense categories | Y | Y | N |
| `POST /api/devices/{id}/write-off`, `/release-hold`, `/identifier-corrections`; `PATCH /api/devices/{id}` | Y | Y | N |
| `GET /api/devices…`, `/api/device-warranties…`; warranty claims; `GET /api/warranty-policies` | Y | Y | Y |
| `POST /api/warranty-policies` | Y | Y | N |
| Cash sessions (cashiers: own tills for detail, movements, close; opening, moving cash and closing need `sales_document_issue`) | Y | Y | Y |
| Financial reports (`/api/reports/trial-balance`, `general-ledger`, `profit-and-loss`, `balance-sheet`, `stock-valuation`, `ar`, `ap`), `GET /api/inventory/stock-movements` | Y | Y | N |
| `GET /api/reports/operational/{kind}` (purchases/audit owner/accountant only), `GET /api/due-queue` (cashier receivables only) | Y | Y | Y |
| Stocktake list/get | Y | Y | N |
| Stocktake create/counts/rebase [`stock_manage`] | Y | Y | N |
| `POST /api/stocktakes/{id}/approve`, `POST /api/inventory/adjustments` | Y | N | N |
| `GET /api/inventory/adjustments` | Y | Y | N |
| Transfers list/get | Y | Y | N |
| Transfers create/cancel/dispatch/receive/return [`stock_manage`] | Y | Y | N |
| `POST /api/inventory/transfers/{id}/loss` | Y | N | N |
| `GET /api/inventory/locations` | Y | Y | Y |
| Location create/edit, lot settings PUT, lot attribution [`stock_manage`] | Y | Y | N |
| Lot reads, reorder planning and policies | Y | Y | N |
| Reasoned credit-limit override (`credit_override_reason`) | Y | N | N |

## Endpoints

### Probes

- `GET /api/health` → `{status: "ok", service: "khanect-api"}`.
- `GET /api/ready` → 200 `{ready: true, database: "ok"}` only when PostgreSQL answers and `shop_settings` row 1 exists; otherwise 503 with `database` `missing` (no database configured) or `unreachable`.
- `GET /api/openapi.json` → OpenAPI 3.1 document for the two probes.

### Auth and sessions

Rules for lifecycle, invitations, capabilities and password policy: [platform spec](specs/platform.md).

| Method | Route | Request → response |
| --- | --- | --- |
| POST | `/api/auth/login` | `{username, password, business_id?, code?}` → 200 + cookies + `MeResponse`. When the account has [two-factor sign-in](specs/platform.md#two-factor-sign-in), a correct password without `code` is `401 two_factor_required` and no session; `code` is the app's 6-digit code or one unused recovery code (case and dashes ignored); a wrong or reused one is `401 two_factor_invalid`, and five in a row lock the code step for 15 minutes (`429 two_factor_locked`). A username containing `@` takes the managed email path; `business_id` picks one of that identity's active memberships (default: the first). An unauthorized business is an ordinary `401`. |
| POST | `/api/auth/logout` | → 204; revokes the server session and clears cookies |
| GET | `/api/auth/me` | `MeResponse` |
| GET | `/api/auth/sessions` | `{sessions: [{session_id, business_id, created_at, expires_at, last_seen_at, user_agent, current}]}` (own live sessions). `user_agent` is the browser's `User-Agent` saved on the session's first signed-in request (≤512 characters; null until then); Settings › Security names the device from it |
| POST | `/api/auth/sessions/sign-out-others` | no body → 200 `{signed_out}` (count); revokes every own live session except this one, in every shop for a managed identity. This browser stays signed in |
| DELETE | `/api/auth/sessions/{id}` | → 204; unknown or foreign session 404; revoking the current one clears cookies |
| GET | `/api/auth/businesses` | `{businesses: [{business_id, display_name, role, status, access_pending, suspended}]}`; `status` is how far the shop has got: `setup` (not finished), `waiting` (for approval), `declined` or `open`; `access_pending` is true for a shop still waiting for approval or declined; `suspended` is true for a shop Khanect paused or closed, whatever its status; legacy sessions see one `legacy-public` entry |
| POST | `/api/auth/businesses` | `{business_name}` → 201 `{business_id}`: a managed person starts another shop they own; the session stays on the current shop until `switch`. The new shop takes the signup path (setup wizard, then it waits for access). Blank name 400 `validation_failed`; legacy sessions 403; while 3 shops the person owns are not open yet, 409 `shop_waiting`. A session on a waiting shop may call it |
| GET | `/api/auth/businesses/{id}/logo` | The current logo of one of the caller's shops (the rows `GET /api/auth/businesses` returns), for the shop menu; also while the caller's shop waits for access. 200 image with an ETag, or 204 when the shop has no logo; both `private, max-age=300`. Any other business, and legacy sessions, 404 |
| POST | `/api/auth/switch` | `{business_id}` → 200 `MeResponse` with a rotated session and CSRF token; legacy sessions or unauthorized businesses 403 |
| POST | `/api/auth/password-change` | `{current_password, new_password}` → 200 `{signed_out: true}`; revokes every own session and clears cookies; managed accounts get a security notice when lifecycle mail is configured. Both account kinds check and hash on the bounded KDF pool; saturation is `503` |
| PATCH | `/api/auth/profile` | `{display_name}` → 200 `MeResponse`. Managed identities only; allowed while the shop waits for approval, so setup can save the owner's name; trimmed, 1–80 characters, no control characters (`400 validation_failed`). The name belongs to the identity, so it shows in every business the person belongs to; audited as `identity.profile_update` in the current business (length only). Legacy sessions: `403 profile_not_editable`. No sign-out |
| POST | `/api/auth/google/link` | `{current_password}` → 200 `{authorization_url, window}`; the page opens the URL in a small window and accepts only a result tagged with `window`. Connects Google to this account; any Google email may be linked because the password already proved the person. Already connected `409 conflict`. Sessions stay signed in |
| POST | `/api/auth/google/confirm` | no body → 200 `{authorization_url, confirmation, window}`; the page opens the URL in a small window and, once a result tagged with `window` reports success, sends `confirmation` as `google_confirmation` in one step-up. Not connected `409 conflict` |
| POST | `/api/auth/google/unlink` | `{current_password}` or `{google_confirmation}` (exactly one) → 200 `{signed_out: true}`. Needs a password to remain (`409 conflict` "Set a password before you disconnect Google."); revokes every own session and outstanding lifecycle links and clears cookies |
| POST | `/api/auth/password-set` | `{new_password, google_confirmation?}` → 200 `{signed_out: false}` with new session cookies, or `{signed_out: true}` with cookies cleared when no new session could be issued. First password for a Google-only account (managed password policy); an account that already has one gets `409 conflict` and one with no Google link `401`, both before the new password is hashed. Without `google_confirmation` the proof is this session's own Google sign-in within the last 10 minutes, spent once; otherwise `403 google_confirmation_required`. Revokes every own session, then signs this browser in again to the same business, and queues a security notice when lifecycle mail is configured |

Two-factor sign-in (legacy and managed; managed identities keep one factor for every shop):

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/auth/two-factor` | `{enabled, recovery_codes_left}` |
| POST | `/api/auth/two-factor/setup` | `{current_password}` (wrong `401 unauthenticated`, counted with the other password re-entries) → `{secret, otpauth_uri}` (base32 secret and an `otpauth://totp/Khanect Kawave:{email or username}` URI for a QR code). Starts or restarts a pending setup; already on `409 two_factor_enabled` |
| POST | `/api/auth/two-factor/enable` | `{code}` → `{recovery_codes}` (ten codes, shown once). A wrong code `400 two_factor_invalid`; no pending setup `409 two_factor_setup_missing`. Audited as `user.two_factor_enable` |
| POST | `/api/auth/two-factor/disable` | `{code}` (app or recovery code) → 204; audited as `user.two_factor_disable`. A wrong code `400 two_factor_invalid`; the fifth in a row `429 two_factor_locked` |
| POST | `/api/auth/two-factor/recovery-codes` | `{code}` → `{recovery_codes}`; replaces every earlier recovery code; audited as `user.two_factor_recovery_codes`. Wrong codes count toward the same lock |

`MeResponse`: `{id, username, role, job, capabilities: string[] (effective, see [staff permissions](#staff-permissions)), business_context, identity: {kind: "legacy"|"managed", email, email_verified, display_name, sign_in: {password, google}}, current_business: {business_id, display_name, access_pending, location: {country_code, time_zone, base_currency, money_scale}, starts_empty}, onboarding: {complete, managed}, document_delivery_enabled}`. `document_delivery_enabled` is false when email delivery is off (renderer or email transport disabled); screens then hide email send, reminders and quote send. `onboarding.complete` reports saved business configuration only (always false for legacy sessions). `identity.sign_in` says how the person signs in today (legacy sessions: `{password: true, google: false}`). A managed `sign_in.password: false` holds the app on the required create-password step until `password-set` succeeds; the server enforces the same hold, answering every other authenticated route with `403 password_required`. `current_business.access_pending: true` means the shop waits for approval or was declined ([shop access](#shop-access)); the app holds it on `/access`. `current_business.access_declined` is `{reason, declined_at, can_ask_again}` for a declined shop, else null. `current_business.starts_empty` is true for a shop whose setup first completed from migration 0107 on: its record registers open with only the name column until a person keeps views of their own (false for earlier shops and legacy sessions).

Google link, confirm, unlink and password-set are managed-only (legacy sessions `403`) and need CSRF; link and confirm return `503 google_unavailable` when Google is not configured. Google sign-in, sign-up and invite acceptance start from the [pre-auth routes](#account-lifecycle-pre-auth).

Pre-auth lifecycle routes are listed under [Public routes](#public-unauthenticated-routes).

### Own account settings

Each route acts on the signed-in person only; ids come from the session. Allowed while the shop waits for approval.

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/account/avatar` | The person's profile picture bytes with its type, `ETag` and `Cache-Control: private, no-cache`; 304 on match; 404 without one |
| POST | `/api/account/avatar` | `{bytes_base64, mime}` (PNG, WebP or JPEG, at most 128 KiB, content must match the type) → 204; sets or replaces it |
| DELETE | `/api/account/avatar` | → 204; removes it (no-op without one) |
| GET | `/api/staff/avatars` | `{avatars: [{user_id, version}]}` for every staff member with a picture, so lists can skip missing ones |
| GET | `/api/staff/{id}/avatar` | A teammate's picture, same caching as above; any signed-in staff member |
| GET | `/api/account/notifications` | `{payment_received, invoice_overdue, quote_decided, weekly_summary, email, email_available}`. `email` is the verified address the emails go to (null for legacy accounts); `email_available` is false when there is no such address or the server cannot send mail |
| PUT | `/api/account/notifications` | `{payment_received, invoice_overdue, quote_decided, weekly_summary}` (all four booleans) → the same shape as GET. Sending rules: [staff notifications](specs/document-delivery.md#staff-notifications). These are the same switches as the `email` of those three events and `weekly_summary` below, and a save here moves that `version` on |
| GET | `/api/notification-preferences` | The signed-in person's own choices: `{events: {event: {in_app, email}}, preset_in_app, preset_email, weekly_summary, daily_summary: {enabled, time}, quiet_hours: {enabled, from, to}, version}`. Events: `online_order`, `quote_decided`, `invoice_overdue`, `payment_received`, `item_low`, `purchase_received`, `new_device_sign_in` (`payment_received` gives the existing email its row). Presets are `everything`, `focused` (quote decided, invoice overdue, payment received, new device sign-in), `none` or `custom`; times are `HH:MM`. Defaults: every `in_app` on; email on for the focused events; `preset_in_app` `everything`, `preset_email` `custom`; daily summary off at 08:00; quiet hours off, 22:00–07:00 |
| PUT | `/api/notification-preferences` | `{events?, preset_in_app?, preset_email?, weekly_summary?, daily_summary?, quiet_hours?, expected_version}` → the GET shape. Anything left out keeps its value; events sent replace those events. A preset sent sets that channel on every event; an event changed by hand without one makes that channel `custom`. Unknown event or preset, or a bad time, `400`; content-idempotent, else a stale version `409 version_conflict`. Audited `user.notification_preferences`. Only the existing emails (payment received, invoice overdue, quote decided, weekly summary) are sent; the other choices, in-app delivery, the daily summary and quiet hours are kept for the screens and not acted on yet |
| GET | `/api/account/onboarding` | `{marks: [string]}`: the welcome, tour and tips this person has already seen (in this shop) |
| PUT | `/api/account/onboarding/{mark}` | No body → `{marks}`; records the mark (repeating it is a no-op). A mark is 1–64 characters, a lowercase letter then lowercase letters, digits, `.` or `-` (400 `validation_failed` otherwise); at most 128 marks per person (409 `conflict` beyond that) |
| DELETE | `/api/account/onboarding` | → 204; forgets the one-time tip marks (`tip.*`), so the tips show again; the welcome and tour marks stay |

### Staff users (legacy)

Owner only, and only for legacy sessions: managed sessions receive `403` and use the business team routes.

- `GET /api/users` → `[{id, username, role, is_active, permissions, permissions_version}]` (see [staff permissions](#staff-permissions)); `POST /api/users` `{username, password, role}` → 201 `{id, username, role, is_active}`. Cannot create a second owner. The first owner comes from CLI bootstrap (`pg_advisory_xact_lock` plus a unique owner index).
- `PATCH /api/users/{id}` `{is_active?, password?}` disables/enables staff or resets a password (revokes that user's sessions). Each change runs in one transaction with audit and revocation; a failed audit or revoke rolls back. Login session insert shares an advisory lock with reset/disable and rechecks hash and active state, so a concurrent old-password login cannot keep a session. The owner cannot be disabled. Passwords are never logged or returned.

### Business access and setup (managed)

Managed sessions only. Roles are `admin`, `accountant`, `cashier`; membership status is `active`, `suspended`, `revoked`. Rules (lock order, invitation binding, last-admin guard): [platform spec](specs/platform.md).

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/business/team` | `member_manage`; `{members, invitations, people_limit}` for the current business; each member also carries `permissions` and `permissions_version`; `people_limit` is the plan's people `LimitUse` (`{limit, allowed, used, extra, extra_ends_at}`, `allowed` null for no limit) |
| PATCH | `/api/business/members/{id}` | `member_manage` + password step-up; `{role?, job?, status?, expected_membership_version, idempotency_key, current_password}` (at least one of role/job/status; a job must fit its role, and a role alone takes that role's own job) → safe member record |
| POST | `/api/business/leave` | Any member + password step-up; `{expected_membership_version, idempotency_key, current_password}` → revokes own membership |
| POST | `/api/business/invitations` | `member_manage` + step-up; `{email, role, job?, idempotency_key, current_password}` → safe invitation; encrypted 48-hour link queued atomically (requires configured lifecycle mail) |
| POST | `/api/business/invitations/{id}/resend` | `member_manage`; `{expected_version, idempotency_key, current_password}` → old token invalidated, new link queued |
| POST | `/api/business/invitations/{id}/revoke` | `member_manage`; same body → token invalidated |
| GET | `/api/business/onboarding` | `business_configure`; `{business_id, settings, business_types}` ([`business_types`](#settings-and-readiness)); the two saves below answer with the same shape |
| PUT | `/api/business/onboarding` | `business_configure`; `{expected_version, idempotency_key, settings}` → saved settings |
| POST | `/api/business/onboarding/complete` | Same body; also sets `onboarding_completed_at` once and, when the business has no accounting period, opens one for the current calendar year in the shop's time zone (audited `period.open_first_year`) in the same transaction |

Step-up: every body above that takes `current_password` may send `google_confirmation` (from `POST /api/auth/google/confirm`) instead; sending both, or a confirmation that is unknown, used, older than 5 minutes, from another session or for a Google account no longer connected, is `401 unauthenticated`. The confirmation is spent only when the command commits.

Member records carry identity ID, email, display name, role, status and membership version; invitation records carry ID, email, fixed role, status, version and expiry. They never contain raw tokens, hashes or envelopes. Errors: `409 version_conflict`, `409 last_active_admin`, `409 idempotency_mismatch`, foreign IDs `404`, KDF saturation `503`.

### Shop access

A shop started by signup waits for the product owner after setup ([platform spec](specs/platform.md#shop-access)).

| Method | Route | Request → response |
| --- | --- | --- |
| POST | `/api/business/access` | Session + CSRF, allowed while waiting; `{code}` (6 digits, spaces and dashes ignored) → `{access_pending: false}`. Wrong `422 access_code_wrong`; every fifth wrong code locks it `429 rate_limited` (15 minutes, doubling each lock, up to a day); bad format, setup not finished or no code sent yet `400 validation_failed`. An approved shop gets 200 |
| POST | `/api/business/access/ask-again` | Owner, allowed while waiting; no body → `{access_pending: true}`. A declined shop waits again and the approver gets a new code and link; a shop that is not declined is unchanged. After a second decline `409 access_declined_final` |
| POST | `/api/access/inspect` | Anonymous, public per-IP throttle; `{token}` from the emailed link → `{shop_name, owner_email}`; changes nothing |
| POST | `/api/access/approve` | Anonymous, same throttle; `{token}` → `{shop_name, owner_email}`; approves the shop and spends the link |

Both link routes return `404 access_link_invalid` for an unknown, used or already approved link.

### Help, notices and records

Shop-side routes for Khanect support, Console announcements and the owner's records download ([platform spec](specs/platform.md#support-records-and-closing)).

| Method | Route | Request → response |
| --- | --- | --- |
| POST | `/api/support/requests` | Any member, allowed while waiting; `{topic: "question"\|"problem"\|"account"\|"idea", message (1–2000), page?}` → 201 `{request_id, topic, message, created_at, done_at}`. Managed accounts only (legacy `400` "Sign in with your email to contact Khanect support."); more than five an hour per person `429 rate_limited` |
| GET | `/api/support/requests` | Allowed while waiting; the person's latest 20 requests in this shop, as a bare array of the POST shape. `done_at` is set once Khanect marks it done |
| POST | `/api/shop-data/export` | Owner of a managed shop (legacy `403`), not while waiting, allowed during maintenance; no body → 200 `application/zip` `kawave-records-YYYY-MM-DD.zip` with `Cache-Control: private, no-store` and `nosniff`. One CSV per shop table plus `README.txt`; sessions, idempotency keys, sign-in throttles, two-factor secrets, the migration log, secret-like columns and binary columns are left out, and cells that start like a formula are guarded. One download at a time per server and per shop, then a 10-minute wait (`429 rate_limited`); over 256 MiB `422 export_too_large`. Each download is recorded for the Console |
| GET | `/api/announcements` | Allowed while waiting; `{notices: [{announcement_id, kind: "news"\|"maintenance"\|"problem", title_en, body_en, title_ar, body_ar, starts_at, ends_at, dismissible}], maintenance: {starts_at, ends_at, active}\|null}`: at most five current notices for this shop, newest first, without ones this person dismissed; `maintenance` is a planned or running window |
| POST | `/api/announcements/{id}/dismiss` | Allowed while waiting → 204, for this person only. A notice that is not dismissible `400` "This notice stays until it ends."; unknown or not shown to this shop `404` |

### Console

Khanect's own staff area ([approved Console contract](specs/platform.md#approved-console-contract)). It has its own accounts and sessions, apart from every shop: the `khanect_console_session` cookie (Path `/api/console`, HttpOnly) and the `khanect_console_csrf` cookie, whose value every write sends as `x-csrf-token`. A shop session never reaches these routes and a Console session never reaches shop routes. While `KHANECT_CONSOLE_TOTP_KEY` is unset every route answers `404 not_found`. Without a live Console session `GET /api/console/auth/me` answers `401 unauthenticated` and every other signed-in route `404 not_found`, so they say nothing about who uses the Console; a write without the CSRF token is `403 csrf_rejected`. A session lasts 12 hours and ends after 30 idle minutes. Writes are limited to 60 a minute per account. Bodies with unknown fields are `400 validation_failed`. Maintenance does not apply to the Console.

**Roles.** `super_admin` may do everything. `support` reads everything and may only add and pin notes, reset a password, resend setup, unlock, sign a person out, resend or revoke an invitation, send the test email and mark support requests done. `viewer` only reads. Every role manages its own account. Anything else is `403 forbidden`.

**Code again.** Rows marked *code again* need an authenticator code within the last 10 minutes (`POST /api/console/auth/step-up`), else `403 step_up_required` ("Enter the code from your authenticator app to continue.").

**Writes.** Unless a row says otherwise, a write's body is `{reason, idempotency_key}`. `reason` is trimmed, 1–500 characters ("Say why."), with no control characters other than line breaks; it is written to `console_audit` with the change. `idempotency_key` is 8–128 characters of letters, digits and `-_.:`. A key the same operator already used for the same action on the same target, with the same body, returns the stored answer and changes nothing; the same key with a different body is `409 idempotency_mismatch`; the same key for another action or target is `409 conflict` "This request key was already used for something else." Unknown shop, person, plan, note, invitation or request `404`. Some actions answer `false` when there was nothing to change (for example `{approved: false}` for a shop that was not waiting).

Sign-in and own account:

| Method | Route | Request → response |
| --- | --- | --- |
| POST | `/api/console/auth/sign-in` | `{email, password, code?}` → `204` and the cookies. Wrong email or password `401 unauthenticated`; right password without `code` `two_factor_required`; a wrong code is refused like the shop sign-in's code |
| POST | `/api/console/auth/sign-out` | CSRF → `204`, ends this session and clears the cookies |
| GET | `/api/console/auth/me` | `{operator: Me}` |
| POST | `/api/console/auth/step-up` | CSRF; `{code}` → `{stepped_up_until}`. A wrong or locked code is audited as `step_up.failed` |
| POST | `/api/console/auth/setup/inspect` | `{token}` → `{email, display_name, password_set}`; an unknown, used or expired link `404 console_link_invalid` |
| POST | `/api/console/auth/setup/password` | `{token, password}` for a new account, or `{token, current_password}` after an authenticator reset → `{secret, otpauth_uri}` |
| POST | `/api/console/auth/setup/finish` | `{token, code}` → `{recovery_codes}`; the account is ready to sign in |
| POST | `/api/console/auth/confirm-email` | `{token}` → `204`; the new address becomes the sign-in email |
| PATCH | `/api/console/account/profile` | CSRF; any of `{display_name, locale, time_zone, theme}` → `204` |
| PATCH | `/api/console/account/notifications` | CSRF; `{new_shop, long_wait, failed_email, daily_summary}` (booleans) → the same shape. The emails this operator gets about the Console |
| GET, PUT, DELETE | `/api/console/account/photo` | GET the photo; PUT `{bytes_base64, mime}` → `204`; DELETE → `204` |
| POST | `/api/console/account/email` | CSRF; `{new_email, current_password}` → `204`, a link goes to the new address; wrong password `current_password_wrong` |
| GET | `/api/console/account/security` | `{password_set_at, authenticator: {enabled_at, recovery_codes_left, locked_until, replacing}, sessions: [{session_id, device_name, client_ip, created_at, last_seen_at, expires_at, current}], history: [{action, occurred_at, device_name, client_ip}], stepped_up_until}` |
| POST | `/api/console/account/password` | CSRF; `{current_password, new_password}` → `204`; every session ends, this one too |
| POST | `/api/console/account/authenticator/start` | CSRF, code again → `{secret, otpauth_uri}`; the old app works until confirmed |
| POST | `/api/console/account/authenticator/confirm` | CSRF; `{code}` from the new app → `204`; every session ends |
| POST | `/api/console/account/recovery-codes` | CSRF, code again → `{recovery_codes}`; the old ones stop working |
| POST | `/api/console/account/sessions/sign-out-others` | CSRF → `{ended}` |
| DELETE | `/api/console/account/sessions/{id}` | CSRF → `204`; ending the current one clears the cookies |

Watch (reads for every role):

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/console/summary` | `{waiting}`: shops that finished setup and wait for approval |
| GET | `/api/console/overview` | `?days=30\|90` (default 30) → `{attention: {waiting, oldest_waiting_at, failed_creation, emails_failed_week, people_locked, invitations_expiring, shops_at_member_limit, stalled, support_open}, shops: {waiting, setup, approved, declined, suspended, failed}, people: {active_day, active_week, active_month, signed_in_now}, signups: {this_week, last_week}, trend: [{day, signups, active_shops}], recent: [ActivityEntry] (≤20), system: {backup, credentials_due}}`. Internal shops are left out of the counts |
| GET | `/api/console/activity` | `?operator, shop, person, kind (shops\|people\|plans\|console), from, to, cursor, limit (default 50, max 200)` → `{entries: [ActivityEntry], next_cursor}`, newest first. `ActivityEntry` is `{audit_id, occurred_at, actor_kind, actor_id, actor_name, action, target_kind, target_id, target_name, business_id, shop_name, reason, before, after, device_name, client_ip}` |
| GET | `/api/console/activity/export` | Same filters → `text/csv` `console-activity.csv`, at most 10,000 rows |
| GET | `/api/console/operators` | `{operators: [{operator_id, display_name, email}]}`, for the activity filter |
| GET | `/api/console/sign-ins` | `{locked: [{identity_id, email, display_name, code_locked_until, sign_in_blocked_until, shops}], signed_in: [{business_id, shop_name, internal, people, sessions}], console_failed_day}` |
| GET | `/api/console/email` | `{mail: "off"\|"resend"\|"local", quota: {used, limit}, staff: {used, limit}, shop_share, pending, oldest_pending_at, by_purpose: [{purpose, sent, waiting, failed}] (last 7 days), staff_shops: [{business_id, shop_name, used}], failed: [{id, purpose, recipient, status, attempts, last_error, created_at, business_id, shop_name}] (≤50)}`. `staff` is today's staff notice budget for all shops and `shop_share` each shop's part of it |
| POST | `/api/console/email/test` | `{idempotency_key}` (no reason) → `{sent_to}`: a test email to the operator. Mail off `409 mail_off` |
| GET | `/api/console/system` | `{release: {name, commit}, data: {control_applied, control_latest, shop_latest}, database_bytes, jobs: {email_pending, email_oldest_pending_at, totals_last_day}, services: {mail, google_sign_in, registration_open, approver_email, document_renderer}, backup: {state: "not_set"\|"missing"\|"unreadable"\|"failed"\|"late"\|"ok", finished_at, size_bytes}, credentials: [{key, expires_on, days_left, level: "ok"\|"soon"\|"urgent"\|"expired"}]}`. `backup` reads `KHANECT_BACKUP_STATUS_FILE` ([development](development.md#environment-variables)); `late` is over 36 hours old |

Shops:

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/console/shops` | `{shops: [ShopRow]}`: waiting shops first (oldest request first), then shops still in setup, then the rest, newest first; at most 500 shops |
| GET | `/api/console/shops/{business_id}` | `ShopDetail` |
| POST | `/api/console/shops/{business_id}/approve` | Code again → `{approved}` (`false` when the shop was not waiting) |
| POST | `/api/console/shops/{business_id}/decline` | Code again → `{declined, can_ask_again}`. The reason is shown to the shop. The owner may [ask again](#shop-access) once |
| POST | `/api/console/shops/{business_id}/ask-details` | → `{asked}`; emails the reason to the owner as a question; the shop keeps waiting. Mail off `409 mail_off` |
| POST | `/api/console/shops/{business_id}/resend-approver` | → `{sent}`; a new approval code and link to the approver for a waiting shop. No approver email or mail `409 mail_off` |
| POST | `/api/console/shops/{business_id}/suspend` | Code again → `{suspended, sessions_ended}`; every session in the shop ends and nobody can sign in to it |
| POST | `/api/console/shops/{business_id}/reactivate` | Code again → `{reactivated}`; a closed shop `409 conflict` |
| POST | `/api/console/shops/{business_id}/close` | Code again; `{confirm_name, reason, idempotency_key}` → `{closed, sessions_ended}`. Only a suspended shop; `confirm_name` must equal the shop name ("Type the shop's name exactly to close it."); an active shop is `409 shop_not_suspended` ("Suspend the shop before closing it."). Nothing is deleted |
| POST | `/api/console/shops/{business_id}/offer-export` | → `{sent, owners}`; emails the owners that they can download their records. Mail off `409 mail_off`; a closed shop `409 conflict` |
| POST | `/api/console/shops/{business_id}/sign-out` | Code again → `{sessions_ended}` for everyone in the shop |
| POST | `/api/console/shops/{business_id}/retry-creation` | `{idempotency_key}` (no reason) → `{retried, status, last_error}`; retries a shop whose creation failed |
| POST | `/api/console/shops/{business_id}/internal` | `{internal, reason, idempotency_key}` → `{internal}`; internal shops are left out of Console counts |
| GET | `/api/console/shops/{business_id}/notes` | `{notes: [{note_id, body, pinned, author_name, created_at}]}` |
| POST | `/api/console/shops/{business_id}/notes` | `{body (1–2000), idempotency_key}` (no reason) → `{note_id}`. Notes are never edited or deleted |
| POST | `/api/console/shops/{business_id}/notes/{note_id}/pin` | `{pinned, idempotency_key}` → `{pinned}` |
| PUT | `/api/console/shops/{business_id}/allowances/{limit}` | Code again; `{extra?, ends_at?, reason, idempotency_key}` → `{limit, extra, ends_at}`: extra room on one plan limit for this shop, until `ends_at` or for good; `extra: null` removes it. The owners get a `shop_plan_changed` email when it changes |

People in one shop (a person's place in that shop):

| Method | Route | Request → response |
| --- | --- | --- |
| POST | `/api/console/shops/{business_id}/people/{identity_id}/role` | Code again; `{role, job?, expected_membership_version, reason, idempotency_key}` → `{changed, member}` |
| POST | `/api/console/shops/{business_id}/people/{identity_id}/permissions` | Code again; `{overrides, expected_permissions_version, reason, idempotency_key}` → `{permissions}` ([staff permissions](#staff-permissions)) |
| POST | `/api/console/shops/{business_id}/people/{identity_id}/remove` | Code again; `{expected_version, reason, idempotency_key}` → `{removed}` |
| POST | `/api/console/shops/{business_id}/people/{identity_id}/make-owner` | Code again; `{expected_membership_version, former_owner?: {identity_id, role, expected_membership_version}, reason, idempotency_key}` → `{changed, member, former_owner}` |
| POST | `/api/console/shops/{business_id}/invitations/{invitation_id}/resend` | `{expected_version, reason, idempotency_key}` → `{invitation}` |
| POST | `/api/console/shops/{business_id}/invitations/{invitation_id}/revoke` | Same body → `{invitation}` |

Shop limits and the last-owner rule apply as in the shop's own team routes (`409 plan_limit_reached`, `409 last_active_admin`, `409 version_conflict`).

People (the person's account, in every shop):

| Method | Route | Request → response |
| --- | --- | --- |
| POST | `/api/console/people/{identity_id}/reset-password` | → `{sent}`; a password reset link |
| POST | `/api/console/people/{identity_id}/resend-setup` | → `{sent}`; nothing waiting `409 nothing_pending` |
| POST | `/api/console/people/{identity_id}/unlock` | → `{unlocked}`; clears sign-in and code locks |
| POST | `/api/console/people/{identity_id}/sign-out` | → `{sessions_ended}` |
| POST | `/api/console/people/{identity_id}/reset-authenticator` | Code again → `{reset, sessions_ended}`; turns two-factor sign-in off |
| POST | `/api/console/people/{identity_id}/suspend` | Code again → `{suspended, sessions_ended}`; refused for a shop's only owner |
| POST | `/api/console/people/{identity_id}/reactivate` | Code again → `{reactivated}` |
| POST | `/api/console/people/{identity_id}/email` | Code again; `{new_email, reason, idempotency_key}` → `{sent}`; a 24-hour link to the new address, confirmed by [`POST /api/auth/email-change/confirm`](#account-lifecycle-pre-auth) |

Unknown person `404` "Person not found." Emails need mail on (`409 mail_off`).

Plans:

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/console/plans` | `{plans: [{plan_id, name, max_members, max_owners, max_accountants, max_cashiers, max_locations, max_products, max_document_emails_per_day, ai_questions_per_month, features, is_default, version, shop_count, updated_at}]}`; a null limit means no limit; `ai_questions_per_month` is a number, 0 for none |
| POST | `/api/console/plans` | Code again; `{name, max_members, max_owners, max_accountants, max_cashiers, max_locations, max_products, max_document_emails_per_day, ai_questions_per_month, features, is_default, reason, idempotency_key}` → the plan. `features` holds only `"document_email"` today; `ai_questions_per_month` is required, 0 to 100,000 |
| PATCH | `/api/console/plans/{plan_id}` | Code again; the same body plus `expected_version` → the plan. Shops are not emailed |
| POST | `/api/console/plans/{plan_id}/assign` | Code again; `{business_ids (1–200), trial_ends_at?, reason, idempotency_key}` → `{moved, plan_id}`. With a trial end the shop returns to the default plan after it. Owners of shops whose plan or trial really changed get a `shop_plan_changed` email |

Sign-up and maintenance:

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/console/settings` | `{settings: {signup_open, google_signup_open, approval_required, allowed_countries (null for every country), blocked_email_domains, maintenance_starts_at, maintenance_ends_at, version, updated_at, updated_by_name}, server: {registration_enabled, email_configured, google_configured, …}, signup_open, google_signup_open, in_maintenance}`. The top-level `signup_open` and `google_signup_open` are sign-up as people see it: the server and these settings together |
| PUT | `/api/console/settings` | Code again; every settings field plus `expected_version, reason, idempotency_key` → `{version}`. With `approval_required: false` a shop is approved when it first finishes setup (`approved_via: "automatic"`). [Maintenance](#maintenance) applies while start ≤ now < end |

Announcements:

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/console/announcements` | `{announcements}`, at most 200, newest first |
| POST | `/api/console/announcements` | Code again; `{kind: "news"\|"maintenance"\|"problem", audience: "all"\|"shops"\|"country", business_ids (1–500 for shops), country_code (for country), title_en (1–120), body_en (≤1000), title_ar, body_ar, starts_at? (within 90 days), ends_at? (after the start), dismissible, reason, idempotency_key}` → `{announcement_id}`. Shops read it from [`GET /api/announcements`](#help-notices-and-records) |
| POST | `/api/console/announcements/{announcement_id}/end` | Code again → `{ended_at}`; already ended `409 conflict` |

Console team:

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/console/team` | `{members: [{operator_id, email, display_name, role, status, has_authenticator, created_at, last_sign_in_at}]}` |
| POST | `/api/console/team` | Code again; `{email, display_name, role, reason, idempotency_key}` → `{operator_id}`; a setup link goes to the email. An email already in use `409 conflict` |
| POST | `/api/console/team/{operator_id}/role` | Code again; `{role, reason, idempotency_key}` → `{role}` |
| POST | `/api/console/team/{operator_id}/disable` | Code again → `{status: "disabled"}`; their sessions end |
| POST | `/api/console/team/{operator_id}/enable` | Code again → `{status}`: `active` again, or `pending` with a new setup link when the account has no password or authenticator |

No one changes their own role or status here, and the last active super admin cannot be demoted or disabled (`409 conflict` "Keep at least one active Super admin.").

AI ([contract](specs/ai.md#console)):

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/console/ai` | Service settings, plans, requests, shops and the month's totals |
| PUT | `/api/console/ai/service` | Code again; pause, how to pay, questions a day for all shops |
| POST, PATCH | `/api/console/ai/plans`, `/api/console/ai/plans/{id}` | Code again; add or change a plan or an extra pack |
| GET | `/api/console/shops/{id}/ai` | One shop's payer, questions, payments and request; never a key |
| POST | `/api/console/shops/{id}/ai/payments`, `…/payments/{payment_id}/reverse`, `/api/console/shops/{id}/ai/gift` | Code again; record or reverse a payment, or give questions |

Support inbox:

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/console/support` | `?show=open\|done\|all` → `{requests: [{request_id, topic, message, page, created_at, done_at, done_by_name, business_id, shop_name, sender_name, sender_email}]}`, at most 200, open first |
| POST | `/api/console/support/{request_id}/done` | `{idempotency_key}` (no reason) → `{done}` (`false` when already done) |

`Me` is `{operator_id, email, display_name, role, locale, time_zone, theme, photo_version, session_expires_at, stepped_up_until, mail_available, notifications: {new_shop, long_wait, failed_email, daily_summary}}`.

`ShopRow` is `{business_id, shop_name, status, access_status, setup_finished, owner_email, owner_name, members_active, members_total, created_at, requested_at, approved_at, approved_via, last_seen_at, declined_at, decline_reason, rerequest_count, info_requested_at, suspended_at, suspended_reason, closed_at, internal, last_error, setup_nudged_at, last_export_at}`. `access_status` is `pending`, `approved` or `declined`.

`ShopDetail` is `{shop: ShopRow, setup, members, invitations, limits}`. `setup` is `{business_profile, base_currency, tax_status, business_address, business_phone, business_email, country_code, time_zone, onboarding_completed_at}` or `null` when the shop is not ready. `members` are `{identity_id, email, display_name, role, status, joined_at, last_seen_at, membership_version, account_active, two_factor_on, two_factor_locked, sign_in_locked, setup_pending, sessions_open, permissions}`. `invitations` are the shop's invitations (at most 200). `limits` is `{plan: {plan_id, name, limits, features, trial_plan_id, trial_ends_at, trial_ended} | null, limits: [LimitUse]}`, where `LimitUse` is `{limit, allowed, used, extra, extra_ends_at}` and `allowed` is null for no limit.

### Staff permissions

The owner adjusts what one person may do on top of their role (owner decision 12 Oct 2026; rules in the [platform spec](specs/platform.md#roles-and-capabilities)). One route serves managed and legacy businesses.

`permissions` (team members, legacy user rows, and the PUT response) lists the seventeen per-person keys in this order: `sales_document_issue`, `price_override`, `backdate`, `sale_return`, `customer_payment_record`, `delivery_request`, `correction_issue`, `document_reverse`, `purchase_record`, `supplier_payment_record`, `catalog_write`, `stock_manage`, `party_write`, `schema_manage`, `kitchen_update`, `rooms_update`, `agents_manage`:

```json
{ "key": "price_override", "allowed": true, "default": false, "adjustable": true }
```

`allowed` is effective, `default` is the role default, `adjustable` says whether the owner may change it for this person (never for owners/admins).

`PUT /api/business/staff/{user_id}/permissions` (managed: `member_manage` + step-up with `current_password` or `google_confirmation`, `{user_id}` is the member's identity ID; legacy: owner + current password):

```json
{
  "overrides": { "price_override": true, "backdate": true, "sale_return": false },
  "expected_permissions_version": 1,
  "current_password": "…"
}
```

→ 200

```json
{
  "user_id": "…",
  "permissions": [{ "key": "price_override", "allowed": true, "default": false, "adjustable": true }, "…16 rows"],
  "permissions_version": 2
}
```

- Replaces the person's whole set; keys left out return to the role default, and values equal to the default are dropped. A non-adjustable key is accepted only when it repeats the default.
- Content-idempotent: when the stored set already equals the request (for example a retry after success), 200 with the current state and no new version or audit, whatever `expected_permissions_version` says. Otherwise a stale version is `409 version_conflict` with `details.current_version`.
- `400 validation_failed` with `details.fields` `{"<key>": "unknown"}`, `{"<key>": "not_adjustable"}` or `{"user_id": "owner_target"}` (owners/admins always have every permission). Wrong or missing current password `401 unauthenticated` (existing step-up convention); caller without authority `403`; unknown, inactive, suspended or removed person `404`; KDF saturation `503`.
- Audited as `staff.permissions_update` (`entity_type: "user"`, payload `{business_id, role, prior_version, version, overrides, changed}`), never the password.
- Effect: the person's next request uses the new set, and a queued email whose sender has lost `delivery_request` is suppressed at send time (`sender_authority_lost`). No sign-out: `GET /api/auth/me` capabilities change, which resets their client session state. A role or job change, or an accepted invitation, clears the person's adjustments and bumps `permissions_version` in the same transaction.
- With job defaults (below), a person's `default` and the rows kept are measured against their job's default, so a person can still differ from a changed job default either way.

### Job permissions

The owner's own starting permissions per job (12 Dec 2026, migration 0137). Owner (admin) only; anyone else `403`. A person's own adjustment wins; their job's default applies where they have none ([platform](specs/platform.md#roles-and-capabilities)).

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/business/job-permissions` | `{jobs: [{job, label, base_role, member_count, custom}], capabilities: [key], grants: {job: {key: bool}}, adjustable: {job: [key]}, version}`. `jobs` are `manager`, `accountant`, `cashier`, `waiter`, `kitchen` and `housekeeping` (the owner always has everything); `member_count` counts active people in the job; `custom` is true when the job has any changed default. `grants` holds every per-person permission's starting value for each job; `adjustable` (added to the brief's shape) lists which the owner may change |
| PUT | `/api/business/job-permissions` | `{grants: {job: {key: bool}}, expected_version, current_password}` (managed: or `google_confirmation`) → the GET shape. Owner only, with the same password step-up as a per-person change: a missing or wrong proof is `401`. `price_override` and `backdate` are per-person grants only (docs/policies.md): they are not in the GET's `capabilities`, `grants` or `adjustable`, a value other than the built-in is `400` with `details.fields` `{"<job>.<key>": "per_person_only"}`, and any such job row stored earlier is dropped on the next save. Jobs left out keep their defaults, and keys left out within a sent job keep theirs. A value equal to the built-in default stores nothing. A key the job cannot adjust (when it differs from the built-in), an unknown key or an unknown job is `400` with `details.fields` `{"<job>.<key>": "not_adjustable" \| "unknown"}` or `{"<job>": "unknown_job"}`. Content-idempotent; otherwise a stale version is `409 version_conflict`. A change bumps the version and the `permissions_version` of everyone in the changed jobs, and is audited `job_permissions.update` |
| POST | `/api/business/job-permissions/reset` | `{expected_version, current_password}` (managed: or `google_confirmation`) → the GET shape, with the same step-up as PUT, with every job back on the built-in defaults. Audited `job_permissions.reset` |

New jobs cannot be added from this page: a person's job is a fixed list checked by the database and the server.

Onboarding `settings` uses the `PATCH /api/settings` fields plus optional business address/phone/email, `document_template_default` (`simple`/`detailed`) and `document_paper_default` (`a4`/`a5`/`thermal`), and the shop location below. Omitted fields are preserved; empty contact strings clear them. A save atomically validates settings, bumps `configuration_version`, syncs the business directory name and writes audit/receipt; concurrent same-version saves yield one success and one `409`. Completing setup may also send `starter`, a list of the parts of the shop type's starter setup to add: `sections` (catalog sections), `tables` and `options` (option groups); an unknown part is refused. Only the first completion adds them, in the same transaction; a part the type does not have, or a name the shop already uses, is skipped, and leaving `starter` out adds nothing. Electronics has sections; a restaurant has sections and 8 tables; a café has sections and options; a hotel has sections and 6 `rooms`. With `rooms`, the optional `starter_room_price` is what a night costs (above 0, at the currency's minor units, else `400 validation_failed`); without it the room type has no price. Each `business_types` entry lists its parts as `starter: [{part, names}]`, so setup can offer them. Setup creates no financial or stock records.

### Settings and readiness

`GET /api/settings` returns shop settings, `business_profile` (`electronics`/`general_retail`/`restaurant`/`cafe`/`clothing`/`hotel`), `capabilities` `{device_identity, trade_ins, warranties, immediate_services, delivery, table_service, rooms}`, `business_types` (every type the shop may choose, in the order shown: `[{value, defaults, locked}]`, where `defaults` are the switches the type starts with and `locked` names the ones it fixes), `configuration_version`, `onboarding_completed_at`, the shop location (`country_code`, `time_zone`, `base_currency`, `money_scale`) and the document fields below.

Shop location ([policy](policies.md#shop-location)): `PATCH /api/settings` and onboarding take optional `country_code` (ISO 3166-1 alpha-2), `time_zone` (IANA) and `base_currency` (ISO 4217); the server sets `money_scale` from the currency. Leaving all three out keeps the location. `time_zone` may be left out when the country has one zone, or when the country does not change. `base_currency`, when sent, must be the country's currency. Errors: `400 country_unknown` (not in the country list), `400 time_zone_required` (the country has several zones), `400 time_zone_invalid` (not one of the country's zones), `400 currency_mismatch`, and `409 currency_locked` when any value would change after the first posting (journal, posted document, stock cost, settlement, nonzero till opening or admitted transaction date); sending the same values is accepted. The location is in `GET /api/business/onboarding` `settings`, `GET /api/settings` and `/api/auth/me` `current_business.location`.

Owner `PATCH /api/settings` may change shop name (trimmed, 1–120 UTF-8 bytes; longer → "Use a shorter name: up to 120 English letters or about 60 Arabic letters."), `business_website` (saved as a bare lowercase host with an optional path such as `shop.qa/menu`; any `http(s)://` and trailing `/` dropped; 4–253 characters), `commercial_registration` and `tax_number` (trimmed, 1–40 letters, digits, spaces, `-` or `/`), tax treatment flags, warranty text, `warranty_duration_days` (whole days ≥ 0; omitted keeps it, `null` clears the default) and the retail profile. Electronics requires device identity; trade-ins and warranties require device identity in either profile. Turning device identity off is refused with `409` ("N devices are still in stock. Sell, return or write them off before you turn off IMEI and serial number tracking.") while any device is available, on return hold or in transit. While device identity is off, the server refuses new device intake with `409` ("IMEI and serial number tracking is turned off. …"): purchase and opening device lines, trade-ins, and creating a serialized item or changing an item to serialized; the catalog import preview flags serialized rows on `tracking_mode`. While trade-ins are off, `POST` trade-in returns `409` ("Trade-ins are turned off. …"). The checks share-lock the settings row, so a Features save and a posting never cross. A new shop type sets its usual switches, except ones the owner changed from the old type's usual setting, unless the new type fixes them. Profile changes affect future workflows only; they never rewrite posted documents, stock, devices, balances, warranty snapshots or accounting policy. The write is a locked read/merge/write/audit, audited as `settings.patch` with the profile, capabilities, location, `prior_version`, `configuration_version` and `changed_fields` (which of `business_website`, `commercial_registration` and `tax_number` changed; never their values). For the website, CR and tax number an omitted field keeps its value and an empty one clears it; they are kept for the shop's records and do not print on documents.

Document fields: `quote_validity_days` (1–365 or null), `invoice_default_notes` (≤2000), `quote_default_terms` (≤4000), `payment_details_text` (≤2000), `receipt_footer_text` (≤500), `return_policy_text` (≤2000), `receipt_shows_reference_notes` (bool), `invoice_number_prefix` / `quote_number_prefix` (null or `^[A-Z0-9]([A-Z0-9-]{0,10}[A-Z0-9])?$` without `--`), `document_template_default`, `document_paper_default` and `logo` (`null` or `{asset_id, sha256, mime, byte_size, width, height, uploaded_at}`). Limits count Unicode characters; line breaks and tabs are allowed, other control characters are not. Validity days, default notes and default terms are UI prefills only.

| Method | Route | Request → response |
| --- | --- | --- |
| PATCH | `/api/settings/documents` | Owner/accountant; `{expected_version, ...document fields}` → full settings. `appearance_default` (the look object, or `null` for the classic paper) is the look new invoice drafts and quotes freeze when they have none; settings return it. Issued documents keep theirs. Unknown fields rejected; omitted fields kept; `null`/blank clears; prefixes uppercased. Stale version `409 version_conflict`. Audits `settings.documents.patch`. |
| POST | `/api/settings/logo` | Owner/accountant; `{expected_version, logo_base64, logo_mime}`; PNG/JPEG/WebP only, ≤256 KiB decoded, magic bytes must match. Stores an immutable `business_logo_assets` row (deduplicated by SHA-256) and points the current logo at it. |
| DELETE | `/api/settings/logo` | Owner/accountant; `{expected_version}`; clears the pointer only (404 when none); assets are never deleted |
| GET | `/api/settings/logo` | Staff; current bytes, `ETag` = SHA-256, `Cache-Control: private, no-cache`, 304 on match, 404 when none |
| GET | `/api/business-logos/{id}` | Staff; any immutable asset (for frozen document logos), `Cache-Control: private, max-age=31536000, immutable` |
| PUT | `/api/settings/service-charge` | `business_configure`; `{percent, dine_in_only}` → full settings (`service_charge_percent`, `service_charge_dine_in_only`). `percent` null or blank turns it off; otherwise above 0 and at most 50 (`400`). A change applies to later sales only; each sale keeps the percent it was charged at |
| GET | `/api/readiness` | Owner; read-only local-pilot inventory (see below) |

Numbering: a configured `invoice_number_prefix` applies to newly posted `sale` documents as `{prefix}-{8-digit sequence}`; other types keep `KW-{type}-…`. A configured `quote_number_prefix` applies to new quotations as `{prefix}-{6-digit sequence}`; held carts keep `HC-`, sales orders `SO-`. Null keeps `KW-SI-00000042` / `QT-000042`. Existing numbers never change and sequences continue across prefix changes.

Freezing: a new sale snapshot captures payment details, footer, return policy, the current logo reference and the receipt flag as `render_document.issuer_presentation`; a new quote revision freezes the same object (without the receipt flag). Issued documents never read live settings again. Details: [documents spec](specs/documents.md).

`GET /api/readiness` reports observed or missing profile-specific catalog, staff, current-date open period, unreversed stock/document, partial-receipt and zero-variance till facts. `recorded_facts_require_review` means an owner must still inspect a coherent linked run; there is no automatic ready state. The read writes nothing.

### POS bootstrap, home, alerts and dates

- `GET /api/pos/bootstrap` → `{settings, open_periods, parties, variants, services, cash_sessions, warranty_policies, products}` (same shapes as the list GETs). Cashiers receive every open till plus their own past tills; owners/accountants the shop-wide list.
- `GET /api/pos/sell-bootstrap` → `{open_periods, customers, variants, services, cash_sessions}` with every open till for all roles. `customers` holds the active customers, each as `{id, display_name, phone, email, is_customer, is_active, has_overdue_receivables, avatar_version}`. `variants` holds only active items of active products, each with its `reference_cost`, `stock_mode` and product facts (name, trim, brand id/name/logo flag, category, specs); an archived product's items leave Sell. Each item also carries its category's `category_id`, `category_sort_order`, `category_colour` and `category_icon`, the product's `local_name`, `station` and `sold_out`, its picture's `image_id` (or `null`), `on_hand` and `has_options`. `on_hand` is the quantity the till can sell at the shop's current location as a four-place quantity string: counted stock for quantity items, available devices for serialized items, and `null` for made-to-order items; reservations and expired lots are not taken off, and posting still refuses them. `has_options` is true when the product has a live option group. `GET /api/pos/sell-variants` returns that list alone, and `GET /api/pos/sell-customers` returns `customers` alone. `GET /api/pos/sell-stock?document_id=` returns `[{variant_id, on_hand}]` for every active item that posted sale moved stock for (its lines, the phones it sold and the ingredients its recipes used), sorted by `variant_id`, with `on_hand` worked out exactly as in the list; any other document kind, an unknown id or a sale that moved no stock gives `[]`, and an empty or over-long id `400 validation_failed`. Sell reads it after its own sale to update those units instead of reading the whole list again, and still reads the whole list when its last whole read is older than 30 s. Both bootstraps read on at most two of the shop's connections at once.
- `GET /api/home-summary` → `{sales_total, transactions, available_devices, catalog_empty, parties_empty}` for the current shop day (posted sales after line discounts, counted on their business date `transaction_date` so a back-dated sale posted today is not today's; legacy sales without one use the shop-time day of `posted_at`; reversed documents, sales with a posted reversal and returns excluded; devices `available` only). `catalog_empty` is true while the shop has no product and `parties_empty` while it has no customer or supplier, active or not. `table_service` is null unless table service is on; then it is `{open_tables, average_bill, top_items}`: tables with an open dine-in held order across the shop (labels compared without case), today's sales total over today's sales count (tips left out, service charge in; null with no sales) and today's three best-selling items by quantity (`{name, quantity}`).
- `GET /api/operational-alerts` → current snapshot of persisted conditions with links to till, due, reorder, sales/fulfillment, warranty, kitchen or quote workspaces. Ids: `open-till`, `overdue-receivables`, `reorder` (owner/accountant), `fulfillment`, `warranty`, `kitchen` (tickets not yet done, only while table service is on) and `approved-quotes` (approved quotes and orders still waiting to be fulfilled; owner/accountant). "Till is closed" appears only when no till is open in the shop. The sidebar's attention dots read the same snapshot. No state changes or notifications.
- `GET /api/transaction-date` → `{timezone (the shop's IANA zone, such as "Asia/Qatar"), today, earliest_transaction_date, can_post_historical, historical_posting_enabled, reason_max_length: 500, reason_length_unit: "unicode_scalar_values", historical_money_operations: ["customer_receipt", "supplier_payment", "customer_deposit", "supplier_advance"]}`. `can_post_historical` is the person's effective `backdate` permission.

### Calendar

One shared shop calendar (owner decision 3 Nov 2026). Every active staff member sees every event and may add, move and edit any of them; the owner removes any event, others only events they created. Events are planning records only: nothing financial or stock-related reads them, and there is no books-open or transaction-date check. Removed events are kept (never deleted) and are hidden from every route. Every write is audited (`calendar_event.create`, `.update`, `.remove`) with a summary that leaves out the title, text, links and guests.

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` | `{events: CalendarEvent[], events_truncated, people: CalendarPerson[], dates: AppDate[], dates_truncated}`; `to` is exclusive, the span 1–400 days, otherwise `400 validation_failed` |
| GET | `/api/calendar/activity?from=YYYY-MM-DD&to=YYYY-MM-DD` | `{days: [{date, kind, count}]}` for `[from, to)` (same range rules as `GET /api/calendar`), ordered by date then kind; days and kinds with nothing are left out. Counts and `…/activity/day` lists are built from the same queries |
| GET | `/api/calendar/activity/day?date=YYYY-MM-DD&kind=&cursor=` | `{entries: ActivityEntry[], next_cursor}`: what happened on that shop day, newest first, 100 per page. `kind` (optional) narrows to one kind; an unknown kind, or one the viewer may not read, returns `{entries: [], next_cursor: null}`. `cursor` is the opaque `next_cursor` of the previous page (`null` on the last page). A missing, malformed or out-of-range `date`, or a malformed `cursor`, is `400 validation_failed` |
| POST | `/api/calendar/events` | `CalendarEventInput` + `idempotency_key` → 201 `CalendarEvent`. Exact replay → 201 with the saved event (404 once it was removed); same key, different event → `409 idempotency_mismatch`; an `id` already used (live or removed, including two requests racing for one new `id`) → `409 conflict` |
| POST | `/api/calendar/events/{id}/update` | `CalendarEventInput` (`id` optional, must equal the path) + `expected_version` → 200 `CalendarEvent` with version + 1. Replaces every field: an omitted optional field is cleared. Stale → `409 version_conflict` with `details.current_version`; unknown or removed → 404 |
| POST | `/api/calendar/events/{id}/remove` | `{expected_version}` → 204. Someone else's event as accountant or cashier → 403; stale → `409 version_conflict`; unknown or removed → 404 |

`CalendarEventInput` (unknown keys are `400`):

| Field | Rule |
| --- | --- |
| `id` | Client-made, `^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$` (for example `ev-<uuid>`); required on create |
| `title` | Trimmed, 1–200 characters, no control characters |
| `description` | ≤4000 characters (line breaks allowed) |
| `location` | ≤300 characters |
| `meeting_url` | `https://` URL with a host, ≤2000 characters |
| `color` | `blue`, `violet`, `emerald`, `amber` or `rose` |
| `calendar_id` | 1–64 characters |
| `busy` | boolean |
| `all_day` | boolean, required |
| `start`, `end` | Timed: `YYYY-MM-DDTHH:MM[:SS]` with `Z` or `±HH:MM`. All-day: `YYYY-MM-DD`, `end` exclusive. Both must match `all_day`, years 1970–2200, `end` after `start`, at most 366 days. Saved and returned exactly as sent; all-day dates are placed at midnight in the shop's time zone for range reads, and `GET /api/calendar` picks all-day events by their own dates, so a later shop time-zone change does not move them off their days |
| `time_zone` | A known IANA zone name, ≤64 characters |
| `rrule` | ≤500 characters and contains `FREQ=`; not expanded by the server. On every create and update the server stores a generous upper bound on when the series ends (from `UNTIL` or `COUNT`) for range reads; it is not returned |
| `exdates` | ≤500 instants (either shape) |
| `recurrence_id` | One instant (either shape); marks a moved single occurrence |
| `reminders` | ≤10 `{minutes_before (−40320…40320), method?: "popup" \| "email"}`; `minutesBefore` is accepted on input |
| `attendees` | ≤50 `{email (≤254, contains @), name? (≤200), status?: "accepted" \| "declined" \| "tentative" \| "pending", optional?: boolean}` |
| `organizer` | Email, ≤254 characters |
| `resource_user_id` | A staff user id (the person's timeline lane). A newly chosen person must be active; an unchanged inactive one may stay |

Null and omit: optional input fields may be omitted or `null`; blank strings and empty arrays are saved as `null`. Responses always carry every key, `null` when absent, including the optional keys inside each reminder and attendee.

`CalendarEvent` is the input fields (without `idempotency_key` and `expected_version`) plus `version`, `created_by_user_id`, `created_by_name`, `created_at`, `updated_by_name`, `updated_at`. Names come from the shop's own records: the username in the legacy shop; in a managed shop the member's display name, or the sign-in email when the display name is blank (as in Team settings). Authors keep their name after they leave. `CalendarPerson` is `{id, name}` for every active staff member (in a managed shop: an active membership and an active user), ordered by name.

`events` holds the live events overlapping `[from, to)` in the shop's zone, every live recurring master (`rrule` set) starting before `to` whose series may still run on or after `from` (the client expands repeats) and moved occurrences, which overlap like any event. A master is left out only when its `UNTIL` or `COUNT` proves the series ended before `from`: `UNTIL` is read as UTC wall time (a date-only `UNTIL` as the end of that day) with two days of slack for zone offsets; `COUNT` allows one whole period per occurrence and is used only when every period surely has an occurrence: no `BYSETPOS`, no `BYMONTH` outside a yearly rule, no `BYDAY` together with `BYMONTHDAY`, no month day past the 28th (a plain monthly or yearly repeat starting on the 29th–31st included, or a timed one starting on the 1st or the 28th, which can fall on the previous month's last day or the 29th in the viewer's zone), no weekday ordinal that some months or years lack (a yearly rule without `BYMONTH` repeats in its start month only, so it allows ordinals up to 4), and no rule part kloq does not read; a bound more than 200 years out is left open. A rule the server cannot read (for example `COUNT` with `UNTIL`) counts as open-ended. Open-ended or unboundable series are always sent. At most 2000 events, ordered by start then id, with `events_truncated` true when more matched.

`AppDate` is `{kind, date, id: "<kind>:<source id>", label, party_name, target: {type, id}}`, ordered by date, kind and id; at most 2000, with `dates_truncated` true when more matched. `label` is one line of at most 120 characters; `party_name` may be `null`. Opening `target` opens the record.

| `kind` | Who sees it | Source and `date` | `label` | `target.type` |
| --- | --- | --- | --- | --- |
| `invoice_due` | everyone | Posted documents with an open receivable, by `due_on` (earliest in range) | document number | `document` |
| `bill_due` | owner, accountant | The same for payables | document number | `document` |
| `quote_expiry` | `sales_document_read` | Issued quotes whose current revision is pending, by expiry day in the shop zone | quote number | `quote` |
| `follow_up` | everyone | Open party notes of active parties, by `follow_up_on`; `id` is `follow_up:<note id>` | first line of the note | `party` |
| `warranty_end` | everyone | Active or expired warranties, by `ends_on`; party from the sale | item and first identifier (IMEI first) | `warranty` |
| `lot_expiry` | owner, accountant | Batches with stock left, by expiry date; party is the supplier | item and batch number | `lot` |

#### Shop activity

The calendar can also show what happened in the shop. It is read-only and has no table of its own: every entry is read from a record that already exists, nothing is stored or worked out in advance. Both routes need a signed-in staff member and read from one snapshot.

`ActivityEntry`:

| Field | Meaning |
| --- | --- |
| `id` | `<kind>:<source id>`, unique and stable |
| `kind` | See the table below |
| `at` | When it was recorded (UTC instant, RFC 3339) |
| `date` | The shop day it belongs to (`YYYY-MM-DD`, shop zone). A document sits on its transaction date |
| `label` | One line of at most 120 characters: the document number, or the record's name (transfers: `<from> → <to>`; stock counts: the place; tills: `Till`) |
| `party_name` | The customer or supplier, as the invoice or register shows it; `null` when none |
| `actor_name` | Who did it, named as events are (profile name or email; never an internal `managed-` name); `null` when unknown or done by the customer |
| `location_name` | The place, only where the record has one: a document whose stock moved at one place only, transfers (the place the step happened at), stock counts, and a device still in stock (where it is now). `null` otherwise |
| `backdated` | `true` when the document's date differs from the shop day it was recorded |
| `target` | `{type, id}` of the record to open, or `null` when no page opens it |

Every key is always present (`null` when absent). An entry never carries an amount, cost, memo, note, reason or audit payload: the queries do not read them.

Kinds, who reads each, and what `target` opens:

| `kind` | Recorded when | Who reads it | `target.type` |
| --- | --- | --- | --- |
| `sale`, `sale_return`, `customer_receipt`, `customer_deposit`, `customer_deposit_refund`, `cash_movement` | A posted document of that type is saved; drafts are never listed. A cancelled document leaves this list and shows only as its `reversal` entry | Everyone | `document` |
| `warranty_claim` | A claim document is saved | Everyone | `warranty_claim` (`null` for a document without a claim row) |
| `supplier_purchase`, `customer_purchase` (trade-in), `purchase_return`, `supplier_payment`, `supplier_advance`, `supplier_advance_refund`, `cash_expense`, `card_settlement`, `inventory_adjustment`, `opening_balance`, `accountant_journal`, `trade_in_offset`, `cash_variance`, `sale_credit_note` | Same | Owner, accountant | `document` |
| `reversal` | A document is cancelled. `label`, `party_name` and `target` are the cancelled document's | Owner, accountant; a cashier only when the cancelled document is a type a cashier may open (`cashier_may_view_doc`) | `document` (the original) |
| `invoice_corrected` | The owner corrects a posted invoice (the reason is never read) | Owner, accountant | `document` |
| `customer_added` | A customer's record is made (imports included) | Everyone | `party` |
| `supplier_added` | A supplier's record is made | Owner, accountant | `party` |
| `product_added`, `service_added` | The catalog record is made | Everyone | `product`, `service` |
| `product_edited`, `service_edited` | A saved edit (audit rows `product.update`, `variant.update`, `service.update`); an item edit is labelled with the item and opens its product | Everyone | `product`, `service` |
| `quote_issued`, `quote_approved`, `quote_declined`, `quote_cancelled` | A quote is sent, approved, declined, or cancelled after it was sent. A quote's steps stay listed after approval makes it a sales order; drafts, and steps of an order itself (confirming a draft order, cancelling any order) are not listed | `sales_document_read` | `quote` |
| `purchase_order`, `purchase_order_confirmed`, `purchase_order_cancelled` | The order is created, confirmed, cancelled | Owner, accountant | `purchase_order` |
| `transfer`, `transfer_dispatched`, `transfer_received`, `transfer_returned`, `transfer_cancelled` | The matching transfer step (a loss is an `inventory_adjustment` document) | Owner, accountant | `transfer` |
| `stocktake`, `stocktake_approved` | A count is started, approved | Owner, accountant | `stocktake` |
| `till_opened`, `till_closed` | A till session opens, closes | Owner, accountant (a cashier lists only their own sessions) | none |
| `period_opened`, `period_closed`, `period_reopened` | An accounting period is opened, closed, reopened | Owner, accountant | none |
| `device_identifier_corrected`, `device_hold_released` | The device event | Owner, accountant | `device` |
| `warranty_claim_updated` | A claim changes status; `party_name` is the customer name the sale recorded | Everyone | `warranty_claim` |

`target.type` opens: `document` `/documents/$documentId`; `party` `/parties/$partyId`; `product` `/catalog?product=<id>`; `service` `/catalog?service=<id>`; `quote` `/quotes/$workId`; `purchase_order` `/purchase-orders?order=<id>`; `transfer` `/transfers?transfer=<id>`; `stocktake` `/stocktakes?stocktake=<id>`; `device` `/devices/$deviceId`; `warranty_claim` `/warranties?tab=claims&claim=<id>`.

Left out: sales orders, held carts and invoice drafts (working state), pickup and delivery steps, emailed or downloaded documents and payment reminders, public links, credit-limit overrides, reservations, and settings or team changes. An item added to an existing product, and brand or category edits, leave no record to read.

### Accounts, periods and journals

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/accounts` | Staff; chart of accounts |
| POST | `/api/accounts` | Owner/accountant; `{code, name, nature, report_group, account_purpose, is_control?, manual_posting_allowed?}` → 201; audited as `account.create` with the saved fields, in the same transaction |
| GET | `/api/periods` | Owner/accountant; all periods with status |
| GET | `/api/periods/open` | Staff; open periods only `{id, name, starts_on, ends_on}` |
| POST | `/api/periods` | Owner/accountant; `{name, starts_on, ends_on}` → 201; name 1–80 characters; creation is serialized so periods cannot overlap (`409 conflict`). Audited as `period.create` with `{name, starts_on, ends_on}`. |
| POST | `/api/periods/{id}/close` | Owner/accountant; closed periods reject posting (`409 period_closed`). Not a cash-shift close. Audited as `period.close`. |
| POST | `/api/periods/{id}/reopen` | Owner/accountant; clears close metadata. Audited as `period.reopen` with the prior closer and close time. |
| POST | `/api/journals` | Owner/accountant; `{idempotency_key, period_id, memo?, lines}` → 201; must balance (`unbalanced_journal`); cannot post to control accounts |
| GET | `/api/journals/{id}` | Owner/accountant |

### Parties

Rules for identity, contacts, roles, archive and imports: [parties spec](specs/parties.md).

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/parties` | Staff; includes `created_at`, `source_context` and archived parties |
| GET | `/api/parties/customers?status=&search=&balance=&entity_type=&customer_group_id=&id=&sort=&offset=&limit=` | Staff; the Customers register, `{rows, has_more, total}` (`total` counts every match across pages; 0 on a page past the end). Each row is a party plus `owed` (the net open receivable: unallocated receipts and credits on account offset invoices), `overdue_amount` (past-due invoice balances, capped at `owed` and never below zero), `balance` (`overdue` when the capped overdue amount is above zero, otherwise `owing` when `owed` is above zero, otherwise `settled`; `has_overdue_receivables` follows the same capped figure) and `last_activity_on` (the latest transaction date of the customer's own posted documents without a posted reversal: sales, returns, credit notes, receipts, deposits and their refunds, buybacks, trade-ins, warranty claims). `status` is `active` (default) or `archived`; `search` matches every word against name, legal name, address, phone, email, contact person, contact mobile, contact email, job title and the extra mobiles and emails (a phone-like word also matches any mobile's digits); `balance` is a comma list; `entity_type` is `person`, `company` or `unknown`; `search` is at most 120 characters; `id` narrows to one customer (the side sheet opened from a link); `sort` is `name`, `owed`, `activity` or `added` with `_asc` or `_desc` (default `name_asc`; customers without activity come last; ties by name); `offset` 0–100000 (default 0), `limit` 1–100 (default 50). `cp_filter` and `cp_sort` filter and sort by custom properties (see Custom properties). Cashiers get no credit-limit fields |
| GET | `/api/parties/suppliers?status=&search=&entity_type=&id=&sort=&offset=&limit=` | Staff; the Suppliers register, `{rows, has_more, total}` of parties, paged like the Customers register. `status` is `active` (default) or `archived`; `search` matches like the Customers search; `entity_type` is `person` (also unclassified) or `company`; `id` narrows to one supplier; `sort` is `name` or `added` with `_asc` or `_desc` (default `name_asc`). `cp_filter` and `cp_sort` filter and sort by custom properties (see Custom properties). Cashiers get no credit-limit fields |
| POST | `/api/parties` | Staff; may set both `is_customer` and `is_supplier` |
| GET | `/api/parties/{id}` | Staff |
| PATCH | `/api/parties/{id}` | Staff; identity, contacts and roles; cannot change archival state or creation source |
| POST | `/api/parties/{id}/archive` | Owner; `{expected_name, reason}` (10–500 characters); audited; links retained |
| POST | `/api/parties/{id}/restore` | Owner; audited |
| GET | `/api/parties/{id}/activity?offset=` | Staff; `{rows, has_more}`, 20 posted/reversed documents per page, newest first; cashiers see only cashier-readable types |
| GET | `/api/parties/{id}/notes` | Staff; `{rows}`, the newest 200 staff notes, each `{id, party_id, body, follow_up_on, created_by_user_id, created_by_name, created_at, done_at, done_by_name, edited_at}` |
| POST | `/api/parties/{id}/notes` | Staff with `party_write`; `{body, follow_up_on?, idempotency_key}` → 201 note; audited. `idempotency_key` (1–80 characters) is one per attempt and reused on a retry: the same author, key and note returns the saved note (201) instead of a copy, or `404` when that note has since been removed (no copy is made); the same key with another note or customer is `409 idempotency_mismatch` |
| POST | `/api/parties/{id}/notes/{note_id}/done` | Staff with `party_write`; `{done}`; only notes with a follow-up date; audited |
| POST | `/api/parties/{id}/notes/{note_id}/edit` | Staff with `party_write`; the author or the owner (`403` otherwise); `{body, follow_up_on?}` replaces the text and follow-up date of a note that is not removed → the note with `edited_at`; audited |
| POST | `/api/parties/{id}/notes/{note_id}/remove` | Staff with `party_write`; the author or the owner; 204; audited |
| GET | `/api/parties/{id}/avatar` | Staff; the profile picture bytes with its type, an `ETag` and `Cache-Control: private, no-cache`; a matching `If-None-Match` is `304`; `404` without a picture |
| POST | `/api/parties/{id}/avatar` | Staff with `party_write`; `{bytes_base64, mime}` (`image/png`, `image/webp` or `image/jpeg`, at most 128 KiB, content must match the type) sets or replaces it → the party; audited as `party.avatar_set` |
| DELETE | `/api/parties/{id}/avatar` | Staff with `party_write`; removes it (no-op without one) → the party; audited as `party.avatar_remove` |

| GET | `/api/parties/{id}/invoice-sources` | Staff with `sales_document_read`; what a new invoice for this customer can start from: `{approved_quotes: [{work_item_id, number, revision_number, total, approved_at}], unpaid_counter_sales: {count, total}}`. Approved quotes are accepted or partly invoiced (newest 50); unpaid counter sales are posted sales not made from a draft or quote that still have money owed, `total` being what is owed; `404` for an unknown customer |
| GET | `/api/parties/{id}/statement` | Owner/accountant; subledger lines with original `amount` and `open_amount` |
| GET | `/api/parties/{id}/open-documents?entry_kind=` | Staff; positive `open_amount` only; `receivable`/`payable`/`customer_deposit`/`supplier_advance` (cashiers: `receivable`, `customer_deposit`) |
| POST | `/api/parties/imports/preview` | Owner/accountant; `{rows}` → `{preview_token, row_count, issues}` |
| POST | `/api/parties/imports/commit` | Owner/accountant; rows + `preview_token` + `idempotency_key` → count; replay returns `replayed: true` |

An archived customer or supplier's notes and picture are read-only until it is restored: adding, marking done, editing or removing a note and setting or removing the picture is `409 party_archived`.

Party fields: `entity_type` (`person`/`company`/`unknown`), required `display_name`, optional `phone` (7–15 digits; see [Phone numbers](policies.md#phone-numbers): stored in international form, `+97455551234`, a bare local number taking the shop country's code), `email`, `notes`, nullable `legal_name`, `address`, `contact_name`, `contact_email`, `contact_role`, `contact_phone`, `map_url`. Legal/contact names ≤200 characters, addresses ≤2000. Omitted PATCH fields are preserved; explicit null/blank clears. The lists `extra_phones`, `extra_emails`, `contact_extra_phones` and `contact_extra_emails` (up to 10 each, no blanks) are always arrays in responses; on a write an omitted or null list is preserved and a list replaces the saved one (empty clears). Repeats are dropped, and so is any entry equal to the main value it extends as it will be saved (the new value when the request sends one, else the stored one); on PATCH an omitted list is re-checked the same way when its main value changes. Responses carry `avatar_version`, which changes with the profile picture (null without one), and `updated_at` (RFC 3339), which changes with every profile edit, archive and restore. A PATCH may send that value back as `expected_updated_at`, echoed exactly as received (it carries microseconds; a client must not pass it through a date type that drops them) and taken again from each PATCH response; when the profile changed since, the edit is `409 version_conflict` and nothing is saved. Without it the PATCH saves as before. Missing type on POST creates `unknown`; on PATCH it preserves. New document issues freeze identity; later profile edits never rewrite snapshots. No legal verification or tax identifier is implied.

Books controls: nullable `customer_group_id`, customer/supplier term overrides, effective term days and `customer_credit_limit`. Owner/accountant may set them; cashier writes that include control fields, or role changes that would implicitly clear them, are `403`. Cashier responses redact configured limits. Customer terms fall back party → customer group → 0; supplier terms → 0. Credit limit: party override, else group `credit_limit`, else unlimited; `"0.00"` allows no new on-account amount.

Credit limits: `POST /api/sales` and `POST /api/sales-work/{id}/fulfillments` check positive posted open AR plus the proposed on-account amount inside the posting transaction. A breach returns `409` with available-credit details. Only an owner may send `credit_override_reason` (1–500 characters) for an actual breach; the override row records limit, prior exposure, amount, actor, reason and document. Overdue receivables are warning-only.

Imports: batches of 1–500 rows `{row_number, display_name, is_customer, is_supplier, notes?}`; names 1–200 bytes, notes ≤2000 bytes, at least one role. Duplicate trimmed case-insensitive names (in file or database) are issues; imports never overwrite. Commit revalidates under a table lock and is all-or-nothing. The browser accepts UTF-8 CSV and one-sheet XLSX up to 5 MB (`display_name,role,notes`, role `customer`/`supplier`/`both`); its parser is client-side only and server validation stays authoritative.

### Catalog

Hierarchy: Brand › Product (model) › Trim (edition) › Variant (SKU). Reads are staff; writes are owner/accountant.

| Method | Route | Notes |
| --- | --- | --- |
| GET/POST | `/api/products` | Product list/create; create needs a nonempty brand name or active `brand_id`, except in a shop type whose items need no brand (`restaurant`, `cafe` and `clothing`). Products carry `variation_names` (and their items `variation_values`, which `PATCH /api/variants/{id}` corrects), `local_name` (or `null`), `station` (`none`, `bar`, `kitchen`, `counter`) and `sold_out`, and create accepts them |
| GET/PATCH | `/api/products/{id}` | Detail and partial update `{name?, brand?, brand_id?, category_id?, attributes?, notes?, is_active?, local_name?, station?, sold_out?}`; PATCH cannot clear the brand except in a shop type whose items need no brand (`brand_id: null`); an empty `local_name` clears it, more than 200 characters or an unknown station is `400`. A sale of an item whose product is `sold_out` is refused "This item is sold out."; `category_id: null` clears category. Each saved PATCH is audited `product.update` (empty payload) |
| GET | `/api/option-groups` | Every role; `{groups: OptionGroup[], can_edit}` with the active groups in the shop's order. `OptionGroup` is `{id, name, min_choices, max_choices, choices: [{id, name, price, ingredient_variant_id, ingredient_quantity}], product_ids}` (the ingredient and its quantity, a 4-decimal string, are both `null` without one) (`product_ids` lists active products only); a group with `min_choices` above zero is required. `can_edit` is true with the catalog permission (owner decision D3, migration 0119) |
| POST | `/api/option-groups` | Catalog permission; `{name, min_choices, max_choices, choices: [{id?, name, price, ingredient_variant_id?, ingredient_quantity?}], product_ids}` → `201` `OptionGroup`. Name and each choice name 1–60 characters, 1–40 choices with no name twice (ignoring case), prices zero or more, a choice's ingredient sent with its quantity (above zero, at most 4 decimals, whole for an item counted in whole units with a `400` that names it; a sale rounds a whole-unit ingredient's use up) and a counted item kept by quantity (else `400`), `min_choices` 0–20 and no more than `max_choices` (1–20) or the choices; another active group with the name is `409`. Audited `option_group.save` |
| PUT/DELETE | `/api/option-groups/{id}` | Catalog permission. PUT takes the same body and replaces the group: a choice sent with its `id` is kept (so sales that froze it still match), one without is new, one left out is turned off. DELETE turns the group off → `204`; Sell stops offering it and posted sales keep their frozen options. Unknown or turned-off group → `404`. Audited `option_group.save` / `option_group.archive` |
| GET/POST | `/api/products/{id}/variants` | Variants of a product / create variant. Creating one on an archived product is `400` "This product is archived. Restore it first.". Every variant carries `reference_cost` (canonical amount or `null`), shown to every role; only the owner may send it on create or PATCH (a non-owner sending it is `403`), above zero at the shop's minor units or `null`, else `400`. It is a reference and never posts. Every variant also carries `stock_mode`: `counted` (the default) or `made_to_order` (only for an item counted by quantity, else `400`). A made-to-order item holds no stock: a purchase, receipt, opening stock, correction, transfer, count line, hold or batch tracking for it is `409` "This item is made to order, so it has no stock to receive, count, move or hold.", and reorder rules leave it out. Its sale posts revenue only and records `reference_cost` as the line's unit cost for margin reports |
| GET/POST | `/api/products/{id}/trims` | Trims; create `{name}` (case-insensitively unique per product) |
| PATCH/DELETE | `/api/products/{product_id}/trims/{trim_id}` | Rename/activate or delete (variant links set to null) |
| GET | `/api/variants?product_id=` | Variant list, optionally by product |
| GET/PATCH | `/api/variants/{id}` | Variant detail (with `base_selling_price`) and partial update `{sku?, name?, barcode?, tracking_mode?, condition_default?, required_identifier_kind?, base_unit_id?, trim_id?, is_active?, reference_cost?, stock_mode?}`: a missing field keeps its value, `null` clears `barcode`, `base_unit_id`, `trim_id` or `reference_cost` (owner only); changing `tracking_mode` without a kind drops the old kind. A serialized item always has a kind: `null` or no kind on a serialized item (including a switch to serialized) stores `imei`. A switch to serialized must also send `base_unit_id: null` when the item has a unit, else `400`. Prices change through `PUT /api/pricing/items/variant/{id}`. Switching to `stock_mode: "made_to_order"` while the item has quantity or value at any place, an active hold or batch tracking is `409`; switching back to `counted` is allowed unless the item has a recipe, and an item a recipe or option choice uses cannot leave counted or kept by quantity (both `409`, migration 0124). Making an item inactive (`is_active: false`) while it has stock on hand or in transit is `400 validation_failed` with `details.fields.is_active = "has_stock"`. The unit cannot change once the item has stock or sales history (`409`). Each saved PATCH is audited `variant.update` (empty payload) |
| GET/PUT | `/api/variants/{id}/recipe` | GET for every role: `{variant_id, lines: [{ingredient_variant_id, quantity}]}` in order (empty without a recipe). PUT needs owner/accountant with the catalog permission; `{lines: [{ingredient_variant_id, quantity}]}` replaces the whole recipe and an empty list removes it. At most 40 lines, no ingredient twice, quantities above zero with at most 4 decimals (whole for an item counted in whole units; that `400` names the ingredient). A recipe on a counted item, an ingredient that is not a counted item kept by quantity, or the item as its own ingredient is `400`; an unknown item is `404`. Audited `recipe.save` (migration 0124) |
| GET | `/api/variants/{id}/suppliers` | Owner/accountant; `{supplier_id, supplier_name, receipt_count, last_received_at}[]` from non-reversed supplier purchases |
| GET | `/api/variants/{id}/stock` | Staff; accessory quantity on hand `{variant_id, base_unit_symbol, total, in_transit, locations: [{location_id, location_name, is_current, quantity}]}`. Locations with stock only, the current location first; `total` sums them and stock moving between locations is `in_transit`. Quantities only, never cost or value. Expired or quarantined batches still count. Devices (`serialized`) are refused with `400 validation_failed` |
| GET | `/api/catalog/barcodes/{barcode}` | Exact barcode lookup; 404 when missing |
| POST | `/api/catalog/lookup` | Owner/accountant; Scan to fill for Add item. Body `{barcode}` or `{tac}` (the first 8 IMEI digits; never the full IMEI), exactly one, else `400 validation_failed`, as for an empty barcode or a TAC that is not 8 digits. Shop records first: a barcode matches an item exactly (inactive items too), a TAC matches the items of the shop's phones whose IMEI starts with it (at most 20, the newest phone first). On a miss, a retail barcode (GTIN-8, UPC-A or EAN-13 with a valid check digit) or the TAC goes to every [outside source](development.md#product-lookups) that knows that kind of code, and their answers are merged; any other barcode never leaves the server. Answers `{source, source_name, variant_ids, product, sources, filled, alternatives, photos}`: `source` is `shop` (with `variant_ids`), the id of the outside source that named the product (`tac_file`, `hicelltek`, `icecat`, `upcitemdb`, `upcdatabase`, `openproductsfacts`, with `product`) or `null` with everything empty when nothing knew the code. `product` is `{brand, name, title, kind (device/accessory), category, color, storage, memory, specifications: [{name, value}]}`, each field `null` when unknown and at most 20 specifications. `sources` lists `{id, name}` of every source that found the code, in priority order; `filled` is `[{field, name?, source}]` naming the source of each filled field (`field` is `brand`, `name`, `kind`, `category`, `color`, `storage`, `memory` or `specification`, with `name` the specification row); `alternatives` is `[{field, name?, value, source}]`, another source's different value for a filled field (at most 3 a field, 20 in all); `photos` is `[{url, source}]`, product photos the sources offered, main photo first (at most 6, Open Icecat's image host only). A TAC answer that names a model number (the `Model number` specification) also asks Open Icecat for that model's specifications and photos; its title, color and sizes are left out because a TAC covers every size and color. A source that is slow (3 s each, 6 s in all), limited (429 or quota), refusing its key or failing is skipped and rested; the request still answers 200. A shop reaches outside sources at most 40 times a minute (look-ups and photos together); past that only shop records and kept answers are used. Each source's answer is kept 30 days (a miss 7). Saves nothing to the shop |
| GET | `/api/catalog/lookup/photo?url=` | Owner/accountant; one of a look-up's offered `photos`, fetched through the server so Add item can keep it as the item's photo. Only `https` on Open Icecat's image host, no redirects, 8 s, at most 8 MB, and only a JPEG, PNG or WebP picture (checked by its bytes). Answers the picture with its type and `Cache-Control: private, max-age=3600`; any other link, a failure, Open Icecat not being set up or the shop being over its 40 outside calls a minute answer `404 not_found`. At most 4 photos are fetched at once. Saves nothing |
| GET/POST | `/api/catalog/categories` | Flat categories in the shop's menu order (`sort_order`, then name), each `{id, name, is_active, sort_order, colour, icon}`; create `{name, colour?, icon?}` with a case-insensitively unique name, placed last. `colour` is `secondary`, `outline`, `info`, `success`, `warning` or `destructive`; `icon` is a lower-case name from the app's menu icon list (`^[a-z][a-z0-9-]{0,39}$`); anything else is `400` |
| PATCH | `/api/catalog/categories/{id}` | Partial update `{name?, colour?, icon?}` → category; `null` clears `colour` or `icon`; names are case-insensitively unique (duplicate 409) and products follow a new name |
| PUT | `/api/catalog/categories/order` | `catalog_write`; `{ids}` names every category once, in the new menu order → the ordered categories. A repeated id is `400`; a missing, extra or unknown id is `409` (the list changed: reload) |
| GET/POST | `/api/brands` | `{id, name, has_logo, is_active}`; create `{name, logo_base64?, logo_mime?}` (PNG/WebP/JPEG/SVG, 512 KiB; SVG sanitized) |
| GET/PATCH | `/api/brands/{id}` | Update `{name?, is_active?, logo_base64?, logo_mime?}`; `logo_base64: null` clears |
| GET | `/api/brands/{id}/logo` | Binary with `ETag` (quoted hex SHA-256 of the bytes, computed in the database) and `Cache-Control: private, no-cache`; a matching `If-None-Match` is `304` and the bytes are not read out; SVG sandboxed, attachment-only |
| GET | `/api/catalog/brands/register` | Staff (as `GET /api/products`); the Catalog tree's first level: one page of brands `{rows, has_more, total, unbranded_model_count}`, paged like the other registers (`offset`, `limit` 1–100, default 50). `sort` `<name\|models\|items>_<asc\|desc>` (default `name_asc`, ties by name) and `status` `active` or `archived` (unset keeps both; anything else is `400 validation_failed`) order and narrow the brands, never `unbranded_model_count`. `search` (≤120 characters) keeps a brand when every word is in its name or it has a matching model, and narrows the counts. Rows: `id`, `name`, `has_logo`, `is_active`, `model_count` (its models), `item_count` (their items); archived records are counted. `unbranded_model_count` counts the matching models with no brand record (the "No brand" branch), whatever the custom property filters. `cp_filter` and `cp_sort` filter and sort by custom properties (see Custom properties). |
| GET | `/api/catalog/models/register` | Staff (as `GET /api/products`); one page of models (products) `{rows, has_more, total}` for one brand (`brand_id`), for models with no brand record (`unbranded=true`) or for every model (neither; both is `400 validation_failed`). `search` as for brands, `status` `active` or `archived` as for brands, `sort` `<name\|items\|price\|created>_<asc\|desc>` (default `name_asc`; `price` sorts by the lowest price going up and the highest going down, models with no priced item last), `offset`, `limit`. Rows carry the `GET /api/products/{id}` fields plus `created_at`, `item_count`, `trim_count` (editions) and `price_min`/`price_max` (lowest and highest item selling price over every item, `null` when none is priced). Search reaches down the tree: every word must be in the record's own text, which carries its parents' names (a model: brand and model; an edition: also its name; an item: also its name, SKU and barcode). A model matches on its own text or any matching edition or item, a brand on its name or any matching model, and the counts count only what matches. Editions and items under a model come from `/api/products/{id}/trims` and `/variants`. `cp_filter` and `cp_sort` filter and sort by custom properties (see Custom properties). |
| GET/POST | `/api/variants/{id}/images` | Metadata list; create `{bytes_base64, mime, position?, is_primary?, small?}` (PNG/WebP/JPEG, 1 MiB; `small` is `{bytes_base64, mime}`, at most 64 KiB, made by the browser for cards and lists) |
| GET/PATCH/DELETE | `/api/variants/{id}/images/{image_id}` | Binary GET with `ETag` like the brand logo (a matching `If-None-Match` is `304` without reading the bytes out); `?size=small` answers the small copy, or the whole photo when it has none; PATCH `{bytes_base64?, mime?, position?, is_primary?, is_active?, small?}` (new bytes without `small` drop the old small copy) |
| GET/POST | `/api/services` | Services; create `{name, notes}`; the price is set through `PUT /api/pricing/items/service/{id}` |
| GET/PATCH | `/api/services/{id}` | Service detail and partial update `{name?, notes?, is_active?}`; a missing field keeps its value. Each saved PATCH is audited `service.update` (empty payload) |
| POST | `/api/catalog/imports/preview` | ≤500 rows + optional services → token, actions, row/field errors; no writes. A row may carry `variations` (up to 3 `{name, value}`, such as Size: M): all rows of a product use the same names, which the product keeps, and each mix is one active item |
| POST | `/api/catalog/imports/commit` | Same rows + token + `idempotency_key`; all-or-nothing, audited |

Products include `brand_id`, `brand_name`, `brand_has_logo`, nullable `category_id`/`category_name` and `attributes: [{name, value}]` (≤20 unique). Sending both `brand_id` and `brand` is rejected; free-text brands link only to active matching managed brands. Variant `barcode` is trimmed, unique when nonempty, keeps leading zeroes and rejects control characters (duplicates 409).

Variant unit, tracking and receiving/fulfillment settings are locked (409) while quantity history, an outstanding confirmed purchase order, an outstanding accepted sales order or a reorder policy depends on them.

Variant `tracking_mode`: `serialized` takes `required_identifier_kind` `imei` or `serial` (`imei` when missing or null) and no `base_unit_id`; `quantity` forbids a kind. IMEI is unique globally (digit string, leading zeros kept); serial is unique per `manufacturer_scope`; dual IMEI is two `imei` rows on one device, and a purchase or opening-stock device giving the same IMEI twice is `400 validation_failed` (“IMEI 1 and IMEI 2 are the same. Enter the second IMEI.”).

Catalog import creates products, variants, trims and services only (never stock, costs or documents). Every variant row needs a brand (inactive names rejected; new names become managed brands). Rows accept `trim`, `base_selling_price`, `stock_precision_class` (`whole`/`measured`, with `base_unit_symbol`) and an optional full pack set (`pack_name`, `pack_symbol`, `stock_numerator`, `stock_denominator`). Categories must already exist. Duplicate SKUs, barcodes and service names are rejected. Keep SKU and barcode cells as text.

Document line identity snapshots capture `brand`, `trim_name` and `attributes` at posting/acceptance; historical documents without them return null/empty and never read the current catalog.

### Label printers

The shop's label printers and the rolls loaded in each, offered as sizes in Print labels. Reads are staff; writes need `catalog_write`.

| Method | Route | Notes |
| --- | --- | --- |
| GET/POST | `/api/label-printers` | List `LabelPrinter[]` (oldest first) / create `{brand, model?, print_width_mm?, rolls: [{width_mm, height_mm, gap_mm, across}], idempotency_key}` → `201`. The key (1–80 characters, required, `400` without it) is the caller's own: a retry with the same key and the same details returns the printer already made; the same key with other details is `409` `idempotency_mismatch`. A removed printer's key is gone with it. Brand 1–60 characters (trimmed), model up to 80, print width 20–120 mm; 1–20 rolls of width 15–120, height 10–150, gap 0–20 mm (at most 2 decimals) and `across` 1–4, each row (`across × width + (across − 1) × gap`) at most 120 mm and no wider than the print width, no roll listed twice. At most 20 printers. Audited `label_printer.create` |
| PUT/DELETE | `/api/label-printers/{id}` | Replace with the create body plus `expected_version` (audited `label_printer.update`), or remove with `{expected_version}` → `204` (audited `label_printer.remove`). A stale version is `409` |

`LabelPrinter` is `{id, brand, model, print_width_mm, rolls, version, created_at, updated_at}`; millimetres are numbers.

### Quick keys

The shop's one-tap keys in Sell, one layout shared by every till (migration 0116). Reads are staff; saves need `catalog_write`.

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/pos-quick-keys` | `{pages: [{name, keys: [{kind, id, name, available, price, image_id, sold_out}]}], version, can_edit}`. `price` is the item's or service's saved selling price (or `null`), `image_id` the item's picture (services `null`) and `sold_out` whether the item's product is sold out. `kind` is `variant` (an item sold by quantity) or `service`; `name` is the service's current name, or the item's with its product as the item pickers show it (`Latte · Small`), and `available` is false once it is archived. Keys whose item or service no longer exists are left out. Before the first save: `{pages: [], version: 0}`. `can_edit` says whether the reader has `catalog_write` |
| PUT | `/api/pos-quick-keys` | `{pages: [{name, keys: [{kind, id}]}], expected_version}` → `{version}`. Replaces the whole layout. `expected_version` is `null` for the first save, else the version read; any other version (or a second first save) is `409` "The quick keys changed on another device. Reload to see them." At most 8 pages and 48 keys a page; a page name is 1–24 characters after trimming, has no control characters and is unique ignoring case; a key appears once on a page. A device item (sold by IMEI or serial) or an unknown item or service is refused; an archived one may stay. An empty list clears the layout. Audited `pos_quick_keys.save` |

### Custom properties

Properties a shop adds itself to its customers, suppliers, catalog items (`catalog_item`, a variant), models (`catalog_product`), brands (`catalog_brand`), categories (`catalog_category`), services (`catalog_service`), devices (`device`), invoices and their returns (`sale`), purchase bills and their returns (`purchase`), quotes and the sales orders they become (`quote`) and purchase orders (`purchase_order`), shown as extra columns and record properties. A document's values sit beside it, never on the posted row: no document, posting, journal, price or stock rule reads them, and none is printed. Cashiers read no `purchase` or `purchase_order` properties (`403`), and their copies of other kinds leave out links to purchases and purchase orders; filtering or sorting a register by such a link is `400`. Reads are staff (owner, accountant, cashier). Defining a property (create, change, reorder, remove, and turning a built-in column into one) needs `schema_manage` (the owner, and an accountant unless the owner turned it off), checked before the property is looked up, so anyone else gets `403` even for a missing one; it also needs read access to the kind and, for a link, to the kind it points to. Setting a record's value needs the record kind's own permission: `party_write` for `customer` and `supplier`, `catalog_write` for `catalog_item`, `catalog_product`, `catalog_brand`, `catalog_category` and `catalog_service`, `stock_manage` for `device`, `correction_issue` for `sale`, `sales_document_write` for `quote`, `purchase_record` for `purchase` and `purchase_order`. A removed property is archived, not deleted (migration 0104): it leaves every list, its name is free again, and its definition stays for the audit trail. The owner can narrow each property per role, never per person (migration 0111): for the accountant or the cashier it can be `edit` (the default), `read` (seen, never changed) or `hidden` (never sent). The owner is never limited. A hidden property, its values, links and names are left out of every list, history and back-link for that role; changing, removing, checking or setting it is `404`, and filtering or sorting a register by it is `400`. A view-only property is listed, but changing, removing or setting it is `403` `field_locked`, even with `schema_manage`. Built-in fields keep the limits set in code (a cashier never sees credit or cost).

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/custom-properties?record_kind=` | `{properties: CustomProperty[], values: {record_id: {property_id: value}}, records: {record_id: name}, back_links: [{property, links: {record_id: [linking_record_id]}}], stamps: {record_id: {created_at, created_by, edited_at, edited_by}}, labels: {field: label}, system_links: [{key, label, target_kind, links: {record_id: [linked_record_id]}}]}`, properties in position order; blank values are left out. `records` names every record a link here points to or comes from, archived ones included; a linked id with no name no longer has a record. `stamps` says who created and last edited each record and when (`created_by` and `edited_by` are staff ids named in `records`, `null` when Kawave did it or the history does not say); a property-value edit counts as an edit. `labels` holds the shop's names for built-in columns. `back_links` lists each `relation` property of any kind whose `target_kind` is this kind, with the records linking to each record of this kind; it is read only. `system_links` lists the links this kind's own data keeps through its built-in keys and that its register does not already show as a column (a customer's invoices, returns and quotes; a supplier's bills, purchase orders and the items it supplies; an item's devices; a model's items; a brand's or category's models; an invoice's quote, returns and the sale it returns; a bill's purchase order, returns and the bill it returns; a quote's invoices; a purchase order's bills), each record's newest 25, newest first, named in `records`. They are read from those keys each time, never stored, and change only in the record's own flow; a cashier gets none that point to bills or purchase orders, and no names for them |
| PUT | `/api/custom-properties/labels` | `{record_kind, field, label}` → `200` `{field: label}` (every built-in column name the shop has set for that kind). The shop's own name for a built-in column, for every person and view; `label: null` or blank goes back to the column's own name. `field` is the column's id on screen (a letter, then letters, figures, `_` or `-`, at most 60); `label` 1–60 characters. Anything else is `400` `validation_failed`. Needs `schema_manage`, else `403`. The name column's type and the fields documents, books and reports read are unchanged: only the label shown changes |
| GET | `/api/records/{kind}/{id}/activity` | `RecordActivity[]`: the record's history, newest first, at most the last 100, each `{id, occurred_at, actor, action, property_id?, property?, changes: [{field, before, after}]}`. `kind` is any custom-property record kind; a record of another kind or not in the shop is `404`. `actor` is `{id, name}`, or `null` for Kawave's own changes; `property` names the shop's property a `custom_property.set_value` changed. A cashier's copy leaves out credit and cost fields. Staff |
| GET | `/api/custom-properties/records?record_kind=&q=` | `[{id, label}]`: up to 20 records in use of that kind whose name holds `q`, by name, for the link picker. In use means active, except a device, which is in use until written off. An item's `label` is its product and item name together (`Charger · 20 W`) and it is also found by its code; a device's `label` is its model, item and first IMEI or serial (`Phone · 128 GB · 3569…`), and it is found by any of those. The same labels name records in a set's `records`. Staff |
| GET | `/api/custom-properties/people?q=` | `[{id, label}]`: up to 20 of the shop's active staff whose name holds `q`, by name, for the person picker. The same names name people in a set's `records`. Staff |
| POST | `/api/custom-properties/{id}/type-check` | `{property_type, target_kind?}` → `{values, unfit, examples}`: how many records hold a value, how many of those the new type cannot keep, and up to a few of those as they read now. Changes nothing. Needs `schema_manage`; the same `400` as a change for a type or target it would refuse |
| POST | `/api/custom-properties/from-field/check` | `{record_kind, field, property_type}` → `{values, unfit, examples}`, as `type-check`, for turning a built-in column into the shop's own property of that type. Changes nothing. `field` is one the screen offers: a customer's `phone`, `email`, `type`, `group`, `contact`, `legal`, `address` or `notes`; a supplier's the same without `group`, plus `role`, `contactPhone`, `contactEmail` and `terms`; a device's `condition` or `location`; an item's `barcode`, `product`, `edition`, `brand` or `category`; a product's `brand`, `category` or `notes`; a service's `notes`. Codes and prices keep their type. Another field, a `relation` or a `unique_id` is `400`. Needs `schema_manage` |
| POST | `/api/custom-properties/from-field` | `{record_kind, field, name, property_type, idempotency_key}` → `201` `CustomProperty` plus `values_cleared` (the values that did not fit and were left out). Change type on a built-in column: a new property of the shop's own, named `name` (the same rules and limit as a create), holding each record's value of the field converted as a type change converts it. The built-in field is **untouched**, so documents, books, filters and reports go on reading it; the screen hides it in its views. The key works as a create's. Same `400`s as the check. Audited `custom_property.create` with `from_field`. Needs `schema_manage` |
| POST | `/api/custom-properties` | `{record_kind, name, property_type, options?: [{label, color?, group?}], target_kind?, id_prefix?, idempotency_key}` → `201` `CustomProperty`. The key (1–80 characters, required, `400` without it) is the caller's own: a retry with the same key and the same details returns the property already made (even after it was archived); the same key with other details is `409` `idempotency_mismatch`. Name 1–60 characters (trimmed), unique per kind ignoring case among properties not archived. `property_type` is `text`, `number`, `money`, `select`, `multi_select`, `status`, `date`, `checkbox`, `phone`, `email`, `url`, `relation`, `person`, `unique_id`, `lookup` or `rollup`; a `lookup` or `rollup` must send its `source` and no other type takes one (see **Lookups and rollups** below). A `relation` (linked record) property must name its `target_kind` (any kind above); no other type takes one. Only `unique_id` takes `id_prefix` (letters and figures, at most 10; none for plain numbers): it numbers every record by itself, in the order they were added, and later records as they come. Only `select`, `multi_select` and `status` take options: 0–50, each label 1–60 characters, no label twice, in the order sent. A `status` option's `group` is `todo` (the default), `in_progress` or `done`; a `status` sent with no options starts with To do, In progress and Done. An option's `color` is a named Badge colour: `secondary` (the default), `outline`, `info`, `success`, `warning` or `destructive`; anything else is `400`. At most 30 properties per kind, archived ones not counted. Audited `custom_property.create` |
| PUT/DELETE | `/api/custom-properties/{id}` | Rename, replace the choices and change the type with `{expected_version, name, options?: [{id?, label, color?, group?}], id_prefix?, property_type?, target_kind?, source?}` → `200` `CustomProperty` plus `values_cleared`. A new `property_type` (or a `relation`'s new `target_kind`) converts every record's value through what it shows: a number becomes text, text that is a number becomes a number, a choice keeps its label, a person is matched by name; a value that does not fit is **cleared**. Without options, a choice type's options come from the old ones or the values held; a `unique_id` numbers every record afresh; nothing converts to a `relation` or an ID. A `lookup` or `rollup` keeps its type and nothing changes into one (`400`); its `source` may change, and a change without one keeps it. A property a lookup or rollup reads through or from cannot change type or be removed until those are removed (`400`, naming them). The audit row adds `type_changed: true`. Ask `type-check` first and say what will be cleared. `id_prefix` is sent each time for a `unique_id` (left out clears it). An option with its `id` is kept (with its colour unless `color` is sent), one without is new (`secondary` unless `color` is sent), and one left out is removed and **cleared from every record that held it**; `values_cleared` counts the records whose value changed. Audited `custom_property.update` with `{before, after, cleared_values: [{record_id, value, after}]}` (each record's old value, and what is left, `null` when nothing). Or remove with `{expected_version}` → `200` `{archived: true, values_cleared}`: the property is archived and **every record's value for it is cleared**. Audited `custom_property.archive` with `{before, cleared_values: [{record_id, value}]}`. A stale version is `409`; an archived property is `404` |
| PUT | `/api/custom-properties/{id}/access` | `{access: {accountant, cashier}, expected_version}` → `200` `CustomProperty`. Who may see and change the property: each role `edit`, `read` or `hidden`. Owner only, else `403`. A change gets a new version, and sending the access it already has changes nothing; a stale version is `409`; an archived property is `404`. Audited `custom_property.access` with `{before, after}` |
| PUT | `/api/custom-properties/order` | `{record_kind, order: [{id, expected_version}]}` → `200` `CustomProperty[]` in the new order. `order` lists every property of the kind that is not archived, once each; a property listed twice is `400`, and one missing, unknown or at another version is `409` (reload). A property the caller may only view (`read`) keeps its place: an order that moves it, or puts another property in its place, is `403` `field_locked`; properties hidden from the caller are not listed and keep their places too. Each property that moves gets its new `position` (0 upwards) and a new version; the rest are untouched. Audited `custom_property.reorder` against the kind, with `{record_kind, before, after, moved}` |
| PUT | `/api/custom-properties/{id}/values/{record_id}` | `{value}` → `{property_id, record_id, value}`. The record must exist and be of the property's kind (a customer or supplier party, a variant, a product, a brand, a category, a service, a device, a sale or sale return, a purchase or purchase return, a quote or sales order, or a purchase order), else `404`. The value follows the type: text up to 500 characters; number and money as decimal text (money at most 3 decimals); `select` an option id; `multi_select` an array of option ids; `date` as `YYYY-MM-DD`; `checkbox` a boolean; phone 7–15 digits (stored in international form, as party mobiles) and email up to 254 characters; `url` an http(s) link; `relation` an array of up to 50 ids of records of the property's `target_kind`, kept in order and once each, each of which must exist (else `400`); `status` an option id; `person` an array of up to 20 ids of the shop's staff; a `unique_id` is never set (`400` "An ID is filled in by itself."), nor is a `lookup` or `rollup` (`400`). `null`, blank, `false`, no choices or no links clears it and returns `value: null`. A hidden option stays on a record that already has it (sending it back is fine) but newly choosing it is `400` "This option is hidden. Choose another one." Audited `custom_property.set_value` |
| GET | `/api/custom-properties/usage` | `{property_id: filled_count}` for every live property: how many records hold a value (a `relation` counts records with at least one link; `lookup` and `rollup` count 0). Needs `schema_manage`; a cashier's map leaves out purchasing kinds, and a property hidden from the caller's role is left out |
| GET | `/api/custom-properties/{id}/option-usage` | `{option_id: count}`: how many records hold each option of a `select`, `status` or `multi_select` property (every option listed, 0 when none). Another type is `400`; a property hidden from the caller's role is `404`. Needs `schema_manage` and the right to read the kind |
| POST | `/api/custom-properties/{id}/restore` | `{expected_version}` → `{restored: true, values_restored}`. Brings a property from the trash back with the values its archive cleared (kept in the `custom_property.archive` audit row). Needs `schema_manage`; a live property is `404`; another version is `409`; a live property of the kind already using the name is `409` "Another property is already called …". Audited `custom_property.restore` |

`CustomProperty` is `{id, record_kind, name, property_type, options: [{id, label, color, hidden?}], target_kind, source?, access: {accountant, cashier}, position, version, created_at, updated_at}`; `target_kind` is `null` except on a `relation` property, and `source` is sent only on a `lookup` or `rollup`. An option saved before colours existed reads as `secondary`. `hidden: true` (left out when false) marks an option kept on old records but not offered for new ones; a create or change may send `hidden` per option, and an option sent without it keeps its state (a new one is shown). Values are descriptive only: no document, posting, price or stock rule reads them.

**Lookups and rollups** (migration 0112). Two types whose values are worked out from linked records on every read and never stored or set. `source` is `{via, field?, aggregate?}`: `via` is `{property: id}` (a `relation` property of the same kind) or `{system: key}` (one of the kind's `system_links`); `field` is `{property: id}` (a property of the linked kind) or `{built_in: "name" | "total"}`; `aggregate` is `count`, `sum`, `average`, `min` or `max`. A `lookup` needs a `field` and no `aggregate`, and cannot show a `relation`, `lookup` or `rollup`; its value is the list of what each linked record shows, in link order. A `rollup` needs an `aggregate`: `count` takes no field, the others a `number` or `money` property or `total`; its value is a figure as text: a count counts every linked record, and the others use the linked records that have a figure, blank when none has. `total` is an invoice's or bill's posted total, so only `sale` and `purchase` targets have one, and drafts and reversed documents add nothing. The server adds `target_kind` and `money` (whether the figure is an amount) to the `source` it sends back. Anything else is `400` `validation_failed`. A role that cannot see the property a lookup or rollup reads through or from does not get it, and a cashier gets none over purchases, purchase orders or posted totals. They cannot filter or sort a register (`400`).

**Filter and sort by a property.** The server-paged lists take `cp_filter=<property_id>:<op>:<value>`, repeatable up to 10 times (every filter must hold), and one `cp_sort=<property_id>:<asc|desc>`, which comes before the list's own order (the list's own keys and id still break ties, so paging stays stable). The value is everything after the second `:`, at most 500 characters. The property must be one of that list's kind that is not archived, else `400`. Every type takes `empty` and `not_empty` with no value. Otherwise: text, phone, email and url take `is` (ignoring case) and `contains`; number, money and unique_id (its number, without the prefix) take `eq`, `lt`, `lte`, `gt` and `gte` with a figure; date takes `eq`, `before`, `on_or_before`, `after` and `on_or_after` with `YYYY-MM-DD`; select and status take `is` with an option id; multi_select takes `has` with an option id; relation takes `has` with a record id; person takes `has` with a staff id; checkbox takes `is` with `true` or `false` (`false` keeps the unticked). Any other operation or a value the type cannot hold is `400`. A sort orders numbers, dates, text (ignoring case), choices in option order and ticks (unticked first going up), with blank values last either way; multi_select, relation and person properties cannot sort (`400`).

| List | Kind | `cp_filter` | `cp_sort` |
| --- | --- | --- | --- |
| `GET /api/parties/customers` | `customer` | Yes | Yes |
| `GET /api/parties/suppliers` | `supplier` | Yes | Yes |
| `GET /api/catalog/brands/register` | `catalog_brand` | Yes | Yes |
| `GET /api/catalog/models/register` | `catalog_product` | Yes | Yes |
| `GET /api/devices/page` | `device` | Yes | No (`400`): pages follow the device id |
| `GET /api/documents/page` | `sale` (scopes `sale`, `sale_return`), else `purchase` | Yes | Yes |
| `GET /api/sales-work/page` | `quote` | Yes; either makes the page offset-paged | Yes |
| `GET /api/purchase-orders/page` | `purchase_order` | Yes | Yes |

The unpaged lists (`/api/variants`, `/api/products`, `/api/services`, `/api/devices`) ignore both; screens over them filter in the browser.

### Saved views

A register's saved views (see [DESIGN.md](../DESIGN.md#database-views)). A set is the whole ordered list of views for one register. Everyone signed in to a shop (owner, accountant, cashier) reads and saves their own sets; only someone with `schema_manage` (the owner, and an accountant the owner allows) saves the sets shared with the shop.

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/database-views` | `{personal: {register: {views: View[], version}}, shared: {register: {views: View[], version}}, can_share}`: the caller's own sets and the shop's shared sets by register, each with its version, and whether the caller may change shared sets (`schema_manage`). A cashier is not sent the shared sets of the purchasing registers (`kawave.purchases.*`, `kawave.purchase-orders.*`, `kawave.reorder-planning.*`), whose records cashiers cannot read |
| PUT | `/api/database-views` | `{register, scope, views, expected_version}` → `200` `{version}`. `scope` is `personal` or `shared`; `shared` needs `schema_manage`, else `403`. Replaces the whole set. `expected_version` is the version the caller last read, or `null` when it read no set. Versions are positive numbers based on the database clock in microseconds and only grow: each save answers the later of the clock and one past the last version, so a set forgotten and saved again starts past every version it had before. Compare them for equality only. Any other version (another device saved or forgot the set since) is `409` "These views changed on another device. Reload to see them." and changes nothing; the check and the write are one statement. An empty list forgets the set and answers `{version: 0}` (with `null`, only when no set exists). `register` is the page's view key (`kawave.customers.views.v1`): lower-case letters, digits, `.`, `_`, `:` and `-`, at most 120 characters. At most 30 views and 256 KB, counted as the serialized JSON of the `views` array; each view needs a unique `id` (1–64 characters), a `name` (1–60, not blank) and a `layout` of `table`, `list`, `board`, `gallery` or `dashboard`; the rest of a view (filters, sorts, columns) is kept as sent and applied by the screens, not the server. Anything else is `400`. A person keeps sets for at most 200 registers, and the shop's shared sets are capped the same way: first saves for one owner run one after another, so the cap holds; a first save past it is `400` `validation_failed` "Views are kept on at most 200 lists. Reset the views of a list you no longer use."; forgetting a set makes room. A first save for a register that already has a set is `409`, never `400`. While a read fails, the browser keeps each signed-in person's views under its own key, never shared with another person or shop on that browser |

Views hold screen arrangement only and are not audited.

**Dashboards** are saved views on register `kawave.dashboards.v1` with layout `dashboard` (personal by default; shared with the shop needs `schema_manage`, as for any view). Each dashboard view carries `cards: [{id, kind, w, h, x, y, period?}]` (an empty list is an empty dashboard): at most 40 cards, unique `id` (1–64 characters), `kind` and `period` plain lower-case names (letters, digits, `_`, `-`; at most 48 and 16 characters; `period` may be left out or `null`), `w` 1–12, `h` 1–12, `x` 0–11 with `x + w` at most 12, `y` 0–999, and no other card fields. Anything else is `400` "This dashboard's cards cannot be saved." The screens decide what each `kind` shows; the server reads no figures for a dashboard.

### Activity log, imports and trash

Settings › Data reads (12 Dec 2026). Owner and the books roles (manager, accountant) only; a cashier gets `403`. They read what other workflows wrote and change nothing.

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/activity-log?category=&person=&q=&from=&to=&cursor=` | `{events: [{id, at, actor_name, category, action, summary, entity_kind, entity_id}], day_counts: [{date, count}], people: [{id, name}], next_cursor}` from `audit_events`, newest first, 50 a page. `category` is `sales`, `stock`, `money`, `team` or `settings` (worked out from the action's first part; anything unnamed is `settings`), else `400`. `person` is a staff id; `q` (at most 100 characters) matches the action, the record id or the person's name; `from`/`to` are shop dates, both included, at most 366 days, `to` before `from` is `400`. `next_cursor` (opaque) is `null` on the last page. `day_counts` counts the events matching the same filters on each shop day of `from`–`to` (without them, the last 30 shop days); days without events are left out. `actor_name` is `null` for system and Console events. `summary` is a plain English sentence for the action; screens may word known `action`s themselves. `people` is every staff account, for the filter |
| GET | `/api/imports/history` | `{imports: [{id, kind, at, by_name, rows, status}]}`: the newest 100 item (`items`, from `/api/catalog/imports/commit`) and customer imports (`customers`, or `suppliers` when every party it added is only a supplier), newest first. `status` is always `done`: an import is kept only when all its rows went in |
| GET | `/api/trash` | `{items: [{kind, id, name, archived_at, archived_by_name, version}]}`: archived records that can come back, newest first, at most 200 of each kind. `version` is the `expected_version` an agent's or custom field's restore needs (`null` for customers and suppliers); a custom field hidden from the caller's role is left out. `kind` is `customer` (a party that is also a supplier is listed as a customer), `supplier`, `custom_field` or `agent`. Restore with each kind's own route: `POST /api/parties/{id}/restore` (owner), `POST /api/custom-properties/{id}/restore`, `POST /api/agents/{id}/restore`. Nothing is ever deleted for good and posted documents never come here |

### Agents

The shop's named helpers and each person's chats with them. Who pays for an answer, what it may look up, the event stream and every refusal are in the [AI contract](specs/ai.md). Agents never change records. `agents_manage` ([platform](specs/platform.md#roles-and-capabilities)) shapes agents and settings; the jobs in `allowed_roles` (the owner always) chat. Anyone else gets `403` on every route here.

`Agent` is `{id, name, job, colour, model, tone, can_read, instructions, always_know, enabled, is_default, position, version, archived_at}`: `name` 1–60 characters, unique among live agents (else `409`); `job` up to 120; `colour` `#rrggbb` (stored lower case); `model` `fast`, `balanced` or `thorough`; `tone` `friendly`, `short` or `formal`; `can_read` any of `sales`, `stock`, `purchases`, `money`, `team` (kept in that order); `instructions` up to 4000; `always_know` up to 2000. Exactly one live agent is the default; the first one made is, and it stays switched on.

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/agents` | `{agents, settings, can_manage}`. Live agents by `position`; a person without `agents_manage` sees switched-on agents only, without `instructions` and `always_know` (setup stays with managers) |
| POST | `/api/agents` | `{name, colour, job?, model?, tone?, can_read?, instructions?, always_know?, enabled?, is_default?, position?, idempotency_key}` → `201` `Agent` (`200` with the same agent for a retry with the same key and body; another body `409`). Making it the default takes the mark from the old one. Audited `agent.create` |
| POST | `/api/agents/{id}/update` | Any of the create fields plus `expected_version` → `Agent`. Fields left out keep their value. Taking the default mark away, or switching the default off, is `409` "Make another agent the default first."; a stale version `409 version_conflict`. A save that changes nothing returns the agent as it is. Audited `agent.update` with the changed fields |
| POST | `/api/agents/{id}/archive` | `{expected_version}` → `Agent` with `archived_at`. To the trash; the default is refused while other agents are live. Audited `agent.archive` |
| POST | `/api/agents/{id}/restore` | `{expected_version}` → `Agent`. A live agent is `409`; a live agent with the same name `409`. Audited `agent.restore` |
| GET/PUT | `/api/agent-settings` | `{keep_days, allowed_roles, version}`; PUT sends `{keep_days, allowed_roles, expected_version}`. `keep_days` is 30, 90 or `null` (always); `allowed_roles` lists jobs (`owner`, `manager`, `accountant`, `cashier`, `waiter`, `kitchen`, `housekeeping`); `owner` is always added. Defaults: 90 days, owner and manager. Audited `agent_settings.update` |
| GET | `/api/agent-chats?agent=&q=&cursor=` | `{chats: [{id, agent_id, title, last_message_at, message_count, favourite}], next_cursor}`: the person's own chats, newest first, 30 a page. `q` (at most 100 characters) matches the title or any message; over 90 searches or pages of one a minute answer `429 rate_limited`, and one that runs over 3 seconds `503 statement_timeout`. Chats older than `keep_days` are cleared first |
| POST | `/api/agent-chats` | `{agent_id, text, idempotency_key}` → `201` `{chat, messages, answer, low}` with the person's message; the answer is read from the event stream. `title` is the first line, up to 80 characters; `text` 1–4000. A switched-off or archived agent `409`; unknown `404`. A retry with the same key returns the same chat (`200`). A refusal (`ai_…`) saves nothing |
| GET | `/api/agent-chats/{id}` | `{chat, messages: [{id, role, text, created_at, lookups}], answer, low}`; `role` is `user` or `assistant`. Another person's chat or a cleared one is `404`. A chat from before the limit of 200 messages gives its newest 200 |
| POST | `/api/agent-chats/{id}/messages` | `{text, idempotency_key}` → `{chat, messages, answer, low}` with the new question. A retry with the same key returns that question and its answer, if any. A chat of 200 messages is full: `409 chat_full` |
| GET | `/api/agent-chats/{id}/answer/{question_id}` | Server-sent events of one answer ([events](specs/ai.md#answer-events)) |
| POST | `/api/agent-chats/{id}/answer/{question_id}/retry` | `{}` → `{answer}`. Asks the chat's last unanswered question again |
| POST | `/api/agent-chats/{id}/answer/{question_id}/stop` | `{}` → `{answer}`. Stops an answer being written |
| POST | `/api/agent-chats/{id}/favourite` | `{favourite: bool}` (required) → the chat. Sets the mark, so a retry lands the same way; there is no toggle, and an empty or other body is `400` |
| POST | `/api/agent-chats/clear` | `{}` (required; any other body is refused) → `{cleared}`. Hides every saved chat from view for everyone (nothing is deleted). Needs `agents_manage`. Audited `agent_chats.clear` |

Clearing, by hand or after `keep_days`, marks chats cleared: they never show again, but their messages stay stored, as every record here is archived, never deleted. Chat messages are not audited.

### AI settings

Owner only. Payloads, the page and the refusals are in the [AI contract](specs/ai.md#owner-settings).

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/ai` | Who pays, questions in the shop's plan, AI plan, questions left, key facts (never the key), use by person |
| PUT | `/api/ai/settings` | Who pays and the limits; changing who pays needs the password or a Google confirmation |
| POST | `/api/ai/requests`, `/api/ai/requests/{id}/cancel` | Ask to pay for a plan or extra questions, or take it back |
| PUT | `/api/ai/key` | Try, seal and save the shop's own key; needs the password or a Google confirmation |
| POST | `/api/ai/key/check`, `/api/ai/key/remove` | Try the saved key again; remove it (password or Google confirmation) |

### Integrations

Owner (admin) only; anyone else `403`. The public API other applications call (`/api/v1`, `/api/oauth/*`, `/api/mcp`, `/api/hooks/*`) is in the [contract](specs/integrations.md) and describes itself at `GET /api/v1/openapi.json`. Routes marked **proof** take `proof: {current_password}` or a Google confirmation when they open more; a missing or wrong one is `401`.

| Route | Does |
| --- | --- |
| `GET /api/integrations` | Apps and keys, webhooks, incoming addresses, the events and access to choose from, and the public address |
| `POST /api/integrations/apps` **proof**, `…/apps/{id}/update` **proof** for more access or a new return address, `…/new-secret` **proof**, `…/remove` | API keys (`kind: "key"`) and connected apps; a new secret is answered once |
| `GET`, `POST /api/integrations/connect` | What an app asks for, and the owner's answer (`allow`); answers where to go back to |
| `POST /api/integrations/webhooks` **proof**, `…/webhooks/{id}/update` **proof** for a new address or more events, `…/turn`, `…/new-secret` **proof**, `…/test`, `…/remove`; `GET …/deliveries` | Outgoing webhooks |
| `GET /api/integrations/deliveries/{id}`, `POST …/send-again` | One delivery with its body and answer |
| `POST /api/integrations/incoming` **proof**, `…/incoming/{id}/update` **proof** for another check or secret, `…/turn`, `…/new-address` **proof**, `…/remove`; `GET …/events`, `GET /api/integrations/incoming-events/{id}` | Incoming addresses and what arrived |

### Unit conversion

Quantity variants only; serialized variants cannot use packs. Reads are staff; writes are owner/accountant.

| Method | Route | Notes |
| --- | --- | --- |
| GET/POST | `/api/catalog/base-units` | Base units |
| PATCH | `/api/catalog/base-units/{id}` | Partial update `{name?, symbol?, is_active?}`; a unit items use can be renamed (saved lines keep the symbol they were recorded with) but not turned off (409); the unit row is locked for the change |
| GET | `/api/catalog/unit-profiles` | Base-unit profiles and immutable pack versions |
| PUT | `/api/variants/{id}/unit-profile` | `{idempotency_key, expected_version, base_unit_id, stock_precision_class}` → profile; active unit required; stale version 409; audited `catalog.unit.configure` |
| POST | `/api/variants/{id}/packs` | `{idempotency_key, expected_variant_version, name, symbol, stock_numerator, stock_denominator}` → 201 pack version |
| POST | `/api/catalog/packs/{id}/versions` | Same body; new immutable version |
| POST | `/api/catalog/conversions/validate` | `{pack_version_id, quantity}` → exact stock quantity; rejects inactive packs, unconfigured variants and nonrepresentable quantities |

Sales, purchases, sales work and purchase orders accept optional `pack_version_id` on quantity lines. With a pack, `quantity` and entered unit price/cost are transaction-unit values; document `quantity` stays the exact stock quantity and `line_amount` is rounded transaction quantity × entered price. Superseded pack versions remain postable. Posted identity exposes ratio, transaction quantity, posting-time `stock_precision_class` and (sales) `transaction_unit_price`. Returns use stock-unit quantity and enforce precision from the original immutable identity (legacy null precision stays returnable).

Item options (owner decision D3): a `POST /api/sales` accessory line may send `options: [choice_id]` for a made-to-order item sold by its own unit (no `pack_version_id` or `line_amount_override`, else `400` "Options are for made-to-order items sold one by one."). The server reads each choice's price, adds them to one unit's configured price and freezes `options` (`[{group, name, price}]`) and `options_key` (the sorted choice ids joined by commas) in the line's identity. Each of the product's groups must get at least its `min_choices` and at most its `max_choices` (`400` "Choose Milk for this item." / "Choose at most 2 for Extras."); a choice that is turned off, repeated or not offered on the item is `400`. A line that sends no `options` is not checked against the groups. The same item may appear on two lines only with different options. Sale returns match a line by item and `options_key`, so each set returns on its own line, and render lines carry the frozen `options` ([documents spec](specs/documents.md)). Held cart lines (`/api/pos-held-carts`) may keep `options` as up to 40 choice ids; purchases refuse them ("Purchases have no item options."). A table-service sale's accessory line may also send `note` (at most 140 characters, never a card number) for the kitchen ticket it posts; the note is not stored on the sale, and a note on any other line is `400` "Kitchen notes go only on items of a table-service order."

### Pricing and promotions

| Method | Route | Notes |
| --- | --- | --- |
| GET/POST | `/api/pricing/groups` | Price groups |
| PATCH | `/api/pricing/groups/{id}` | Update; default-group selection uses an advisory lock and audits demotions |
| GET/POST | `/api/customer-groups` | Customer groups (terms, credit limit) |
| PATCH | `/api/customer-groups/{id}` | Update |
| GET/PUT | `/api/pricing/items/{kind}/{id}` | `kind` = `variant` \| `service`; PUT replaces item pricing (positive scale-2 prices) |
| GET | `/api/pricing/resolve?party_id=&item_kind=&item_id=` | Party group price → default group price → item base price → `manual` with null price |
| GET/POST | `/api/promotions` | Automatic promotions |
| GET/PATCH | `/api/promotions/{id}` | Detail/update |
| POST | `/api/promotions/preview` | No-write preview (below) |

Policy writes lock and audit before/after state in the same transaction; an audit failure rolls back. When a saved price resolves, cashiers must post that exact value (`403` otherwise); owners/accountants may override. With no saved price the positive manual price is allowed for every sale role.

Preview body `{party_id, lines: [{item_kind, item_id, gross, discount_amount?, discount_percent?}], manual_discount_amount?}` → `{discount, net, token, promotions_applied, promotions_replaced_by}`. `discount`/`net`/`token` always describe the active promotions. `promotions_applied: false` with `promotions_replaced_by: "line_discount"` when any line discount is positive, or `"manual_discount"` when only a manual discount is positive; otherwise `true`/`null`. Automatic promotions never stack with manual discounts.

### Sales

`POST /api/sales` (staff):

```json
{
  "idempotency_key": "si-1",
  "period_id": "…",
  "party_id": "…",
  "discount_amount": "0.00",
  "warranty_policy_id": null,
  "customer_reference": "PO-1234",
  "customer_notes": "Deliver to gate 2",
  "lines": [
    {"kind": "device", "device_id": "…", "unit_price": "3000.00"},
    {"kind": "accessory", "variant_id": "…", "quantity": "1", "unit_price": "200.00", "pack_version_id": "…"},
    {"kind": "service", "service_id": "…", "unit_price": "100.00"}
  ],
  "settlements": [
    {"method": "cash", "amount": "1000.00"},
    {"method": "card_terminal", "amount": "500.00", "terminal_reference": "TERM-9"},
    {"method": "on_account", "amount": "1800.00"}
  ]
}
```

- On-account requires a customer party. Discount is explicit contra-revenue; settlements equal gross − discount. Duplicate `device_id`, accessory `variant_id` or `service_id` is `validation_failed`. Concurrent double-sale of a device is `conflict`.
- Settlement methods: `cash` (optional `cash_session_id`), `card_terminal` (requires `terminal_reference`, never a PAN), `bank_transfer`, `on_account`.
- COGS: devices at `current_cost`; accessories at the approved per-location moving weighted average (an issue that exhausts on-hand posts the remaining aggregate value); services move no stock. Sold devices snapshot warranty text/duration from settings or `warranty_policy_id`; with warranties turned off they get none and `warranty_policy_id` is ignored.
- Pack accessory prices never reuse stock-unit price groups. A cashier pack-price request fails `403`; owner/accountant prices snapshot as `transaction_unit_manual`, `overridden: true`.
- `customer_reference` (≤200, single line) and `customer_notes` (≤2000) are trimmed; when present they freeze into `render_document.presentation`. `memo` stays internal.
- Café order facts (owner decision D2, migration 0120): optional `service: {order_type, table_label?, guests?}`, unknown members refused. `order_type` is `dine_in`, `takeaway` or `delivery`; `table_label` (trimmed, ≤40, blank dropped) and `guests` (1–99) belong to dine in only. Refused (`400`) while the shop's table service is off and on accepted-order fulfillment. The server gives the order number, 1, 2, 3… per transaction date, at posting; it freezes into `render_document.service: {order_number, order_type, table_label, guests}`. Absent `service` leaves the sale and its render document exactly as before.
- Delivery channel (café step P6, migration 0125): `service.channel_id` is allowed on delivery orders only (`400` "A delivery channel belongs to delivery orders."). The channel must exist and be on (`400`); a channel that pays as a customer needs that customer as the sale's party (`400` "A {name} order is sold to its customer. Choose that customer, or another channel."). The channel's name and commission percent freeze on the sale inside the posting transaction (`document_issue_sale_channels`) for Sales by channel; the render document does not change.
- Tips and service charge (owner decision D4, migration 0122): optional `charges: {service_charge?: bool, tip_amount?: string}`, unknown members refused; direct sales only (`400` on accepted-order fulfillment). `service_charge: true` adds the shop's percent of the items after discount as its own income line; it needs `service` (`400` "Choose dine in, takeaway or delivery for a service charge."), is `400` while the shop's service charge is off, and when the shop sets dine-in only it is `400` on other order types. `tip_amount` ≥ 0 (zero leaves no line) is credited to `tips_payable`, owed to staff until paid out from the till. Each is a `charge` document line (memo `service_charge` with the frozen `percent`, or `tip`), and settlements equal items − discount + charges. Returns refund items only; cancelling the sale reverses the charges too.
- Payment terms override: `payment_terms_days` (0–3650) or `due_on` (from the transaction date up to 3650 days later), never both; requires a customer party; captured immutably and audited as `sale.payment_terms_override`; receivable `payment_terms_snapshot_source: "invoice_override"`.
- Line discounts: `discount_amount` (> 0, ≤ line amount) or `discount_percent` (> 0, ≤ 100, two decimals; rounded half-away and rejected when it rounds to zero), never both. Any line discount replaces automatic promotions (token ignored, `manual_discount_reason` rejected). Top-level discount is allocated by largest remainder. Audited as `sale.line_discounts`; journal debits `contra_revenue_discounts` for the total.
- Accepted-order fulfillment rejects reference/notes, terms overrides and line discounts (`400`); the accepted offer carries them.
- Draft link: top-level `draft_id` + `draft_version` (both or neither, else `400 invoice_draft_link_invalid`). Order: idempotency replay, draft lock and version check (`404`, `409 invoice_draft_closed`, `409 invoice_draft_changed`), full sale validation, consume. Any failure leaves the draft open. The submitted sale is authoritative.
- Held-cart link: `held_cart_id` + `held_cart_version` (both or neither, exclusive with draft link, else `400 pos_held_cart_link_invalid`); same order and rollback rules; replay never consumes twice; another command gets `409 pos_held_cart_closed`.
- New sale lines include immutable `pricing` `{source_type, source_label, price_group_id, configured_price, final_unit_price, overridden}` plus discount entitlements.

### Invoice drafts

Server-saved, non-posting working state. Reads need `sales_document_read`; writes `sales_document_write`. Owner/accountant see every draft; cashiers only their own (others `404`). Only create, discard and consume are audited.

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/invoice-drafts/page?mine=&search=&cursor=&limit=` | `{items: InvoiceDraftSummary[], next_cursor}`; open only, newest save first; default 50, max 100; search covers party, customer reference, creator |
| POST | `/api/invoice-drafts` | `{idempotency_key, content}` → 201 `InvoiceDraftView`; changed content under the same key `409 idempotency_mismatch` |
| GET | `/api/invoice-drafts/{id}` | `InvoiceDraftView` (any status) |
| PUT | `/api/invoice-drafts/{id}` | `{expected_version, content}` → view with version + 1; `409 invoice_draft_changed` / `invoice_draft_closed` |
| DELETE | `/api/invoice-drafts/{id}?expected_version=` | Soft discard → 204 (repeat 204); consumed `409 invoice_draft_closed` |

`content` (unknown fields rejected; all optional except a line's `kind`):

```json
{
  "party_id": "…", "memo": "internal", "discount_amount": "5.00",
  "manual_discount_reason": null, "warranty_policy_id": null,
  "customer_reference": "PO-1234", "customer_notes": "Deliver to gate 2",
  "payment_terms_days": 45,
  "lines": [{"client_line_id": "l1", "kind": "service", "service_id": "…",
             "device_id": null, "variant_id": null, "quantity": "1",
             "unit_price": "100.00", "pack_version_id": null,
             "discount_percent": "10"}]
}
```

Validation is syntax only: memo ≤500, reference ≤200, notes ≤2000, ≤200 lines, content ≤256 KiB, `party_id` must exist. Optional `payment_terms_days`/`due_on` and line `discount_amount`/`discount_percent` are saved for the editor and checked only at posting; zero line discounts are allowed while editing. Estimates beyond `NUMERIC(20,2)` are `400 invoice_draft_amount_too_large`. Drafts never store period, settlements, transaction date, promotion tokens or credit override reasons. Optional `title` (1–200 characters, no spaces at either end) and `appearance` `{layout: "classic"|"split"|"ledger", accent, spacing: "roomy"|"tight", show_logo, show_line_details, show_discount, show_terms}` with `accent` one of `#171717`, `#005f7a`, `#2a6fdb`, `#1f8a5b`, `#b03060` (lowercase; all seven keys) are checked on save and frozen into the invoice when the draft is posted; without one the shop's `appearance_default` is frozen, and with neither the invoice keeps the version 1 paper ([title and look](specs/documents.md#title-and-look-0136)). The `POST /api/sales` reply that consumes a draft already shows them.

`InvoiceDraftView`: `id, status (open|consumed|discarded), version, party_id, party_name, content, line_count, estimated_gross, created_by_user_id, created_by_name, updated_by_user_id, created_at, updated_at, consumed_document_id, consumed_document_number, consumed_at, discarded_at`. `InvoiceDraftSummary`: `id, status, version, party_id, party_name, customer_reference, line_count, estimated_gross, created_by_user_id, created_by_name, created_at, updated_at`.

### POS held carts

Server-saved Sell working state, separate from invoice drafts and legacy `sales_work` held carts. Same capabilities as invoice drafts. Owners and accountants see every open cart; a cashier sees their own, or every one while the shop's table service is on (one person takes the order, another the payment). Holding, editing, resuming and discarding have no stock, ledger, settlement or reservation effect.

| Method | Route | Request → response |
| --- | --- | --- |
| POST | `/api/pos-held-carts` | `{idempotency_key, content, send_to_kitchen?}` → 201 `PosHeldCartView` |
| GET | `/api/pos-held-carts/page?mine=&search=&cursor=&limit=` | `{items: PosHeldCartSummary[], next_cursor}`; open only; default 50, 1–100 |
| GET | `/api/pos-held-carts/{id}` | `PosHeldCartView`, including closed states |
| PUT | `/api/pos-held-carts/{id}` | `{expected_version, content, send_to_kitchen?}` → version + 1; `409 pos_held_cart_changed` / `pos_held_cart_closed` |
| DELETE | `/api/pos-held-carts/{id}?expected_version=` | Soft discard → 204; stale `409 pos_held_cart_changed`; consumed `409 pos_held_cart_closed` |
| POST | `/api/pos-held-carts/{id}/move-items` | Table service only (`400` without). `{expected_version, lines: [{client_line_id, quantity?}], to}`, where `to` is `{kind: "order", held_cart_id, expected_version}` or `{kind: "new", idempotency_key, table_label?}` → `{from, to}`, two `PosHeldCartView`s; needs `sales_document_write`. No `quantity` moves the whole line; a line with a money discount moves only whole. Moving every item to another order joins them and closes the first (`discarded`); `400` while it has a discount or a tip. A new order must leave at least one item behind; a retry with its key returns it. `409 pos_held_cart_changed` when either order changed. Tickets not done yet then carry `moved_order_number` and `moved_table` when their order is elsewhere now |

```json
{
  "schema_version": 1, "party_id": "…", "memo": "internal",
  "discount_amount": "5.00", "manual_discount_reason": null,
  "warranty_policy_id": null,
  "lines": [{"client_line_id": "l1", "kind": "accessory", "variant_id": "…",
             "quantity": "2", "unit_price": "100.00", "pack_version_id": "…",
             "discount_percent": "10"}],
  "tender_intent": [{"method": "cash", "amount": "50.00", "cash_session_id": "…"},
                    {"method": "card_terminal", "amount": null, "terminal_reference": "REF-1"}]
}
```

- Schema version 1, 1–200 lines, unique `client_line_id` (≤64 bytes), `kind` `device|accessory|service`, decimal `unit_price`; optional IDs ≤128 bytes. Service quantity must be absent, null or 1 (`400 pos_held_cart_service_quantity_invalid`).
- Memo and manual-discount reason ≤500 characters and must not contain a card number (13–19 digits, spaces/dashes allowed) → `400 validation_failed`; the same check applies to terminal references. Content ≤256 KiB; oversized estimates `400 pos_held_cart_amount_too_large`.
- Restaurant fields (0115), all optional and left out when unset: `order_type` `dine_in|takeaway|delivery`, `channel_id` (0125, delivery only, `400` otherwise; checked again when the sale posts), `table_label` (1–40 characters, no leading or trailing spaces), `guests` (1–99; a table and guests only with `dine_in` or no order type, `400` otherwise) and a line `note` for the kitchen (≤140 characters, no card number); anything else `400 validation_failed`. `service_charge_off` (true, left out otherwise) and `tip` (an amount of 0 or more) keep those choices (0122) for the resumed order; they are working state until the sale posts. While the shop's `table_service` capability is off, a create or update that adds or changes `order_type` or `table_label` is `400 validation_failed`; a cart may keep or clear the values it already holds. `PosHeldCartSummary` adds `order_type` and `table_label`, and `search` also matches the table. A posted sale keeps its order type, table and guests (0120); line notes print on kitchen tickets and are never stored on the sale.
- `tender_intent`: at most one entry per method; amounts optional; `terminal_reference` card-only (≤80 bytes), `cash_session_id` cash-only. Intent proves no payment. Never store PAN, credentials, change, promotion tokens, period, transaction date or location.
- On resume, refresh labels, pack conversion and prices; keep a saved till only if it is still open and permitted.

`PosHeldCartView` mirrors `InvoiceDraftView`. `PosHeldCartSummary`: `id, status, version, party_id, party_name, line_count, estimated_gross, created_by_user_id, created_by_name, created_at, updated_at`.

Tables and kitchen (café step P3, migration 0121):

- Content may also keep `guests` (1–99, dine in only, like `table_label`). `send_to_kitchen: true` on a create or update saves the order, then makes one kitchen ticket per station (Kitchen, Bar, Counter; a product with station `none` goes to Kitchen) holding only what changed since the kitchen tickets already made for this order: accessory lines added or raised, lowered or removed (negative quantities) and changed notes (quantity 0). Service and device lines never go to the kitchen. Refused (`400`) while table service is off. The first send that has something to send gives the order the next 0120 order number for the shop's business date; later sends and the sale keep it. A send with nothing new makes no ticket. A retried create with the same key returns the tickets the first request made.
- `PosHeldCartView` adds `guests`, `order_number`, `order_business_date`, `kitchen_sent_at`, `kitchen_status` (`sent` while any ticket is new, `ready` while any is ready, `served` when all are done; `null` before any send) and `kitchen_tickets` (the tickets this request made, to print; empty on reads). `PosHeldCartSummary` adds `guests`, `order_number` and `kitchen_status`.
- A sale that posts with `service` makes tickets for what the kitchen does not have yet: everything for a direct sale, or only what the held order it completes (the `held_cart` link) never sent. It keeps the held order's number and date when it had one.

#### Dining tables

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/day-lists` | `sales_document_read`; `{business_date, tasks: [{id, list, label, ticked_by_name, ticked_at}], notes: [{id, note, written_by_name, written_at}]}`: the opening and closing lists with today's ticks, and the last ten handover notes. Every route below answers the same |
| PUT | `/api/day-lists/{opening\|closing}` | Owner or accountant; `{tasks: string[]}` replaces the list (at most 40 tasks of 120 characters, each once); a task that keeps its words keeps its tick |
| POST | `/api/day-lists/tasks/{id}/tick` | `sales_document_read`; `{ticked, business_date}`; another day → `409`, a removed task → `404`. The first tick keeps its name |
| POST | `/api/handover-notes` | `sales_document_read`; `{id, note}` (2,000 characters); the screen makes `id`, so a retry saves the note once |
| GET | `/api/dining-tables` | Owner, accountant or cashier; `DiningTable[]` in plan order (`sort_order`, then name) |
| POST | `/api/dining-tables` | `business_configure`; `{label, area?, seats?, sort_order?}` → 201 `DiningTable`; a new table goes last when `sort_order` is absent |
| PUT | `/api/dining-tables/{id}` | `business_configure`; same body, replaces the table (an absent `sort_order` keeps its place) → `DiningTable`; missing → `404` "Table not found." |
| DELETE | `/api/dining-tables/{id}` | `business_configure`; removes the table → 204; missing → `404` |

`DiningTable`: `id, label, area, seats, sort_order, updated_at`. `label` is trimmed, 1–40 characters and unique ignoring case (`409` "Another table already has this name."); a blank `area` is none, otherwise 1–40 characters; `seats` is 1–99 or `null`; at most 300 tables. Held orders and sales keep the table as text, so changing or removing a table changes nothing they say. Each change is audited (`dining_table`).

#### Delivery channels

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/sales-channels` | Owner, accountant or cashier; `SalesChannel[]`, active first, then by name |
| POST | `/api/sales-channels` | `business_configure`; `{name, commission_percent, customer_id?, active?}` → 201 `SalesChannel` |
| PUT | `/api/sales-channels/{id}` | `business_configure`; same body, replaces the channel → `SalesChannel`; missing → `404` "Channel not found." |

`SalesChannel`: `id, name, commission_percent, customer_id, customer_name, active, updated_at` (migration 0125). `name` is trimmed, 1–60 characters, unique ignoring case (`409` "Another channel already has this name."); `commission_percent` is 0–100 with at most two decimals; `customer_id` is the active customer an app pays as (`400` otherwise), one channel per customer (`409` "Another channel already pays as this customer."), or `null` for own riders. At most 50 channels; channels are turned off, never deleted. Changes apply to later sales only and are audited (`sales_channel`).

#### Kitchen tickets

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/kitchen/board?station=` | `sales_document_read` or `kitchen_update`; `{open, done}`: up to 200 new and ready tickets oldest first, and the 30 most recently done; `station` (`kitchen`, `bar`, `counter`) narrows both, anything else `400` "Choose kitchen, bar or counter." |
| GET | `/api/kitchen/tickets?document_id=` | `sales_document_read` or `kitchen_update`; the tickets that sale made, to reprint |
| GET | `/api/live/orders` | `sales_document_read` or `kitchen_update`; server-sent events for the caller's shop: `ready` on opening, then `changed` after a held cart, ticket or sale changes. Events carry no data: screens read the ordinary routes again. A stream ends within 55 seconds (open another; the session is checked again), and at once on sign-out, shop switch or restart. `429 live_streams_full` past 200 streams a shop |
| GET/POST | `/api/rooms` | GET every sales role; `{rooms, types}`. POST and the two below need the `rooms` feature and `business_configure`; `{label, area?, variant_id \| new_type: {name, nightly_price}}`. All answer `{rooms, types}` |
| PUT/DELETE | `/api/rooms/{id}` | Same body replaces the room; a room with stays to come is not removed |
| GET | `/api/housekeeping` | Rooms with `housekeeping`, `occupied`, `leaving_today` and `arriving_today`; no guest or amount |
| PUT | `/api/housekeeping/{id}` | `rooms_update`; `{status: clean\|dirty\|out_of_use}` |
| GET | `/api/stays?from=&to=` | `{today, stays}`: stays touching those dates, guests in house, and departed guests with an open bill |
| POST | `/api/stays` | `{id, room_id, party_id, arrives_on, departs_on, nightly_rate, guests, nationality?, note?}` → 204; a room taken on those nights → `409`. `id` is the caller's own new UUID, so a retry never books twice |
| PUT | `/api/stays/{id}` | Same body with `expected_version` → 204 |
| POST | `/api/stays/{id}/move` | `{expected_version, to: check_in\|check_out\|cancel\|no_show, charge?: stayed\|booked}` → `{held_cart_id}`, the bill to complete in Sell |
| POST | `/api/stays/{id}/bill` | `{through: today\|departure}` → `{held_cart_id}`: puts the unbilled nights on the guest's one open held cart |
| POST | `/api/kitchen/tickets/{id}/tick` | `kitchen_update`; `{position, ticked}` → `KitchenTicket`: ticks a line as made or takes the tick off, only while the ticket is new (`409` "This ticket is already made.") and only an item to make (`400`); a line not on it `404` |
| POST | `/api/kitchen/tickets/{id}/move` | `kitchen_update`; `{from, to}` → `KitchenTicket`. `to` is `ready` (from new), `done` (from new or ready) or `back` (ready → new; done → ready if it had been ready, else new). `from` must be the ticket's current status, else `409` "Someone else already moved this ticket."; any other move `400` "This ticket cannot move there."; missing `404` |

`KitchenTicket`: `id, station, status (new|ready|done), held_cart_id, document_id, order_number, order_type, table_label, guests, customer_name, created_by_name, created_at, ready_at, done_at, order_open (its order is not paid or closed), lines`. Each line: `position`, `ticked`, `label` (item and size, frozen), `local_label` (second-language name or `null`), `options` (frozen text), `quantity` (decimal string: positive to make, negative to stop, `0` for a changed note), `note`, `added` (new to the kitchen), `note_changed`. Tickets and their lines never change apart from the status, its stamps and the ticks, and are never deleted. Moves are audited (`kitchen_ticket`).

### Sales work (quotations, orders, held carts)

Kinds: `held_cart`, `quotation`, `sales_order`. Staff unless noted.

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/sales-work/page?search=&kind=&stage=&party_id=&cursor=&limit=&sort=&offset=` | `{items, next_cursor, has_more}`; `party_id` narrows to one customer's work and always uses offset paging; default 50, max 200; each summary has nullable `quote_state` and `expires_at` of the current frozen revision and `expired` (true when that validity has ended by the server clock; false with no current revision). `stage` is a status (`draft`, `issued`, `accepted`, `partially_fulfilled`, `fulfilled`, `cancelled`) or `closed` (fulfilled or cancelled), `declined` (sent, current revision declined), `expired` (sent, still pending, validity ended), `expiring` (sent, still pending, validity ends within 7 days: the same rule as the summary's `expiring_soon`), `waiting` (sent, still pending and not expired, so declined quotes are left out) or `approved` (the current version approved, whatever has since been invoiced). `kind=quote` lists every quotation and every order made from an approved quote. Rows also carry, when known, `revision_number` (current version), `sent_at` (first version issued), `owner_name` (who created it) and `view_count` (customer link openings over every version). A version staff marked expired counts as expired from that moment: `expires_at` and `expired` show the earlier of its validity end and the marked time. Without `sort` and `offset`, newest update first paged by `next_cursor`. With either, offset paging: `sort=<date\|expires\|total\|customer\|number>_<asc\|desc>` (default `date_desc`, last change; `number` orders QT-9 before QT-10; ties by newest update), `offset` 0–100000, `has_more` says another page exists and `next_cursor` is null; a `cursor` sent with `sort`, `offset` or `party_id` is `400 validation_failed` |
| GET | `/api/sales-work/stage-counts?kind=&search=` | Staff; Quotes register tabs `{all, drafts, sent, approved, declined, expired}`; each is the page's row count with the same `kind`, `search` and `stage` `draft`, `waiting`, `approved`, `declined` and `expired` |
| GET | `/api/sales-work/quote-kpis?days=` | `sales_document_read`; quote figures over the last `days` shop days (1–366, default 90): `{open: {count, total}, approved: {count, total, series}, approval_rate, approval_rate_prev, median_hours_to_approve, period_from, period_to}`. Open is quotes waiting on the customer now (page `stage=waiting`); approved counts versions approved in the period at their frozen totals with eight weekly `series` points `{period_end, amount, count}`; `approval_rate` is approved out of approved plus declined in the period as a percent with one decimal (`null` when nothing was decided), `approval_rate_prev` the same for the period before; `median_hours_to_approve` from the first version sent to approval, one decimal, `null` without approvals |
| GET | `/api/sales-work/summary?search=&kind=` | Staff; `SalesWorkTotals`: `{count, total}` buckets for `draft`, `issued`, `accepted`, `partially_fulfilled`, `fulfilled`, `cancelled`, plus `declined`, `expiring_soon` (sent, pending, validity ends within seven days) and `expired`, which are also counted in `issued` |
| POST | `/api/sales-work` | `{idempotency_key, kind, party_id?, memo?, warranty_policy_id?, valid_until?, terms?, customer_reference?, title?, appearance?, lines}` → 201 `SalesWorkView` (quote offer fields below) |
| GET | `/api/sales-work/{id}` | `SalesWorkView` with `keep_preview`, `refresh_preview`, `revalidation_token`, `refresh_revalidation_token` |
| PUT | `/api/sales-work/{id}` | `{expected_version, kind, party_id?, memo?, warranty_policy_id?, valid_until?, terms?, customer_reference?, title?, appearance?, lines}`; a missing offer field keeps its saved value and `null` clears it |
| POST | `/api/sales-work/{id}/issue` | `{expected_version}`; draft quotation → `issued` |
| POST | `/api/sales-work/{id}/accept` | Owner/accountant; `{expected_version, revalidation_token, price_action: "keep"\|"refresh"}`; only an issued quotation or draft sales order; token must match the chosen preview |
| POST | `/api/sales-work/{id}/cancel` | `{expected_version}`; releases only that order's holds |
| POST | `/api/sales-work/{id}/fulfillments` | `{idempotency_key, expected_version, period_id, memo?, credit_override_reason?, lines: [{work_line_id, quantity}], settlements}` → 201 |
| GET | `/api/sales-work/{id}/activity` | Quote/order timeline (below) |

Stale versions are `409 conflict` ("This saved sale changed. Reload it and try again.").

Quote offer on the draft: `valid_until` is the last shop day (`YYYY-MM-DD`), `terms` up to 4000 characters (no control characters except line breaks and tabs, empty means staff cleared the default) and `customer_reference` up to 200 characters on one line; limits count characters, not bytes, and each is `null` when not set. On `PUT`, `valid_until` of `null` or `""` clears the day. Too long and hidden characters are separate `400 validation_failed` messages ("The customer reference must be one line without tabs or hidden characters."). `SalesWorkView` returns all three. `title` (trimmed, 1–200 characters; blank clears) and `appearance` (the look above; accent case is ignored) are kept on the draft and returned on `SalesWorkView`, `null` when not set; on `PUT` a missing one keeps its value and `null` clears it. Sending a quote freezes them (the look falls back to the shop default) into the version's snapshot and `render_document`, with `prepared_by` (the creator's display name, never a login name or email) for the signature; an invoice made from the accepted version carries the same title and look. An accessory line needs an active item counted by quantity on an active product, the same rule as a sale; a unit is optional. `warranty_policy_id` applies to device lines and is carried into the invoice made from the quote; the quote document does not print it.

Pack lines: draft `quantity`/`unit_price` are transaction-unit facts; accepted `quantity`, `fulfilled_quantity` and `remaining_quantity` are stock quantities. Acceptance freezes pack/version/ratio, transaction quantity, line amount, pricing and identity. Fulfillment takes stock-unit quantities; a packed line may fulfill any exact remainder (unrepresentable inverse quantities mark `partial_pack_fulfillment`). New accepted lines return `fulfillment_value_mode: "allocated_entitlement"` (allocation from remaining immutable amount; the final fulfillment exhausts residual cents); older rows return `"legacy_per_movement"` (rounded quantity × captured price). Clients must use this mode for settlement previews. Fulfillment never reruns prices or discounts; linked sale reversal is unavailable and returns do not reopen order quantity.

#### Quote revisions

Frozen revisions, scoped customer links, approval and decline: [quotes spec](specs/quotes.md). Reads need `sales_document_read`; mutations `sales_document_issue`.

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/sales-work/{id}/quote-revision` | Current `QuoteRevisionView` `{render_document, render_document_sha256, quote_id, revision_id, revision_number, version, snapshot_hash, expires_at, issued_at, state, snapshot, non_reserving, decline?}` |
| GET | `/api/sales-work/{id}/quote-revisions` | `sales_document_read`; the quote's sent versions newest first `[{revision_number, total, issued_at, line_count, line_summary, state, view_count}]` ([quotes spec](specs/quotes.md)) |
| POST | `/api/sales-work/{id}/mark-expired` | `{expected_version, revision_id}` (the quote version and sent revision on screen; nothing else accepted); `sales_document_issue`; ends a sent quote still waiting for an answer: records the expiry, ends every customer link, returns `SalesWorkView`. Repeating it for the same revision is a no-op; another version or revision is `409 version_conflict` (checked under the quote's row lock), and any other quote `409` |
| POST | `/api/sales-work/{id}/quote-revisions` | `{idempotency_key, expected_version, revalidation_token, price_action, expires_at?, terms?, customer_reference?}` → new frozen `QuoteRevisionView`; an omitted field uses the draft's offer (`expires_at` = 23:59 shop time on `valid_until`); with no expiry from either, `400 validation_failed` |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/send` | Also `delivery_request`; `{idempotency_key, expected_version, snapshot_hash, recipient_email, recipient_name?, expires_at, selection}` → `{quote_id, revision_id, grant_id, delivery_id, delivery_status, version}`; queues only; `503 delivery_off` before anything changes when email delivery is off |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/accept` | Staff acceptance `{idempotency_key, expected_version, revision_id, snapshot_hash, reason}` → `QuoteApprovalReceipt` |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/revise` | `{idempotency_key, expected_version, revision_id, snapshot_hash, reason}` → `{quote_id, revision_id, version, status}`; returns the quote to draft |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/share-links` | Also `delivery_request`; `{idempotency_key, expected_version, snapshot_hash, channel: "whatsapp"\|"link", expires_at}` → 201 `QuoteShareLinkView` plus `url` (shown once) and `replayed: false`; an exact retry → 200 with `url: null`, `replayed: true`. View scope only: the link never approves or declines. `email` is refused (`400`); works while email delivery is off |
| GET | `/api/sales-work/{id}/quote-links` | Also `delivery_request`; newest 100 `QuoteShareLinkView` `{id, quote_id, revision_id, revision_number, channel, scope, state: "active"\|"expired"\|"revoked", recipient_email, created_at, expires_at, created_by_name, revoked_at}`, emailed and shared |
| POST | `/api/sales-work/{id}/quote-grants/{grant}/revoke` | Same body → mutation result; link invalidated |
| GET | `/api/sales-work/{id}/quote-revisions/{revision}/deliveries` | `delivery_request`; `DeliveryView[]` for that revision |
| GET | `/api/sales-work/{id}/quote-revisions/{revision}/deliveries/{delivery}` | One `DeliveryView` |
| POST | `/api/sales-work/{id}/quote-revisions/{revision}/artifacts` | `document_export`; `ArtifactRequest` → 201 `ArtifactView` |
| GET | `/api/sales-work/{id}/quote-revisions/{revision}/artifacts/{artifact}` | `ArtifactView` |
| GET | `/api/sales-work/{id}/quote-revisions/{revision}/artifacts/{artifact}/download` | PDF bytes |

`QuoteApprovalReceipt`: `{approval_id, business_id, quote_id, revision_id, snapshot_hash, accepted_version, accepted_at, non_reserving}`. A declined revision's staff view carries `decline: {declined_at, reason, recipient_email}`. Staff quote responses carry private no-store headers.

### Sales-order reservations

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/sales-work/{id}/reservations` | Staff; `ReservationView[]` |
| POST | `/api/sales-work/{id}/reservations` | Owner/accountant; `{idempotency_key, location_id?, expires_at?, lines: [{work_line_id, quantity?, device_id?}]}` → 201 `ReservationView[]` |
| POST | `/api/sales-work/reservations/{id}/release` | Owner/accountant; `{reason}` (1–500); idempotent per reason |
| POST | `/api/sales-work/reservations/{id}/extend` | Owner/accountant; `{reason, expires_at?}`; replaces or clears the deadline after revalidating under the row lock |

- Holds exact devices or quantity units from an `accepted`/`partially_fulfilled` order at the current (or an explicit selectable) location; never TRANSIT or services. All-or-fail; may cover less than the remainder. `expires_at` is a future RFC3339 instant (no default TTL); the UI enters it as shop wall time.
- Available-to-promise is physical on-hand minus active unexpired holds; expiry uses `clock_timestamp()`. Direct sales, dispatches, supplier returns and negative adjustments respect other orders' holds; dispatch enforces sellable-minus-reserved.
- Own fulfillment consumes its holds atomically (quantity holds split; device holds consume exactly), scoped to the issue location; excess remote holds are released with a system reason. Sale returns never reopen holds.
- Lock order: order row, then location state, then variant/device locks; reservation rows after location state. Cashiers keep cancellation but cannot release. No customer messages are sent.

### Fulfillments (delivery notes)

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/documents/{id}/fulfillments` | Staff; fulfillments of a posted sale |
| POST | `/api/documents/{id}/fulfillments` | Staff; `{idempotency_key, mode: pickup\|delivery\|immediate_service, address?, notes?, lines: [{line_no, quantity}]}` → 201 |
| POST | `/api/fulfillments/{id}/transition` | Staff; `{idempotency_key, expected_version, status, note?}` |
| GET | `/api/fulfillments/{id}/preview` | Staff; read-only preview |

Transitions: pickup `pending → ready → collected`; delivery `pending → ready → out_for_delivery → delivered`; any non-final pickup/delivery state → `cancelled`; immediate service `pending → completed`.

### Purchases and purchase orders

`POST /api/purchases` (owner/accountant):

```json
{
  "idempotency_key": "po-1",
  "period_id": "…",
  "party_id": "…",
  "source": "supplier",
  "memo": "",
  "devices": [{
    "variant_id": "…", "condition": "new", "unit_cost": "2000.00",
    "identifiers": [
      {"identifier_type": "imei", "value": "356938035643809"},
      {"identifier_type": "imei", "value": "356938035643817"}
    ]
  }],
  "accessories": [{"variant_id": "…", "quantity": "2", "unit_cost": "60.00"}],
  "settlements": [{"method": "on_account", "amount": "2120.00"}]
}
```

`source`: `supplier` (party must be a supplier) or `individual` (buyback; on-account requires `is_supplier`). Settlements equal the line total (same methods as sales). Posts devices, identifiers, cost events, inventory GL and AP/cash/card/bank in one transaction; device cost is specific identification. Duplicate accessory `variant_id` is `validation_failed`. Lot-tracked variants require supplier lot facts.

Taking back a known phone: when a device's identifiers match a phone the shop sold, returned to its supplier or wrote off, the purchase reuses that device (same `id` and history) instead of creating one. It sets the new variant, condition, cost and location (the device keeps its first source), keeps the notes, voids any active or expired warranty and adds only identifiers the phone did not have (at most 2 IMEIs; one serial per manufacturer scope). `400 validation_failed` when the phone is still held ("This phone is already in stock (IMEI x).", serial wording when matched by serial), the same number is entered twice ("The IMEI x is entered more than once."), the numbers match different phones or a known phone has no room for a new number (a third IMEI or a second serial of one make: "These numbers belong to different phones: … and …."), two devices in one purchase are the same phone ("These numbers are the same phone: … and …. Enter it once."). A phone that changes while saving is `409 conflict` ("This phone changed while saving. Try again."). Such a purchase cannot be cancelled (`409 conflict`, "This purchase took back a phone the shop had before, so it cannot be cancelled. Return the phone or sell it instead.").

Purchase orders (owner/accountant):

| Method | Route | Request → response |
| --- | --- | --- |
| GET/POST | `/api/purchase-orders` | List; create `{idempotency_key, supplier_id, supplier_reference?, memo?, lines}` → 201 |
| GET | `/api/purchase-orders/page?status=&supplier_id=&search=&sort=&offset=&limit=` | Register page `{rows, has_more, total}`; `status` `draft\|confirmed\|partial\|received\|cancelled`; search words (≤120 characters) all match the order number, supplier or supplier reference; `sort` `<updated\|number\|supplier\|total>_<asc\|desc>`, default and empty `updated_desc`; `offset` 0–100000 (default 0), limit 1–100 (default 50); other values are `400` |
| GET/PUT | `/api/purchase-orders/{id}` | Detail; update `{expected_version, ...}` |
| POST | `/api/purchase-orders/{id}/confirm` | `{expected_version}` |
| POST | `/api/purchase-orders/{id}/cancel` | `{expected_version}` |
| POST | `/api/purchase-orders/{id}/receipts` | `{idempotency_key, expected_version, period_id, memo?, lines, settlements}` → 201 |

Pack lines: `quantity`/`unit_cost` are transaction-unit values; response `quantity`, `received_quantity`, `remaining_quantity` are stock quantities, with immutable `pack_*`, `transaction_quantity` and `transaction_unit_cost`. Receipts take stock-unit quantity; packed value is allocated from remaining immutable line value and the final receipt exhausts cents. Settlement must match the server total. Reversal of a linked receipt is unavailable.

### Returns and trade-ins

| Method | Route | Notes |
| --- | --- | --- |
| POST | `/api/sales/returns/preview` | Staff; `{original_sale_id, devices?, accessories?, services?}` → `{gross, net, allocation_mode}`; no writes |
| POST | `/api/sales/returns` | Staff; posts a sale return (below) |
| POST | `/api/purchases/returns` | Owner/accountant; `{idempotency_key, period_id, original_purchase_id, memo?, devices?, accessories?, settlements}` |
| POST | `/api/trade-ins` | Owner/accountant; nested `purchase` and `sale` (below) |
| GET | `/api/trade-ins?party_id=&status=&date_from=&date_to=&search=&id=&sort=&offset=&limit=` | Owner/accountant; the Trade-ins register, a [register page](#register-pages). Each row is the trade-in offset document `{id, doc_number, transaction_date, posted_at, party_id, party_name, value, purchase, sale, memo, staff_name, status}`; `purchase` and `sale` are `{id, doc_type, doc_number, total, items}` (`items` are the line item names); `memo` is the note staff typed, blank when none was typed (older trade-ins may carry the former automatic "trade-in offset", which the register shows as no note). `status` is `cancelled` when the trade-in, its sale or its purchase was reversed. `search` matches every word against the trade-in, sale and purchase numbers, customer name, note, value and the sale's and purchase's item names, SKUs, serials and IMEIs; `id` matches the trade-in, its sale or its purchase; `sort` keys `date`, `value`, `number`, `party` |
| GET | `/api/trade-ins/{id}` | Owner/accountant; one register row by the trade-in, sale or purchase id; `404` otherwise |
| GET | `/api/documents/{id}/returns` | Staff; every posted return of a sale/purchase origin, newest first (cashiers: sale origins only) |

- Sale returns take lines from the original invoice only, capped by quantity and remaining gross. Returned net is cumulative rounded entitlement minus prior entitlement. On-account settlement cannot exceed remaining open AR (`conflict`); the rest is cash/card refund. Devices go to `return_hold`; inventory/COGS reverse at original line cost. Duplicate IDs are `validation_failed`. Use `GET /api/documents/{id}/returns` for remaining-quantity previews, never a capped register page. `POST /api/sales/returns/preview` runs in a `REPEATABLE READ`, read-only transaction and takes no row lock, so it never stalls a posting. Sales, purchases and returns with more than 1000 lines are `400 validation_failed`.
- A sale return voids the returned devices' active or expired warranties. A sale or purchase return of a phone that the shop later took back is `409 conflict`.
- Purchase returns need devices still `available`; accessories cannot exceed on-hand. Inventory is relieved at current pooled value; supplier settlement stays the original entitlement and the difference posts to `cogs_accessory`. On-account return cannot exceed the open payable.
- Trade-ins: party must be customer and supplier. `purchase` (individual buyback) and `sale` keep separate valuations; `offset_amount` must be covered by on-account AP on the purchase and AR on the sale and posts Dr AP Cr AR. Sale revenue is not netted. The replay key is on the sale; `linked_document_id` points at the purchase.

### Credit notes and balances

Rules (dispositions, lock order, cashier redaction): [payments and credits spec](specs/payments-credits.md). Credit notes need `correction_issue` (owner/accountant).

| Method | Route | Request → response |
| --- | --- | --- |
| POST | `/api/credit-notes` | `{idempotency_key, period_id, original_sale_id, disposition: "reduce_receivable"\|"customer_credit", reason, lines: [{original_line_no, amount}]}` → 200 draft `CreditNoteView` |
| GET | `/api/credit-notes/{id}` | `CreditNoteView` |
| GET | `/api/sales/{sale_id}/credit-notes?before_id=&limit=` | `{rows, next_before_id}`; limit 1–100, default 50 |
| POST | `/api/credit-notes/{id}/issue` | `{idempotency_key, expected_version}` → issued view with `issued_document_id` |
| POST | `/api/credit-notes/{id}/cancel` | `{idempotency_key, expected_version}` → cancelled draft |
| GET | `/api/documents/{id}/balances` | `sales_document_read`; `{business_id, document_id, balances, allocation_detail_availability: "available"\|"partial_for_role"}` |

`CreditNoteView`: `{id, original_sale_id, party_id, period_id, disposition, reason, amount, status, version, issued_document_id, lines: [{original_line_no, amount, original_net_amount, original_snapshot}], refund_status, stock_effect}`. Issuance reduces AR or creates a customer credit liability; it never records a cash refund or moves stock. Cashier balance reads keep only receivable/customer-deposit rows and allocations to documents they may open; other document types are `404`.

### Receipts, payments, deposits and advances

| Method | Route | Role | Posting |
| --- | --- | --- | --- |
| POST | `/api/receipts` | Staff | Dr cash/bank/card, Cr AR; `allocations[].document_id` must be an open receivable of that party; no revenue. Optional `commission_amount` (0125, ≥ 0, zero leaves no line) only when the party is a delivery channel's customer, on or off (`400` otherwise): Dr `channel_commission` (6150 Delivery app commission), and AR is credited the payment plus the commission, which allocations may use |
| POST | `/api/payments` | Owner/accountant | Dr AP, Cr cash/bank/card |
| POST | `/api/deposits` | Staff | Dr cash, Cr customer deposits (liability); optional allocations apply to a receivable |
| POST | `/api/deposits/refunds` | Owner/accountant | Capped at the locked unallocated deposit; allocations equal the refund or auto-apply FIFO; concurrent refunds: one posts, others `conflict` |
| POST | `/api/deposits/applications` | Staff | Pays the customer's open invoices with credit they already hold: open deposits and store credit (credit notes given as customer credit). Body `{period_id, party_id, allocations: [{document_id, amount}], idempotency_key}`; posts today (`transaction_date` and `backdate_reason` are refused). Credit is used oldest first and may split across several deposits; each split posts its own apply document (Dr customer deposits, Cr AR, journal source `deposit_apply`, originating document = the deposit or credit note). Each target must be an open receivable of the same customer (`404` otherwise). Amounts at or below zero, empty or repeated allocations are `400`; more than a target's open amount, a settled target or more than the available credit (the message names how much is available) are `409`. Same locks as deposit refunds. Returns the first apply document; apply documents cannot be cancelled |
| POST | `/api/advances` | Owner/accountant | Supplier advance asset; allocate to payables without double expense |
| POST | `/api/advances/applications` | Owner/accountant | Same body and rules as deposit applications, for a supplier: open advances pay the supplier's open payables (Dr AP, Cr supplier advances, journal source `advance_apply`) |
| POST | `/api/advances/refunds` | Owner/accountant | Same cap, allocation and concurrency rules as deposit refunds |

Money documents cannot use `on_account`. Allocations cannot exceed open amounts (`conflict`).

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/payments?kind=&direction=&method=&party_id=&status=&date_from=&date_to=&search=&id=&sort=&offset=&limit=` | Staff; the Payments register, a [register page](#register-pages) of receipts, supplier payments, deposits, advances and their refunds (internal deposit/advance apply documents are left out). Each row is `{id, doc_type, direction, doc_number, transaction_date, posted_at, party_id, party_name, amount, methods, settlements: [{method, amount, terminal_reference}], memo, staff_name, status, applied_to: [{document_id, doc_type, doc_number, amount}]}`; `direction` is `in` (customer receipt, customer deposit, supplier advance refund) or `out`; `applied_to` lists the documents the payment settled, directly or through a later deposit/advance apply. `kind` is a comma list of those document types; `direction` is `in` or `out`; `method` is a comma list of `cash`, `card_terminal`, `bank_transfer`; `search` matches every word against number, party name, note, terminal reference and amount; `sort` keys `date`, `amount`, `number`, `party`. Cashiers get customer-side kinds only (asking for another kind is `403`) and `applied_to` keeps only documents they may open |
| GET | `/api/payments/{id}` | Staff; one register row; `404` when it is not a payment the caller may see |

### Documents

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/documents?doc_type=` | Legacy list, limit 200 |
| GET | `/api/documents/page?scope=&search=&date_from=&date_to=&oldest_first=&payment_state=&sort=&offset=&limit=` | `{rows: DocumentSummary[], has_more, business_date}` |
| GET | `/api/documents/sales-summary?date_from=&date_to=` | Invoice register cards |
| GET | `/api/documents/page/totals?<page parameters>` | Staff; `{count, total, balance}` over every row the same page query matches (below) |
| GET | `/api/documents/register-counts?search=&date_from=&date_to=` | Staff with `sales_document_read`; invoice register tabs `{all, drafts, sent, overdue, paid, upcoming}` (below) |
| GET | `/api/documents/sales-kpis` | `sales_document_read`; invoice figure strip (below) |
| GET | `/api/documents/{id}` | Full view |
| GET | `/api/documents/{id}/activity` | Sale invoice timeline |
| POST | `/api/documents/{id}/corrections` | Owner only; edits a posted invoice in place (below) → `DocumentView` |
| GET | `/api/documents/{id}/corrections/date-window` | Owner only; the dates the invoice date may move to (below) |

Page: `scope` is `sale`, `sale_return`, `purchases` (supplier purchases plus buybacks), `supplier_purchase`, `customer_purchase` or `purchase_return`; cashiers only sale scopes. Search covers number, recorded customer name (from the issue or latest corrected revision; the live party name only for a document without an issue snapshot), walk-in customers and frozen line identity; inclusive dates use the shop day. Default 50, max 100, offsets from zero; filters and sort apply before paging. `payment_state` is a comma list of `open`, `overdue`, `paid` and `due_soon` (a row matches any listed state), sale-scope only (else `400`); `open` = `unpaid` + `partially_paid`; `due_soon` is an `open` row due within seven shop days of the business date (so it is also `open`). `sort=<date|due|total|customer|number>_<asc|desc>` overrides `oldest_first`; `due` (rows without a due date last) and `total` are sale-scope only (else `400`), `customer` uses the listed customer name, and every order other than date breaks ties newest first.

Page rows also carry, when known, `sent_at` (first time the invoice was emailed or a customer link was made), `view_count` (customer link opens, summed over the invoice's links) and `made_by_name` (who posted it); each is left out when there is nothing to show.

Totals take the page's own parameters (scope, search, dates, `payment_state`, `cp_filter`; `sort`, `offset` and `limit` are ignored) and add up every matching row: `count` is the rows the page would list, including cancelled ones; `total` (invoice totals) and `balance` (`outstanding_amount`) leave cancelled documents out.

Register counts: each tab is the length of the list it shows. `all` is the sale page, `sent` is `payment_state=open` (open and not overdue), `overdue`, `paid`, `upcoming` is `payment_state=due_soon`, all with the same search, dates and `cp_filter`; `drafts` is the caller's open invoice-draft list with the same search (cashiers their own drafts).

Sales KPIs: `{business_date, currency, owed, overdue, due_next_30, collected_month}`. `owed`, `overdue` and `due_next_30` are `{count, amount, series}` of outstanding amounts, following `payment_state`: owed is every open or overdue invoice (the summary's `open` plus `overdue`), `due_next_30` open invoices due within 30 days. `collected_month` is `{amount, prev_amount, change_pct, series}`: money received this month so far, the same days of last month and the percent change (one decimal, `null` when last month had nothing). Collected is money actually received by shop date: payments taken at the sale and customer receipts in cash, card or bank transfer; never on-account amounts, deposits, store credit, trade-ins or a cancelled document. Every `series` is eight weekly points `{period_end, amount, count}`, oldest first, the last ending on `business_date`; owed figures at a past week end are rebuilt from each invoice's receivable less the allocations dated by then, and collected points are the money received in that week. Cancelled and zero-total sales never count.

Every `DocumentSummary` (page, legacy list, party activity) carries live receivable state:

| Field | Meaning |
| --- | --- |
| `outstanding_amount` | Sum of open receivable `open_amount` for a sale (`"0.00"` when settled or never on account); `null` for other types |
| `due_on` | Earliest receivable due date of an on-account sale; otherwise `null` |
| `payment_state` | `paid`, `partially_paid`, `unpaid`, `overdue` or `not_applicable` |
| `reversed` | Cancelled: status `reversed`, or a posted reversal references this document (a cancelled document otherwise stays `posted`) |
| `has_returns` | At least one posted sale return references this sale |

`payment_state` order: non-sale, reversed or zero-total → `not_applicable`; no receivable or fully settled → `paid`; open past `due_on` → `overdue`; open ≥ total → `unpaid`; otherwise `partially_paid`. "Paid" means settled by receipts, deposits, credit notes, returns or trade-in offsets, not proof of cash.

Sales summary (`sales_document_read`): `{business_date, currency (the shop currency), date_from, date_to, open: {count, amount}, overdue: {count, amount}, paid: {count, amount}}`; `amount` is outstanding for open/overdue and invoice totals for paid; reversed and zero-total sales excluded; search not applied.

Detail: lines, `journal_lines`, `source` (journal origin, e.g. `deposit_apply`), `settlements`, `original_on_account`, `tax_status`, `tax_applied`, `transaction_date` (the business date, `YYYY-MM-DD`; screens date the document by it, falling back to the shop-time day of `posted_at`), `transaction_date_source`, `transaction_sequence` and `reversed` (cancelled, the same rule as the register row's `reversed`; screens read it, not `status`, to decide whether a document is cancelled). `original_on_account` is the original posted on-account subledger amount (negative for returns/reversals; `"0.00"` when none); it is not the current open amount. `settlements` omit `on_account`. Each line's `identity` `{recorded_at_posting, product_name, variant_name, sku, imeis, serial, serial_manufacturer_scope, service_name, stock_precision_class?}` is frozen at posting; returns and reversals copy the source snapshot verbatim (`recorded_at_posting=false` means none). Never backfill identity from the current catalog. Contract: [documents spec](specs/documents.md).

Cashiers may list/get only `sale`, `sale_return`, `customer_receipt`, `customer_deposit`, `customer_deposit_refund`, `cash_movement`, `warranty_claim`; other types (and such `doc_type` filters) are `forbidden`. Cashier document JSON (including create responses and replays) has `unit_cost: null` and empty `journal_lines`.

#### Invoice corrections

Invoice corrections (owner decision 18 Oct 2026, migration 0084): `POST /api/documents/{id}/corrections` with `{idempotency_key, expected_snapshot_version, party_id, due_on, invoice_date, customer_reference, customer_notes, reason, current_password}` (or `google_confirmation` instead of the password in a managed business). `idempotency_key` (1–80 characters) is one per attempt and reused on a retry: a repeat with the same key and the same facts returns the current `DocumentView` without a second revision, and the same key with different facts is `409 idempotency_mismatch`; the password or Google confirmation is not part of that comparison. The body is the whole wanted state of the five editable facts, not a patch; `expected_snapshot_version` is the `render_document.snapshot_version` the owner was looking at, and `reason` is 1–500 characters. Owner only (`403` otherwise); a wrong password is `401`; an unknown id or a document that is not a sale is `404`. Any correction, even one that changes only the notes, on an invoice whose accounting period is closed is `409 period_closed`. The invoice must be a posted, sealed sale with no payment, credit or allocation against it and nothing built on it (return, credit note, reversal); otherwise `409 correction_not_allowed` with a readable message, as also for: a walk-in sale given a customer or a customer's invoice made walk-in (each with its own message), a customer change on an invoice from a quote, trade-in, order or credit approval or on one paid when it was sold, and a due-date change on an accepted-quote invoice. A stale `expected_snapshot_version` is `409 version_conflict`; nothing changed, a due date without an on-account balance, before the invoice date or more than 3,650 days later, or an unknown or inactive customer is `400 validation_failed` ("Choose an active customer."). A new customer passes the usual credit check. A different `invoice_date` moves the invoice's document, journals, stock cost events and recorded settlements to that date (source `explicit`), keeps its posting order, and shifts an unchanged due date by the same number of days. A due date sent already shifted by exactly that many days counts the same; in both cases only the due date moves and the payment terms and their source stay. Any other due-date change records the terms as `owner_correction`. After a correction, register rows read the customer name from the latest revision with `party_name_provenance` `owner_correction`. It must lie inside the date window below, else `400 validation_failed` naming the window; an invoice whose date cannot move (refusal below) is `409 correction_not_allowed`. The number, lines, amounts, stock quantities and accounts never change. The response is the updated `DocumentView`; its `render_document` is the new revision. Share links and queued emails are bound to the copy they were made for: after a correction, earlier customer links show "link unavailable" and queued emails are not sent (`document_snapshot_changed`), so the invoice must be shared or sent again. The activity timeline adds a `corrected` event (“Changed customer, due date”, with the reason; cashiers see the event without the reason). The first correction of a sale saved before revisions were numbered is revision 2.

`GET /api/documents/{id}/corrections/date-window` (owner only; sales only, else `404`) returns `{invoice_date, earliest, latest, refusal}`. `earliest`/`latest` are the inclusive range the invoice date may take: no earlier than the record posted just before it, no later than the record posted just after it, inside its open accounting period and not after today (shop zone). When the date cannot move, both are `null` and `refusal` says why in plain words: not posted; from a quote, order or trade-in; paid at the till (cash, card or a till session); customer credit used; a started device warranty; batch stock; a closed period; or saved before invoice dates were recorded. The read takes no locks; the correction rechecks everything under its locks.

#### Activity timelines

`GET /api/documents/{id}/activity` (sale invoices only; others `404`) and `GET /api/sales-work/{id}/activity` (quotes and orders; held carts `404`) return `ActivityEvent[]` oldest first: `{at, kind, label, actor_name?, detail?, document_id?, work_item_id?}`, derived from existing records; an invoice's `posted` event made from a quote carries that quote's `work_item_id`. Requires `sales_document_read`.

| Invoice `kind` | Source |
| --- | --- |
| `draft_created`, `posted` | Consumed draft; posting (detail: total, "from a saved draft", "from quote Q-…") |
| `pdf_generated`, `emailed` | Artifact requests; deliveries with purpose `document` |
| `reminder_sent` | Payment reminders |
| `public_link_created`, `public_link_viewed`, `public_pdf_downloaded`, `public_link_revoked` | Share links and counters |
| `payment_received`, `deposit_applied`, `credit_applied` | Allocations against the receivable; credit used later names and links the deposit or credit note it came from |
| `return_posted`, `credit_note_issued`, `reversed` | Linked returns, credit notes and reversal |

Quote kinds: `created`, `issued`, `sent`, `accepted`, `declined` (staff see recipient and reason), `revised`, `link_shared` ("Shared on WhatsApp" or "Link created"), `link_revoked`, `cancelled`, `converted`, `pdf_generated`. Customer link views are not recorded. No cost, journal, memo or audit payload is returned; `document_id` appears only when the viewer may open it.

### Document artifacts and deliveries

PDF rendering and email delivery for commercial documents: [document delivery spec](specs/document-delivery.md). Supported types: `sale`, `sale_credit_note`, `sale_return`, `supplier_purchase`, `customer_purchase`, `purchase_return`, `customer_receipt`, `customer_deposit`, `customer_deposit_refund`, `supplier_payment`, `supplier_advance`, `supplier_advance_refund` (others `400`). Cashiers reach only `sale`, `sale_return`, `customer_receipt`, `customer_deposit`, `customer_deposit_refund` (others `404`). Responses are `Cache-Control: private, no-store`.

| Method | Route | Request → response |
| --- | --- | --- |
| POST | `/api/documents/{id}/artifacts` | `document_export`; `ArtifactRequest` → 201 `ArtifactView`; no renderer configured `503 document_delivery_unavailable` |
| GET | `/api/documents/{id}/artifacts/{artifact_id}` | `ArtifactView` |
| GET | `/api/documents/{id}/artifacts/{artifact_id}/download` | `application/pdf`, `attachment; filename="document-{artifact_id}.pdf"`, `nosniff` |
| GET | `/api/documents/{id}/deliveries` | `delivery_request`; `DeliveryView[]` |
| POST | `/api/documents/{id}/deliveries` | `{expected_snapshot_version, selection, recipient: {email, display_name?}, idempotency_key}` → 201 queued delivery; `503 delivery_off` before queueing when email delivery is off |
| GET | `/api/documents/{id}/deliveries/{delivery_id}` | `DeliveryView` |
| POST | `/api/documents/{id}/deliveries/{delivery_id}/retry` | `{expected_delivery_version, idempotency_key, reason}` → updated delivery |

- `ArtifactRequest`: `{expected_snapshot_version, selection: {template: "simple"|"detailed", template_version: 1|2, paper: "a4"|"a5"|"thermal"}, idempotency_key}`. The server sets `template_version` from the document: 2 when it froze a look, otherwise 1.
- `ArtifactView`: `{id, document_id, snapshot_version, snapshot_checksum, selection, pdf_checksum, byte_length, created_at}`.
- `DeliveryView`: `{id, document_id, snapshot_version, snapshot_checksum, artifact_id, recipient, version, status, attempts, max_attempts, retry_at, provider_message_id, provider_accepted_at, delivered_confirmed_at, …}`; `status` is `queued`, `rendering`, `ready`, `dispatching`, `provider_accepted`, `delivered_confirmed`, `bounced`, `retry`, `failed`, `uncertain` or `suppressed`.
- Errors: stale snapshot/delivery version `409 version_conflict`; key reuse `409 idempotency_mismatch`; render, storage, transport or integrity failure `503 document_delivery_unavailable`. Requests only queue; a worker sends.

#### Payment reminders

`POST /api/documents/{id}/reminders` `{idempotency_key, recipient_email, message?}` queues one reminder for a posted, unreversed sale with an open receivable → 201 `PaymentReminder` `{id, document_id, delivery_id, recipient_email, outstanding_amount, due_on, message, created_at, created_by_name, delivery_status, replayed}`; exact replay 200 with `replayed: true`. Recipient lower-cased; `message` trimmed, ≤1000 characters, newlines only. Refusals: `409 reminder_not_eligible` (paid, reversed, unposted, no receivable), `409 reminder_too_soon` (same recipient within the last hour), `503 delivery_off` (email delivery is off; nothing queued). `GET /api/documents/{id}/reminders` lists the latest 100. Both need `sales_document_read` and `delivery_request`.

The reminder is a document delivery with purpose `reminder` (invoice PDF at the business default template/paper, frozen plain-text body). Before the provider call the dispatch guard rechecks and suppresses with `invoice_paid`, `reminder_outdated` (outstanding changed) or `document_no_longer_eligible`.

#### Public invoice links

Staff routes (`sales_document_read` + `delivery_request`, all roles):

| Method | Route | Request → response |
| --- | --- | --- |
| POST | `/api/documents/{id}/share-links` | `{idempotency_key, expires_in_days?}` (1–90, default 30) → 201 `InvoiceShareLink` + `url` = `{KHANECT_PUBLIC_APP_URL origin}/i/{business}/{invoice}#token={secret}`, `replayed: false`. The secret is returned once; exact replay 200 with `url: null`. Reversed/non-sale `409 share_link_not_eligible`; missing/invalid public URL `503`. |
| GET | `/api/documents/{id}/share-links` | Latest 100 `{id, document_id, state: active\|expired\|revoked, created_at, expires_at, created_by_name, revoked_at, revoked_by_name, first_viewed_at, last_viewed_at, view_count, last_downloaded_at, download_count}` |
| POST | `/api/documents/{id}/share-links/{link}/revoke` | No body; permanent and idempotent |

The bearer routes are under [Public routes](#public-unauthenticated-routes).

### Devices and warranties

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/devices?imei=&serial=&status=&variant_id=&location_id=&ids=` | Staff; legacy list capped at 200 (callers that need more read `/page` and say when a list stops at their own limit). `location_id` keeps devices in stock there (`available`/`return_hold`); an empty value, one over 128 bytes or one with control characters is `400` "Choose a valid location.". `ids` is comma-separated device IDs, blanks dropped and duplicates kept once, at most 100 (`400` "Look up at most 100 devices at a time."); an empty list or a bad ID is `400` "Choose valid devices." |
| GET | `/api/devices/page?imei=&serial=&status=&variant_id=&location_id=&ids=&cursor=&limit=` | Staff; `{items: DeviceView[], next_cursor}` by device ID; limit 1–100 (default 50); `variant_id` ≤128 bytes; `location_id` and `ids` as on the legacy list. `cp_filter` filters by device custom properties; `cp_sort` is `400`, since the pages follow the device id |
| GET | `/api/devices/{id}` | Staff; includes `warranties[]` (`not_legal_guidance=true`); cashiers get null `acquisition_cost`/`current_cost` |
| PATCH | `/api/devices/{id}` | Owner/accountant (cashiers get `403` before the body is read); `{notes}` only (trimmed, ≤2000 characters); an unknown field or an unreadable body is `400 validation_failed` → `DeviceView`; a change is audited `device.notes_update`. Status, cost and identifiers never change here |
| POST | `/api/devices/{id}/identifier-corrections` | Owner/accountant; `{identifier_id, new_value, manufacturer_scope, reason}`; audited; uniqueness enforced; the same value and scope as stored is `400` "Nothing to correct." |
| POST | `/api/devices/{id}/release-hold` | Owner/accountant; `return_hold` → `available`, no GL |
| POST | `/api/devices/{id}/write-off` | Owner/accountant; `{idempotency_key, period_id, memo?}` (memo ≤500 characters) from `available`/`return_hold`; Dr opex Cr inventory; a device held for an order is `409 conflict` ("This device is reserved for another order.") until the hold is released |
| GET | `/api/device-warranties/page?search=&status=&cursor=&limit=` | Staff; `{items: [{snapshot, device: {id, identifiers}}], next_cursor}`; `status` `none\|active\|expired\|voided`; literal case-insensitive search ≤200 bytes; no costs |
| GET | `/api/device-warranties/{id}` | Staff; one saved warranty in the page row shape `{snapshot, device: {id, identifiers}}`; `404 not_found` when it is not in the business |
| GET/POST | `/api/warranty-policies` | Staff read; owner/accountant create |
| GET/POST | `/api/warranty-claims` | Staff; create `{warranty_id, notes}` (notes ≤4000 characters) → status `open`; a warranty whose `ends_on` is before the shop's today is `400 validation_failed` ("This warranty ended on 3 Nov 2026, so a claim cannot be opened."); legacy list capped at 200 |
| GET | `/api/warranty-claims/page?search=&status=&cursor=&limit=` | Staff; `{items, next_cursor}` newest first with snapshot and identifiers; default 50, max 100 |
| GET/PATCH | `/api/warranty-claims/{id}` | Staff; PATCH `{expected_version?, status?: open\|noted\|closed, notes?}` (notes ≤4000 characters; stale version 409) |

Every `DeviceView` carries its current catalog names: `product_name`, `product_brand`, `product_category` (the product's catalog category, or null), `brand_id` (the product's linked catalog brand, or null), `brand_has_logo`, `variant_name` and `sku`. A closed warranty claim cannot be reopened (409); its notes stay editable.

An active warranty becomes `expired` once its `ends_on` has passed in the shop's time zone (the minute sweep); cancelling or returning the sale sets it to `voided`, and claims already opened stay. Warranties are configurable terms only: not a workshop and not legal guidance. Cursor routes: pass the returned cursor with unchanged filters and reset it when filters change; invalid status, cursor or limit is `400`.

### Cash sessions and card settlement

One open till at a time.

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/api/cash-sessions` | Every open till plus the cashier's own past tills (owner/accountant: shop-wide); counted/expected/variance null until close |
| POST | `/api/cash-sessions` | `{opening_cash, notes?, idempotency_key?}`; operational, no GL. With a key, a replay returns the till this request opened, even after it has closed, instead of the one-open-till refusal; the same key with a different body is `409 idempotency_mismatch` |
| GET | `/api/cash-sessions/{id}` | Cashiers: own tills only (others `404`) |
| GET | `/api/cash-sessions/{id}/reconciliation` | Opening cash, movements, signed cash settlements, expected/count/variance and source documents |
| POST | `/api/cash-sessions/{id}/movements` | `{idempotency_key, period_id, kind: "in"\|"out"\|"tip_payout", amount, memo?}`; `in` (cash brought from the bank) Dr cash Cr bank, `out` (cash taken to the bank) Dr bank Cr cash, with line memos "bring from the bank" and "take to the bank"; `tip_payout` (0123) Dr `tips_payable` Cr cash, memo "tips paid out", at most the tips still owed (`400` "Tips owed to staff are X. Pay out that much or less."; the till lock serialises payouts); any other `kind` is `400` ("Choose Bring from the bank, Take to the bank or Pay out tips."); expenses go through `/api/expenses` |
| POST | `/api/cash-sessions/{id}/close` | `{idempotency_key, period_id, counted_cash, notes?}` |
| GET | `/api/cash-sessions/{id}/z-report` | `{status, report}`: `live` (open till, the shift so far), `final` (frozen at close) or `unavailable` (closed before 0123; `report: null`). Cashiers: own tills only (others `404`). Report below |
| POST | `/api/card-settlements` | Owner/accountant; `{clearing_amount, fee_amount, bank_amount, terminal_reference}` |

- Any staff member may attribute cash settlements to the open till, whoever opened it. Cash posted without `cash_session_id` is attached to the open till on the server; with no open till it stays unattributed. Cashier detail, reconciliation, movements and close are limited to tills they opened.
- Close: expected = opening + ins − outs + session cash settlements (including `purchase_return` and `supplier_advance_refund` inflows), excluding posted reversals of settlements and movements. Non-zero variance posts `cash_variance`; a zero-variance close still requires an open period (`409 period_closed`). Cash-settled documents and movements cannot be reversed after close (`conflict`). Close and reverse lock the session.
- Z report (migration 0123): `{version, session_id, z_number, opened_at, opened_by_user_id, until, closed_by_user_id, sales: {count, items, discounts, service_charge, tips, net_sales, total, average_bill}, order_types: [{order_type, count, total, guests}], payments: [{method, amount}], returns: {count, amount}, cancellations: {count, amount}, cash: {opening, brought_in, taken_out, tips_paid_out, cash_payments, expected, counted, variance}}`. It covers sales posted from the till's opening until its close (or now), shop-wide, by posting time; a backdated sale counts in the shift it was posted in. `net_sales` = items − discounts + service charge (tips are staff money, not sales); `total` adds tips; `average_bill` = total ÷ count, null with no sales. `order_type` is `dine_in`, `takeaway`, `delivery` or `other` (no order facts). Payments are the sales' settlements by method. Returns are valued at the items after discount; a cancellation counts in the shift its reversal was posted. Closing a till freezes the report with the next shop-wide `z_number` (1, 2, 3…) in the same transaction; the frozen row cannot be updated, deleted or truncated, and later cancellations never change it.
- Reconciliation and daily money add `tips_paid_out`, which `expected` subtracts; a tip payout is a source with method `tip_payout`, direction `out`.
- Reconciliation reports card values as a separate `shop_all_posted_history` scope for owner/accountant; cashiers get `card_scope: unavailable_for_role`. Pending counts return `pending`, not zero. It never closes a period or posts.
- Card settlement: `bank + fee = clearing`; allocates against locked inbound `card_terminal` settlements (matched by `terminal_reference`), capped by remaining sources and the card-clearing balance. A blank `terminal_reference` settles every unsettled card payment, oldest first, across terminals; a reference settles only payments recorded with that reference, and each reference can be settled once. Duplicate reference or over-settlement `conflict`. A card refund that would take the card-clearing balance below zero (the card payment was already settled to the bank) is refused with `409 conflict`; refund it as cash or bank transfer. Card-settlement documents cannot be reversed. No PAN, no provider charge.

### Expenses, opening balances and due queue

| Method | Route | Notes |
| --- | --- | --- |
| GET/POST | `/api/expense-categories` | Owner/accountant; names case-insensitively unique, mapped to active manual-posting opex accounts |
| PATCH | `/api/expense-categories/{id}` | Rename, account change or deactivation affects future selection only |
| POST | `/api/expenses` | `{amount, settlements, category_id?, account_id?}`; category supplies the account (a supplied `account_id` must match); category and account snapshotted; control accounts forbidden |
| GET | `/api/expenses?category_id=&method=&status=&date_from=&date_to=&search=&id=&sort=&offset=&limit=` | Owner/accountant; the Expenses register, a [register page](#register-pages). Each row is `{id, doc_number, transaction_date, posted_at, category_id, category_name, account_code, account_name, amount, methods, settlements: [{method, amount, terminal_reference}], memo, staff_name, status}`; category is the snapshot taken at posting (null when none was chosen); the account is the expense line's account. `method` is a comma list of `cash`, `card_terminal`, `bank_transfer`; `search` matches every word against number, note, category, account code and name, terminal reference and amount; `sort` keys `date`, `amount`, `number`, `category` (expenses without a category last) |
| GET | `/api/expenses/{id}` | Owner/accountant; one register row; `404` otherwise |
| POST | `/api/opening-balances` | Extra GL `lines` (card-clearing lines are refused) plus optional devices/accessories; AR/AP/deposit/advance lines need a matching `party_id`; must balance after inventory |
| GET | `/api/due-queue?entry_kind=receivable\|payable` | Staff (cashiers receivables only); positive open amounts with terms/due date and `payment_terms_snapshot_source` (`captured_at_posting`, `accepted_quote_revision`, `invoice_override`, `legacy_unknown`); read-only |

Quantity opening/purchase cannot be reversed after inbound quantity was consumed, including when later negative events exist (`conflict`).

### Reports

Financial reports (owner/accountant), from posted journals only; date filters are inclusive on the business date (`transaction_date`, else the shop-time day of `posted_at`). Every `format=csv` below, and the stock movements CSV, also needs `financial_export` (`403 forbidden` without it). Trial balance, general ledger, P&L, balance sheet and AR/AP run under a 10-second statement limit and answer `503 statement_timeout` past it:

- `GET /api/reports/trial-balance?as_of=&format=csv`
- `GET /api/reports/general-ledger?account_id=&from_date=&to_date=` (at most 2,000 lines). Each line has `transaction_date` (the business date, `YYYY-MM-DD`), `transaction_sequence`, `transaction_date_source`, `posted_at` (UTC instant recorded), `journal_id`, `document_id`, `account_id`, `debit`, `credit` and `memo`. `from_date`/`to_date` and the order use `transaction_date` (legacy journals fall back to the shop-time day of `posted_at`), so screens and exports show `transaction_date`.
- `GET /api/reports/profit-and-loss?from_date=&to_date=&format=csv`
- `GET /api/reports/balance-sheet?as_of=&format=csv` (`current_result` is unclosed P&L so the sheet balances)
- `GET /api/reports/stock-valuation?format=csv` (available, return-hold and in-transit devices at current cost, in-transit rows on the TRANSIT location; accessory quantity/value plus an exact active-pack equivalent when exactly one active pack exists). The CSV names the seeded location "Main shop", as the screens do, while its stored name is still "Current shop"
- `GET /api/reports/ar?format=csv`, `GET /api/reports/ap?format=csv`
- `GET /api/inventory/stock-movements` (filtered, cursor-paged, CSV). `search` (≤120 characters) keeps entries where every word appears in the item name, item code, source document number or the device's IMEI or serial number; the CSV takes the same search. `from_date`/`to_date` are shop business dates (inclusive). `occurred_at` stays a UTC instant in JSON (it is the paging cursor); the CSV prints it in shop time with its offset (`+03:00` in Qatar). Transfer legs carry `event_kind: adjustment` with `location_provenance` `transfer_dispatch`, `transfer_receipt`, `transfer_return` or `transfer_loss`. Each row carries `device_identifiers` (the device's IMEI and serial values joined by " · "; null for quantity stock or a device with none). The CSV's `device` column prints those identifiers, or "Device" for a device with none (never its record id), and `location_name` names the seeded location "Main shop" as the stock valuation CSV does. Each CSV page returns the next cursor in the `x-next-cursor` response header, absent on the last page.

Operational reports (staff, role-filtered): `GET /api/reports/operational/{kind}?from_date=&to_date=&location_id=&entry_kind=&cursor=&limit=&format=` with `kind` `sales`, `purchases`, `returns`, `dues`, `shifts`, `audit`, `stock_age`, `sales_by_item`, `sales_by_section`, `sales_by_hour`, `sales_by_cashier`, `sales_by_channel`, `sales_vs_collected_monthly`, `payment_mix` or `daily_sales_series`.

- Response: `definition`, `availability` (`available`/`empty`/`unavailable`), `unavailable_fields`, applied filters, rows and a continuation cursor.
- Purchases, audit and `sales_by_cashier` are owner/accountant only (`403`). Cashiers get sale returns only, receivable dues only, their own shifts plus the currently open till, and no cost/margin fields.
- `format=csv` exports the full filtered result, rejects a cursor and fails with `conflict` above 5,000 rows.
- Sale net values come from the posted revenue/contra-revenue journal effect allocated across immutable lines (largest remainder); location is the persisted stock-event location. `stock_age` covers serialized devices only.
- Sale net leaves out the service charge and tips. The five `sales_by_*` summaries add the same sale lines up on the server, one row per item (service or variant), section (the line's category snapshot, `No section` without one), shop-time hour of `posted_at` (ordered by hour, others by net sales), staff member who posted the sale or delivery channel frozen on the sale (`No channel` without one). Each row has `id`, `label`, `sales_count`, `gross_sales`, `net_sales`; items add `sku`, `quantity` and `base_unit_symbol`, hours add `hour`, channels add `commission` (net sales × each sale's frozen percent, rounded per line, an expectation rather than the posted expense) and `after_commission`; books roles get `cost` and `margin`, null unless every line in the group has a cost. A summary returns every group at once (no cursor; a cursor is `400`), up to 5,000 groups with `groups_beyond_limit` in `unavailable_fields` past that.

Dashboard figures (no cursor): `sales_vs_collected_monthly` is twelve shop months ending with the month of `to_date` (today when none), rows `{id, month: "YYYY-MM", sales, collected}`; `payment_mix` is money received from `from_date` to `to_date` (this month so far when neither is given) by method, rows `{id, method, amount, share}` (`share` a one-decimal percent); `daily_sales_series` is fourteen shop days ending on `to_date`, rows `{id, date, sales, sales_count}`. Sales are posted sales by shop date, cancelled ones left out; collected uses the Sales KPIs definition.

CSV uses RFC 4180 quoting and prefixes formula-like text (`=`, `+`, `-`, `@`, tab) with `'`. A query that exceeds the statement timeout returns `503 statement_timeout`.

### Inventory: stocktakes, adjustments, transfers, lots, locations, reorder

| Method | Route | Notes |
| --- | --- | --- |
| GET/POST | `/api/stocktakes` | Owner/accountant; drafts never post. The list (newest 100) puts counts not yet posted first, then newest first |
| GET | `/api/stocktakes/{id}` | Owner/accountant; each line carries `device_identifiers[]` (the device's IMEI and serial values; empty for a quantity line) |
| PUT | `/api/stocktakes/{id}/counts` | Owner/accountant |
| POST | `/api/stocktakes/{id}/rebase` | Owner/accountant |
| POST | `/api/stocktakes/{id}/approve` | Owner; `{expected_version, period_id, reason_code, note?, idempotency_key, surplus_costs?}` |
| GET | `/api/inventory/adjustments` | Owner/accountant |
| POST | `/api/inventory/adjustments` | Owner; reason codes `count_correction`, `damage`, `loss`, `found_stock`, `waste`, `staff_meal`, `comp`, `other` (note required). `waste`, `staff_meal` and `comp` take only negative quantities (else `400`) |
| GET/POST | `/api/inventory/transfers` | Owner/accountant; the list (newest 100) puts open transfers (draft, dispatched, partly received) first, then newest first; create `{source_location_id, dest_location_id, note?, idempotency_key?, lines}`. The key is at most 80 characters and belongs to its creator: the same user replaying it gets the original transfer, another user gets `409 conflict`. Only a unique-key collision maps to that conflict; other database errors surface as themselves |
| GET | `/api/inventory/transfers/{id}` | Owner/accountant |
| POST | `/api/inventory/transfers/{id}/cancel` | Owner/accountant; drafts only |
| POST | `/api/inventory/transfers/{id}/dispatch` | Owner/accountant; `{idempotency_key, lines?}`. A device in `return_hold` is refused with `409`; release the hold first |
| POST | `/api/inventory/transfers/{id}/receive` | Owner/accountant; `{idempotency_key, lines?}`; finishes even if the item was made inactive after dispatch (also return and loss) |
| POST | `/api/inventory/transfers/{id}/return` | Owner/accountant; `{idempotency_key, lines?}` |
| POST | `/api/inventory/transfers/{id}/loss` | Owner; `{idempotency_key, period_id, reason_code, note?, lines?}` |
| GET/PUT | `/api/variants/{id}/lot-settings` | Owner/accountant; PUT needs `stock_manage`; `{lot_tracking, expiry_tracking, alert_window_days?}` |
| GET | `/api/variants/{id}/lot-balances` | Owner/accountant; identified lots plus quarantined pools |
| POST | `/api/variants/{id}/lot-attribution` | Owner/accountant with `stock_manage`; `{idempotency_key, location_id, supplier_id, supplier_lot_code, expiry_date?, quantity, reason}` |
| GET | `/api/inventory/lots` | Owner/accountant; Batches & expiry register: one page of identified batches `{rows, has_more, total}` paged like the other registers. Filters `location_id` (batches holding stock there; quantity and status count that location, and batches with none left there are listed only for `status=empty`), `variant_id`, `id`, `status` (`open`, `expiring` within the item's or shop's alert window, `expired` on the shop calendar, `empty` with nothing left), `in_stock=true` (leave out empty batches), `search` (≤120 characters; every word in the item name, SKU, batch number or supplier), `sort` `<expiry\|item\|batch\|quantity\|created>_<asc\|desc>` (default `expiry_asc`, no expiry last). Rows: `id`, `variant_id`, `product_name`, `variant_name`, `sku`, `supplier_id`, `supplier_name`, `supplier_lot_code`, `expiry_date`, `created_at`, `quantity`, `status`, `alert_window_days`, `locations` [`location_id`, `location_code`, `location_name`, `in_transit`, `quantity`] (non-zero balances, transit last) |
| GET/POST | `/api/inventory/locations` | Staff read; owner/accountant with `stock_manage` create |
| PATCH | `/api/inventory/locations/{id}` | Owner/accountant with `stock_manage` |
| GET | `/api/reorder-planning` | Owner/accountant; suggestions |
| PUT/DELETE | `/api/reorder-policies/{variant_id}` | Owner/accountant; per-variant policy |

- Stocktake approval and posting are atomic in an open period; stale snapshots need rebase plus recount. Shortages debit `inventory_loss` (6200), surpluses credit `inventory_gain` (4200). Quantity surpluses use the current average or an owner-supplied cost when no pool exists; unknown serialized surplus is rejected. Zero-variance approval records an audited approval only. Posted `inventory_adjustment` documents have no generic reversal.
- Transfers: drafts between two active non-transit locations move nothing. Dispatch moves the full draft to `TRANSIT` at carried value; receive/return move partial quantities out of transit (final leg exhausts cents). Legs post stock events only, no journal. Loss posts the dedicated loss account. Received legs are final. In-transit stock cannot be sold, reserved or attributed to lots. `TRANSIT` cannot be selected, set current or deactivated; locations with stock or devices cannot be deactivated.
- Lots (quantity variants, opt-in): expiry tracking requires lot tracking; cannot disable while identified or quarantined balances exist. Lot-tracked intake requires `supplier_lot_code` (and `expiry_date` when expiry-tracked). Sales and dispatches consume sellable stock FEFO; expired or quarantined stock is never sold. Attribution replays the original lot on the same key and conflicts on a changed payload; it never changes aggregate stock or value. Costing stays per-(location, variant) moving average.

### Reversal

`POST /api/documents/{id}/reverse` `{idempotency_key, period_id}` (owner/accountant).

- The original document and journal stay immutable; a new `reversal` document flips the journal and sets `reversal_of_journal_id`.
- Rejected when: already reversed; period closed; allocations exist; dependent returns/receipts/payments exist; purchase devices no longer `available` or moved by a later event; sale devices no longer `sold` or taken back by a later purchase; a purchase that took back a phone the shop had before; subledger partially settled; card settlement; or the type requires a return/refund instead (including `sale_return`, `purchase_return`, `trade_in_offset`); or the document was generated by applying a deposit or advance to a bill (`409 conflict`; the document view's `source` is `deposit_apply` or `advance_apply`). Accessory inbound reversal is rejected after any later negative quantity event.
- Cancelling a sale voids its devices' active or expired warranties; claims stay.
- Allowed examples: unallocated cash expense, unallocated receipt, unused purchase (devices available, no payments).

## Public (unauthenticated) routes

### Probes

`GET /api/health`, `GET /api/ready`, `GET /api/openapi.json` (see [Probes](#probes)).

### Account lifecycle (pre-auth)

No session and no CSRF, but `Origin` must be allowed. Responses are generic on account existence; cooldowns stay silent. Misconfigured lifecycle mail returns `503 database_unavailable` ("Email sending is not set up yet."). Rules: [platform spec](specs/platform.md).

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/auth/lifecycle-status` | `{registration_enabled, email_configured, signup_open, google_sign_in, google_signup_open}`. `google_sign_in`: Google is configured; `google_signup_open`: registration is on and Google is configured (email delivery not needed). Both sign-up flags also need the Console's matching [sign-up switch](#console) on |
| POST | `/api/auth/signup` | `{email, password}` → 202 `{accepted: true}` (never claims creation or delivery). `password` follows the new-password rules (15–256 characters); it stays unusable until the email is confirmed. The shop name and the person's name come later, in setup. A domain the Console blocks is `422 email_domain_blocked`; sign-up closed in the Console answers as when sign-up mail is off |
| POST | `/api/auth/signup/resend` | `{email}` → 202 `{accepted: true}` |
| POST | `/api/auth/setup/approve` | `{token, password}` → 200 `{approved, ready, signed_in}`; `password` must be the one chosen at signup (`400 password_mismatch` otherwise, link kept); wrong tries are throttled per link (`429 rate_limited`, see [login throttle](#authentication-cookies-and-csrf)) and a busy password checker is `503 pool_saturated`. Consumes the setup capability, confirms the email, provisions the business (named `Khanect shop` until setup) and its first admin, and when the business is ready sets the session and CSRF cookies (`signed_in: true`). If the session cannot be issued after setup has committed, the response is still 200 with `signed_in: false` and the person signs in normally |
| POST | `/api/auth/password/forgot` | `{email}` → 202 `{accepted: true}` |
| POST | `/api/auth/password/reset` | `{token, new_password}` → 200 `{reset: true}`; revokes all sessions and outstanding capabilities; no auto-login |
| POST | `/api/auth/email-change/confirm` | Public per-IP throttle; `{token}` from the link the Console sent to the new address (valid 24 hours) → 200 `{confirmed}`. The new address becomes the person's email and every session ends; they sign in again with it. Unknown, used or expired link `401`; an address another account uses `409 conflict` |
| POST | `/api/auth/caps/inspect` | `{token}` → `{purpose, status, expires_at, email_masked, business_name, password_chosen}`; `password_chosen` is true for a setup link whose signup stored a password (enter it, rather than choose one). Shares the public per-IP throttle (`429 rate_limited`) and spends nothing, so a link can be opened again |
| POST | `/api/auth/invitations/inspect` | `{token}` → purpose, status, masked email, business name, role, job, expiry, `password_ready` (kept for older clients), `sign_in_methods: {password, google}` |
| POST | `/api/auth/invitations/accept` | `{token, current_password?, new_password?, display_name?}` → `{accepted: true, signed_out: true}`; no automatic login. A Google-only recipient gets `409 conflict` (accept with Google instead) |
| POST | `/api/auth/google/start` | `{purpose: "sign_in"\|"sign_up"\|"invite", business_name?, invite_token?}` → 200 `{authorization_url}` + `khanect_oauth` cookie; the page navigates there. `sign_up` takes an optional `business_name` (shop-name rules; empty means `Khanect shop`, named in setup) and needs open Google signup (`403 signup_closed` otherwise); `invite` needs a valid invitation token (`401` otherwise) and hints the invited email to Google. Not configured `503 google_unavailable` |
| GET | `/api/auth/google/callback` | Google returns here with `code` and `state`. Always `303` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, never an error body. Sign in, sign up and invite success set the session cookies; sign-in goes to `/choose-shop` (pick a shop when the person has several; otherwise it opens the only one or the first-password step), sign up and invite to `/`. Failures return to `/login`, `/signup` or `/invite` (link and confirm: `/auth/google/done`) with `?google=` one of `cancelled`, `expired`, `no_account`, `signup_closed`, `email_mismatch`, `link_required`, `already_linked`, `email_blocked` (a Google email whose domain the Console blocks), `shop_suspended` (the person's only shop is paused or closed), `unavailable`. Link and confirm success go to `/auth/google/done?result=linked` or `?result=confirmed`; link and confirm results also carry `&window=` from the start response |

Tokens travel in POST bodies, never query strings; clients clear URL fragments after reading them. Invitation acceptance binds recipient identity, business, role and versions; existing password-ready recipients prove their current password; acceptance adds membership only. Accepting with Google needs the Google email to equal the invited email and signs the person in ([platform spec](specs/platform.md#sign-in-with-google)).

### Customer quote links

Bearer routes outside the staff Origin check: exactly one `Authorization: Bearer {secret}`, no cookie, no CSRF. Commands ≤16 KiB. Every response, including errors, carries `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`. Unusable links return a uniform `404 quote_link_unavailable`. Rules: [quotes spec](specs/quotes.md).

| Method | Route | Request → response |
| --- | --- | --- |
| GET | `/api/public/businesses/{business}/quotes/{id}` | `CustomerQuoteView` `{render_document, render_document_sha256, quote_id, revision_id, revision_number, version, snapshot_hash, state, expires_at, recipient_email, snapshot, consent_version, consent_text, non_reserving, location, declined_at?}` (reason never echoed; `location` is the shop's `{country_code, time_zone, base_currency, money_scale}` for showing amounts and dates) |
| POST | `/api/public/businesses/{business}/quotes/{id}/approve` | Approve-scope link; `{idempotency_key, expected_version, revision_id, snapshot_hash, recipient_email, signer_name, consent: true, consent_version}` → `QuoteApprovalReceipt` |
| POST | `/api/public/businesses/{business}/quotes/{id}/decline` | Approve-scope link; `{idempotency_key, expected_version, revision_id, snapshot_hash, recipient_email, reason?}` (≤1000 characters) → `{decline_id, business_id, quote_id, revision_id, snapshot_hash, version, declined_at}`; the work item stays `issued` |
| GET | `/api/public/businesses/{business}/quotes/{id}/logo` | Logo frozen in the bound revision, raster `Content-Type`; 404 when none |

### Customer invoice links

Same bearer, header and outside-Origin rules; requests ≤4 KiB. Unknown, malformed, duplicate, expired, revoked, other-business or other-invoice tokens and invoices reversed after link creation all return `404 invoice_link_unavailable`. Expiry and revocation are rechecked on the database clock after the invoice lock.

| Method | Route | Response |
| --- | --- | --- |
| GET | `/api/public/businesses/{business}/invoices/{id}` | `{business_id, invoice_id, document_number, render_document, render_document_sha256, payment_state, outstanding_amount, due_on, business_date, currency, location, link_expires_at, pdf: {template, paper}}`; frozen snapshot, live payment fields, `location` as on the quote link; increments the view counter |
| GET | `/api/public/businesses/{business}/invoices/{id}/pdf` | Immutable PDF for the default template/paper (`attachment; filename="invoice-{number}.pdf"`), rendered once and reused; `503 document_delivery_unavailable` when no renderer and no artifact; increments the download counter |
| GET | `/api/public/businesses/{business}/invoices/{id}/logo` | Logo frozen in the bound snapshot (by asset ID and SHA-256), `ETag`, `Content-Security-Policy: default-src 'none'; sandbox`; counters unchanged; plain `404 not_found` when the invoice froze no logo |

## Not authorized

Payment-provider charging. PAN storage (standalone terminal payments store `terminal_reference` only). Offline mode. Multi-shop chains. Payroll, FX, tax filing. Guessed tax rules for any country. Automatic retrospective recosting, and transaction dates before existing financial or stock activity. See [policies](policies.md).

## Local bootstrap

CLI `khanect-bootstrap` with `KHANECT_BOOTSTRAP_USERNAME` and `KHANECT_BOOTSTRAP_PASSWORD` creates the first legacy owner and fails if any user exists. `BIND_ADDR` must be a loopback address; wildcard and LAN binds are rejected at startup. Setup steps: [Development](development.md).

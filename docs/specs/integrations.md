# Integrations: API keys, connected apps, webhooks and assistants

Governs: how other applications reach a shop's records and how a shop tells them that something happened: who may set this up, access, keys, client ID and secret, the public API, outgoing and incoming webhooks, the assistant address (MCP), limits, what leaves and what stays.
Implemented in: `backend/src/integrations/`, `backend/src/http/integrations.rs` (Settings), `backend/src/integrations/api.rs` (outside apps), control migration 0028, business migration 0138; `frontend/src/features/integrations/`.
Related: [platform](platform.md), [api](../api.md), [policies](../policies.md), [development: environment variables](../development.md#environment-variables), [operations](../operations.md)

## Rules

- The owner alone (role `owner`) sees and changes integrations. Creating a key, app, webhook or incoming address, showing a new secret and widening access need the current password or a Google confirmation ([step-up](platform.md#roles-and-capabilities)). Renaming, turning off and removing do not: stopping access is always one step.
- An outside app belongs to one shop. It is never a person: it cannot sign in, holds no job and takes no seat. A staff cookie never opens the public API and a key never opens a staff route.
- **Outside apps read, and may add or edit customers. Nothing else.** They never post a sale, payment, purchase, stock change or journal, and never message a customer. Assistants only read.
- Real names, phones and amounts leave only through what the owner connected, limited to the access they chose. The rule that replaces names with codes ([ai](ai.md)) is for Kawave's own AI answers and does not change.
- Cost, profit, credit limits and staff names are never in a public record, except bill costs under `purchases.read`.
- A key, app, webhook and incoming address stop with the shop: a suspended shop, one waiting for access or one that is not ready is refused and its deliveries wait; closing a shop deletes them all. During maintenance reads work and writes answer `503 maintenance`.

## Access

| Access | Opens |
| --- | --- |
| `sales.read` | Sales, quotes, sales totals |
| `stock.read` | Items, prices, units in stock, low stock |
| `customers.read` | Customers and what they owe |
| `customers.write` | Add and edit customers (includes reading them) |
| `payments.read` | Money received and paid |
| `purchases.read` | Bills and suppliers, with costs |
| `webhooks.manage` | Subscribe and unsubscribe an address through the API, only to events the app can already read |
| `incoming.read` | What arrived at the shop's incoming addresses |

Default is none. A route or event names the one access it needs; one without a name does not exist (tested).

## Credentials

| What | Looks like | Kept as |
| --- | --- | --- |
| API key | `kwv_key_` + 38 letters and digits | SHA-256 |
| Client ID | `kwv_app_` + letters and digits | plain, not secret |
| Client secret | `kwv_secret_` + 38 | SHA-256 |
| Access token, refresh token, code | `kwv_at_`, `kwv_rt_`, `kwv_ac_` + 38 | SHA-256 |
| Webhook signing secret | `whsec_` + base64 of 32 bytes | sealed (AES-256-GCM) |
| Header values sent to a receiver | any | sealed |

- The last 6 characters of each `kwv_` secret are a checksum, so a typing mistake is refused without a database read.
- A secret is shown once. The page then shows its last four characters, who made it, when, and when it was last used (kept to the nearest few minutes).
- A new secret replaces the old one at once, or after 24 hours when the owner chooses to keep both working. Removing stops it at once.
- Sealed under `KHANECT_INTEGRATIONS_SEAL_KEY`, bound to the shop and the record. Without that variable new webhooks and signing secrets are refused with `integration_not_ready`; keys and apps still work.
- All rows are in `kawave_control`, so a shop's own export never holds them.

## Public API, version 1

- Base `/api/v1`. Send `Authorization: Bearer <key>`; `X-API-Key: <key>` and Basic with the key as the user name also work. Never in the address.
- `401 unauthenticated` for a missing, wrong, expired or removed key (`WWW-Authenticate: Bearer`), `403 insufficient_access` naming the access needed, `429 rate_limited` with `Retry-After`. A bad value is `400`. Errors use the [shared envelope](platform.md). More than 30 refused keys a minute from one network address (IPv6 by /64) answer `429` instead of `401`; a right key is never refused for a neighbour's wrong ones.
- 300 requests a minute for each key or app. Lists take `limit` (1–100, default 50) and `cursor`; the answer is `{data, next_cursor, next_url}`, the last two null on the last page. A cursor is a place in the list, not a saved copy of it: when a record is added or archived between two pages, one can come twice or be passed over. Treat cursors as opaque.
- Money and quantities are decimal strings. Dates are the shop's own days. Times are UTC.

| Route | Access |
| --- | --- |
| `GET /me` | any |
| `GET /sales`, `GET /sales/{id}`, `GET /sales/summary` | `sales.read` |
| `GET /quotes/{id}` | `sales.read` |
| `GET /items`, `GET /items/{id}`, `GET /items/low-stock` | `stock.read` |
| `GET /customers`, `GET /customers/{id}` | `customers.read` |
| `POST /customers`, `PATCH /customers/{id}` | `customers.write` |
| `GET /payments`, `GET /payments/{id}` | `payments.read` |
| `GET /purchases`, `GET /purchases/{id}`, `GET /suppliers` | `purchases.read` |
| `GET /webhooks`, `POST /webhooks`, `DELETE /webhooks/{id}`, `GET /webhooks/samples/{type}` | `webhooks.manage` |
| `GET /incoming`, `GET /incoming/{id}` | `incoming.read` |
| `GET /openapi.json` | none |

- `POST /customers` takes an `Idempotency-Key` header (1–80 characters): the same key and body answer with the same customer, a different body with `409 idempotency_mismatch`. Kept 7 days.
- A customer an app added or edited shows that app's name in the change log.

## Client ID and secret (OAuth 2)

- For apps that ask for a client ID and secret. The owner names the app, chooses its access and, for apps that sign in through the browser, its return addresses: exact match, https, or `http` on this computer, where any port matches. Every app has a secret; apps cannot register themselves.
- `POST /api/oauth/token` with `client_credentials`: the app acts with the access chosen for it, or less when it asks for less. Client ID and secret by Basic header or in the form. Access tokens last 1 hour; no refresh token.
- `authorization_code`: the app sends the owner to `/connect`, which names the app, the shop, the access and where it goes back to; Allow and Cancel both return there. An app asking for more than the owner chose gets only what was chosen. Codes last 5 minutes and work once; a second use ends what the first gave. PKCE (S256) is checked when sent.
- `refresh_token`: works for 60 days from its last use and stays the same (it needs the client secret each time).
- Someone signed out on `/connect` signs in first and comes back to it, once, within 15 minutes.
- `POST /api/oauth/revoke` always answers 200 for a known app. A new secret with no overlap, less access and removal end what was given.
- Discovery: `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource/api/mcp`, only with `KHANECT_INTEGRATIONS_DISCOVERY=on`, because these two addresses are outside `/api` and need the [web server route](../operations.md#connected-apps). Without it apps that take typed addresses still connect, and `/api/mcp` answers a missing key with a plain `Bearer`. All addresses come from `KHANECT_PUBLIC_APP_URL`.

## Outgoing webhooks

- Signed as [Standard Webhooks](https://www.standardwebhooks.com) 1.0: `webhook-id`, `webhook-timestamp`, `webhook-signature` (`v1`). The signing secret is shown once. While a new secret replaces the old one, both sign.
- Body: `{id, type, version, timestamp, test, app_id, shop: {id, name}, data}`, one object. `data` is the same record the API returns, `test` marks a try from Settings, and `app_id` names the connected app that caused it, so it can skip its own changes.
- An address may also be sent up to 5 fixed headers, for receivers that check a key, a bearer token, or a user name and password. A shop has at most 30 addresses.

| Event | Access | When |
| --- | --- | --- |
| `sale.created`, `sale.cancelled`, `sale.returned` | `sales.read` | A sale is saved, cancelled or returned |
| `quote.issued`, `quote.approved`, `quote.declined` | `sales.read` | A quote version is issued or answered |
| `payment.received`, `payment.cancelled` | `payments.read` | A receipt or deposit is saved or cancelled |
| `purchase.created`, `purchase.cancelled` | `purchases.read` | A bill is saved or cancelled |
| `customer.created`, `customer.updated` | `customers.read` | A customer is added, edited, archived or restored. Imports send none |
| `item.created`, `item.updated` | `stock.read` | An item is added or edited. A change to its product (name, brand, category, sold out, archived) sends one for each of its items. Renaming the brand or category itself, and imports, send none |

- Taken from the change log by a database trigger in the same transaction, so a saved record is never missed; it holds ids only, can never stop the save, and does nothing for a shop without a matching address.
- The body is written once, from the record as it is seconds after the save, and never changes between tries. Each try is signed afresh.
- At least once, in no fixed order: receivers use `webhook-id` to skip repeats.
- 2xx is success. Redirects are not followed. Tries: at once, then after 5 seconds, 5 and 30 minutes, 2, 5, 10, 14, 20 and 24 hours, with a little spread. `Retry-After` is honoured up to 24 hours. `410` stops the address at once; 5 days of only failures stop it and email the owner.
- An address that is off or stopped gets nothing: what was waiting is dropped, one that was on its way is not tried again, and what happens meanwhile is not sent later. An app that loses its access to a kind of record also loses what still waited for its addresses, and so does one that expires; neither can be sent again by hand.
- At most 12 are sent at once, 4 for a shop and 2 to an address, and shops and their addresses take turns, those that answer before those that have been failing, so a slow receiver or a long queue holds up nobody else.
- The page lists each delivery with its result and offers Send again and Send test. Deliveries and bodies are kept 30 days.
- Address rules, checked when saved and at every connection: `https`, port 443, no user name in the address, a public address after look-up (the address checked is the one connected to), never Kawave itself. Answers are read to 4 KB and time out after 15 seconds. `KHANECT_WEBHOOK_TEST_RECEIVER` allows one loopback address in development.

## Incoming webhooks

- One secret address for each sender, at most 10 a shop: `POST /api/hooks/in/<secret>`, shown once; a new address ends the old one. The owner also picks how the sender proves itself: Standard Webhooks (Resend, Svix), Stripe, a signed body (HMAC-SHA256 in a named header, hex or base64: GitHub, Shopify, WooCommerce, Typeform, Meta), a key in a named header, or the secret address alone.
- The sender's signing secret may be added later, since many show it only after they have the address; until then everything is refused.
- Checked over the exact bytes received, stored, answered `200`, up to 256 KB of text, 120 a minute for each address. A signed time may be 5 minutes off. The same event twice is stored once: by the sender's own id where it signs one, else by the body when that is signed, together with the topic GitHub, Shopify or WooCommerce name beside it.
- What is refused is counted with the last reason (`no_secret`, `no_signature`, `wrong_signature`, `wrong_time`, `not_text`), never stored.
- Greetings are answered: Meta's `hub.challenge` and WooCommerce's unsigned `webhook_id=` try.
- Received events are kept 30 days, at most 1,000 or 20 MB for each address, listed for the owner and at `GET /api/v1/incoming`. They change nothing in the shop by themselves.
- The secret part of the address never reaches the logs.
- `POST /api/hooks/mail` is Kawave's own, for Resend: with `KHANECT_MAIL_WEBHOOK_SECRET` set, it records which document email was delivered or bounced ([document delivery](document-delivery.md)).

## Assistants (MCP)

- `/api/mcp`, Streamable HTTP without sessions, both the 2026-07-28 protocol and the earlier `initialize` ones. The same keys and tokens, the same access, the same limits.
- Tools only read: `get_shop`, `get_sales_summary`, `list_sales`, `get_sale`, `get_quote`, `list_items`, `list_low_stock`, `list_customers`, `get_customer`, `list_payments`, `list_purchases`, `get_purchase`, `list_suppliers`. A tool whose access the key lacks is not listed.
- Nothing adds, edits or messages, not even with `customers.write`; what arrived at incoming addresses is not offered, since a stranger may have written it.
- Assistants that take an address and a key connect today. Those that find their own way to sign in need discovery (above).

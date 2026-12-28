# Business policies and constraints

These are binding approved rules, not a feature wish list or production certification. Engineering choices must preserve them. Ask the owner before introducing a new financial, stock, authorization or workflow policy.

## Cross-cutting invariants

- Posted business documents, identity/pricing/discount snapshots, pack versions, stock facts, balances and audit facts are immutable. Repository-document cleanup never authorizes deleting business history.
- Preserve exact decimals, half-away money rounding, current tax behavior, deterministic allocation, atomic posting, open-period checks, idempotency, authorization and audit.
- Shared party, location, variant/device, lot and reservation writes must follow the established lock order. No path bypasses credit, available-to-promise, negative-stock or identity safeguards.
- Ordinary sales and receipts operate at the current shop. Explicit internal-transfer locations do not authorize automatic shop switching or multi-shop tenancy.
- Use the shop's time zone ([Shop location](#shop-location)) at specified input/display boundaries and UTC for persisted instants. Stock-movement date filters, display and CSV use the shop's business date.
- A sale, purchase or return holds at most 1000 lines (`MAX_DOCUMENT_LINES`), the same limit render validation applies, so every sealed document can be rendered and delivered.
- Preserve dark mode, RTL, keyboard access and 390×844 behavior.
- Never use or migrate protected PostgreSQL 5433, load/change `backend/.env` for newer-code testing, or disturb existing services on 5173/8080. Use owned disposable databases and alternate ports. Do not modify Git history/staging without permission.
- Preserve business/session fencing and permission-gated costs. Client-selected business IDs never grant authority; a business switch retires the previous session generation, queries and drafts.
- Reference products (Midday, Twenty, Meteroid and similar) are studied for behaviour only: no copied code, styles, assets or datasets, and no new feature merely because an upstream product has it.
- Implementation, automated tests, independent review, browser acceptance, hardware checks and production approval are distinct claims.

## Shop location

- Each shop has one country (ISO 3166-1 alpha-2), one of that country's IANA time zones and one book currency (ISO 4217) with that currency's minor units (QAR 2, INR 2, KWD 3, JPY 0). The country list (`backend/src/countries.json`, shared with the frontend) is the only source of countries, zones and currencies.
- The currency always follows the country; a country with one zone gets it, and the owner picks one when the country has several.
- Existing shops and new shops start as Qatar, `Asia/Qatar`, QAR at 2 decimals.
- Country, time zone and currency are fixed after the first posting: any journal, posted document, stock cost event, recorded settlement, nonzero till opening or admitted transaction date. Saving the same values stays allowed. The database enforces it, not only the API.
- One currency per shop: no FX, no foreign-currency documents. Every document carries the shop currency.
- Business dates, report periods, document dates, expiry and promotion times use the shop's zone; persisted instants stay UTC. Money amounts use the currency's minor units everywhere, with half-away rounding.
- Tax stays as today; no per-country tax rules.

## Phone numbers

- One rule for every mobile number the shop saves (customer and supplier mobiles, contact mobiles, extra mobiles, phone properties), on screens and in the API: 7 to 15 digits, at most 32 characters of digits, spaces and `+ - ( ) .`. Blank is allowed.
- Calling codes come from the country list. The picker lists every country with its code, the shop's country first; a number typed without a code belongs to the shop's country.
- The API stores a number in international form, `+97455551234`: a number written with `+` or `00` keeps its code, a bare local number (7 to 10 digits once one leading 0 is dropped) takes the shop country's code, and a longer bare one is taken to carry its code. Numbers saved before this rule stay as saved; nothing is backfilled. The shop's own business phone is kept as typed.
- Screens and documents show a stored number spaced, `+974 5555 1234`. Search and matching compare digits only.

## Per-person staff permissions

Owner decision of 12 October 2026:

- Roles keep their defaults. The owner may narrow the listed permissions for one accountant or cashier (price changes, earlier-date posting, sale returns, customer payments and deposit refunds, sending documents, corrections, reversals, purchases and trade-ins, supplier payments and expenses, catalog and pricing writes, stock transfers, counts, locations and lot settings/attribution, customer/supplier edits) as set out in the [platform spec](specs/platform.md#roles-and-capabilities).
- A cashier may change an item's price on a sale or post on an earlier date only when the owner grants it to that cashier. Nothing else can be granted above a role's default.
- Per-person permissions never widen what a person can see: cost, profit, statements and document-kind visibility follow the role. Owners/admins always have every permission.
- An item's reference cost (owner decision, 12 November 2026) is the one cost every role sees, cashiers included. Only the owner sets or changes it. It is a reference for pricing and selling, never posted: journals, stock value and margins use the real purchase cost.
- Every change is owner-only, needs the owner's current password (or a Google confirmation, see the [platform spec](specs/platform.md#sign-in-with-google)), is audited and takes effect on the person's next request. A role change clears the person's adjustments.
- Everything else (credit override, stock adjustments and losses, stocktake approval, party archive, configuration, team management) is unchanged and stays with the roles that hold it today.

## Invoice drafts, presentation and quote decline

Owner decisions of 8 October 2026:

- Invoice drafts are server-saved, non-posting and carry no authority. Owner and accountant see and edit every open draft; a cashier sees and edits only drafts they created. Drafts are discarded, never deleted. Posting fully revalidates the submitted sale and consumes the draft atomically; a failed post leaves it open.
- A direct invoice may carry an optional customer reference (PO) and customer-visible notes. They are frozen into the issued invoice and shown on its PDF. The memo stays internal.
- A customer may decline a pending quote from their link with an optional reason. The decline is immutable evidence; the quote stays sent until staff edit or cancel it. The reason is visible to staff only.

## Cash tills

Only one till may be open per shop. Any staff member may record cash against that open till, whoever opened it; those cash sales count in its expected cash at close. Cash posted without a till is attached to the open till by the server, so it is counted at close and never shows as a phantom overage; with no open till it stays unattributed. Cashiers see the open till and their own past tills, but cannot read another person's till detail or reconciliation, move cash on it, or close it. Owners and accountants keep the shop-wide view and controls.

Home's "Till is closed" alert appears only when the shop has no open till, for every staff role. The Till history report includes the currently open till for cashiers, while closed rows remain limited to tills they opened; the report's date filters and pagination still apply.

## POS held sales

Owner decision D4 of 9 October 2026 (UX simplification program):

- POS held sales (held carts in the API) are server-saved working state without authority. Cashiers access their own; owner/accountant access all. In a shop with tables every seller accesses all (owner decision of 10 December 2026). Hold, edit, resume and discard create no stock, ledger, receivable, settlement or reservation effect. Discard never deletes history. Optional payment-method intent is not payment evidence; PAN is never stored. Posting fully revalidates the submitted sale and consumes the cart atomically once; failure leaves it open. Legacy sales-work carts retain their existing contract.

## Invoices & quotes settings

Owner decisions of 8 October 2026 (round 2):

- Owner and accountant manage the Invoices & quotes settings (defaults, payment details, footer, return policy, receipt option, numbering prefixes, logo); every staff role may read them. Changes are versioned and audited.
- Numbering prefixes apply only to new sale invoices and new quotes. Existing numbers never change, sequences continue across prefix changes and numbers stay unique. Returns, credit notes, receipts, purchases and other documents keep their existing series.
- Payment details, footer, return policy, logo and the Simple-receipt reference/notes option are frozen into each invoice when it is posted and into each quote revision when it is issued. Later settings changes or logo removal never alter an issued document.
- Logos are PNG, JPEG or WebP up to 256 KiB; SVG is not accepted. Logo files are immutable once uploaded; removing the logo only stops it being used for new documents.

## Reminders, public invoice links and register totals

Owner decisions of 8 October 2026 (round 2):

- Register summary cards and the `payment_state` filter use exactly the register payment-state rules. Open means unpaid or partially paid and not yet overdue; overdue and paid are separate; reversed and zero-total sales count nowhere. Open and overdue show outstanding amounts, paid shows invoice totals. Paid means the receivable is settled, not proof of cash.
- Any staff role may send a payment reminder for a posted, unreversed sale invoice that has an open receivable. Each request sends one email with the invoice PDF attached; nothing is scheduled or repeated automatically. At most one reminder per invoice and recipient per hour. The email text is frozen at request time; if the invoice is paid, reversed or its outstanding amount changes before sending, the queued reminder is suppressed rather than sent with a stale amount.
- Any staff role may create a public link for a posted, unreversed sale invoice, valid for 1 to 90 days (default 30). The link shows the frozen issued invoice, its current outstanding amount and payment state, and offers the PDF in the business default style and paper. It never shows the internal memo, costs, journal or settlement detail. Only a hash of the secret is stored, so the link is shown once; a lost link is revoked and replaced. Revocation is permanent. Expired, revoked and reversed-invoice links stop working without revealing why. Views and PDF downloads are counted for the activity timeline.
- Activity timelines are read-only views of existing facts. They show no costs or internal memos, and cashiers get no links to documents they may not open. Cashiers see that an invoice was corrected and what changed, but not the owner's reason.

## Invoice payment terms and line discounts

Owner decisions of 8 October 2026 (round 2, lane R2-BC):

- **Payment terms / due date override.** Any staff role may set either payment terms in days (0–3650) or an explicit due date (from the invoice's business date up to 3650 days later) on a direct customer invoice, overriding the customer's effective terms for that invoice only. It matters for on-account receivables but is allowed and frozen on any customer invoice. Walk-in sales and accepted-order fulfillment (whose accepted offer already carries terms) reject it. The receivable records provenance `invoice_override`; the override, its actor and the customer's effective terms it replaced are immutable and audited. Without an override, terms and frozen documents are unchanged.
- **Per-line discounts.** Any staff role may give a discount on a direct invoice line (device, accessory or service) as an amount, or as a percent the server converts with half-away rounding at 2 decimals. It must be greater than zero and at most the line amount; no reason is required, but the actor and every discounted line are audited. A cashier still cannot change a saved unit price unless the owner has granted them price changes: the line discount is separate.
- **Never stack with promotions.** Any line discount replaces automatic promotions for the whole invoice: promotions are not evaluated and no promotion review is required. A document manual discount may be combined with line discounts and is then allocated over the amounts left after line discounts. Without line discounts, the existing manual-discount rules below are unchanged (a manual discount that replaces a promotion still needs owner/accountant and a reason).
- **Accounting.** Line discounts post like the manual discount: revenue at gross, the total of all discounts debited to contra-revenue discounts, so net revenue is gross minus discounts. Cost of sales and stock are unaffected. Each line's frozen net entitlement includes its discount, so returns and credit notes refund at most the discounted net.

## Owner invoice corrections

Owner decision of 18 October 2026:

- Only the owner (the main admin) may edit a posted sale invoice in place, and only after confirming their current password (or Google). No per-person permission grants it.
- Editable: the customer, the due date (on-account invoices), the invoice date, the customer reference and the notes. The number, lines, amounts, tax, stock quantities and accounts never change.
- Only while the invoice is untouched: nothing paid, credited or allocated against it, and no return, credit note or reversal. A walk-in sale stays walk-in; an invoice from a quote, trade-in, order or credit approval keeps its customer, and an accepted quote's terms keep their due date. A new customer passes the usual credit check.
- Every edit needs a reason and is recorded: who, when, why, and the facts before and after. The original sealed copy stays on record; new PDFs and the invoice page show the newest copy. Customer links shared and emails queued before the edit stop working, so share or send the invoice again.
- Invoice date (owner decision, 18 October 2026): the invoice keeps its place in the posting order, so its date may move only between the records posted just before and just after it, inside its open accounting period and not into the future. Its journals, stock cost and settlements move with it, and a due date the owner left alone keeps the same payment terms. The date stays fixed on an invoice from a quote, order or trade-in, one paid at the till, one that used customer credit, started a device warranty or sold batch stock, and one saved before invoice dates were recorded.

## Credit

- Exposure is positive posted open customer AR plus proposed new on-account amount. Never net supplier AP.
- Exclude accepted orders, reservations and unapplied deposits. Deposits reduce exposure only when allocated.
- Enforce at every invoice-posting path, including nested/shared sale paths; not at order acceptance.
- Customer-specific optional limit overrides optional group limit. Both absent means unlimited; explicit zero means no new credit.
- Breaches hard-block. Only owner can authorize a reasoned, audited per-transaction override.
- Accountant may maintain limits. Owner/accountant may view controls; cashier receives denial/available-credit information without accounting-cost disclosure.
- Overdue AR warns but does not add a hard block.
- Serialize exposure-increasing transactions so concurrent invoices cannot bypass limits. Never rewrite existing balances.

## Promotions and discount entitlement

- Percentage and fixed-amount (`fixed_qar`, in the shop currency) rules support explicit item/category/customer-group eligibility sets. Unrestricted rules apply to all relevant customers/items.
- One winning promotion per line: priority, then stable ID tie-break. No stacking.
- Owner/accountant configure rules; cashier price-override authority does not expand beyond what the owner grants per person.
- Automatic promotions cannot coexist with manual document discounts. Owner/accountant may explicitly replace promotions with a manual discount and mandatory reason; cashier cannot. This follows the person's effective `price_override` permission: a cashier granted price changes may, an accountant whose price changes are turned off may not. Preserve standalone manual-discount permissions.
- Any staff per-line discount replaces automatic promotions for the whole invoice (round 2 decision above); promotions are then not evaluated.
- Allocate new-document discounts proportionally over eligible gross lines using deterministic largest remainder; stable line order breaks cent ties.
- A winning fixed-amount promotion applies once per document, clamps to the aggregate gross of only the lines it wins, then allocates across those lines. Percentage promotions remain line-based.
- Snapshot each line's net entitlement. Partial fulfillment/returns allocate remaining entitlement by remaining stock quantity; final movement exhausts residual cents.
- Legacy posted documents retain their cumulative document-return entitlement algorithm. Do not retroactively replace it.
- Accepted orders freeze prices and discounts; fulfillment does not rerun current promotions.
- Promotion times use the shop's time zone for input and UTC persistence; start inclusive, end exclusive.

**Excluded:** buy-X-get-Y, coupons, bundles and minimum-spend rules.

## Units, packs and valuation

- Preserve exact base-unit precision, exact conversion and immutable pack versions/snapshots. Superseded versions remain valid through frozen document/order identity.
- Device costing uses specific identification. Quantity inventory uses approved per-(location, variant) moving weighted average.
- Full depletion removes remaining pool cents. No historical recosting.
- Physical lot/FEFO tracking does not replace financial costing.
- Pack effective dates and workflow-specific pack allowlists are not authorized.
- A unit in use may be renamed (name or symbol) but not turned off. A rename never converts quantities: recorded lines keep their frozen symbol and current stock reads in the new one.

## Made-to-order items

- Owner decision D1 (2 Dec 2026): an item counted by quantity may be made to order, such as a café drink made when it sells. A device never is.
- A made-to-order item holds no stock. It cannot be purchased, received, opened, corrected, moved, counted, held or batch-tracked, and reorder rules leave it out.
- Without a recipe or option ingredients, its sale posts revenue only: no stock event, lot use, cost of sales or inventory line. The line records the item's reference cost as its standard cost for margin reports; that cost never reaches the ledger, and an item without one costs zero.
- Each sale line freezes `made_to_order` in its identity, so its return puts nothing back in stock and reverses no cost, whatever the item's mode is later.
- An item becomes made to order only with no quantity, value, active hold or batch tracking left; its stock history stays. Switching back to counted is allowed unless the item has a recipe.
- A restaurant's or café's new menu items start made to order.

## Recipes

- Café step P5 (3 Dec 2026, under D1 and D3): a made-to-order item may have a recipe of up to 40 counted ingredients kept by quantity, each with the quantity of its own stock unit one unit uses. An option choice may use one such ingredient.
- An ingredient stays counted and kept by quantity while a recipe or choice uses it, and an item with a recipe stays made to order.
- An ingredient counted in whole units takes whole quantities in a recipe; a sale rounds what it needs up to whole units.
- A sale of the item issues the recipe's and chosen options' ingredients as `recipe_use` stock events at moving average cost, expiring batches first, and posts the total as cost of sales against inventory. The line's cost is what posted; the standard cost applies only without a recipe or option ingredients.
- Stock never goes negative: the sale takes the free stock there is (after other orders' holds) and freezes the shortfall on the line. The shortfall is not costed.
- What a line used is frozen on it, so later recipe changes never alter a posted sale. A returned dish refunds money only: no ingredient goes back and no cost is reversed.

## Item options

- Owner decision D3 (2 Dec 2026): a shop may keep option groups (Milk, Size, Extras), each with priced choices and a rule of at least and at most how many to choose, and link them to products. A group with an at-least above zero is required.
- Options apply only to made-to-order items sold by their own unit: never to a device, a pack or a line whose amount is typed over. Purchases carry none.
- The server prices the choices from the menu at posting. The line's unit price includes them, and the line freezes each choice's group, name and price, so later menu changes never alter a posted sale, its receipt or its return.
- The same item may sit on a sale twice only with different options. A return matches the original line by item and its exact set of options.
- Required groups and the at-most rule are checked whenever a line sends options. Sell always asks; the invoice editor, a duplicated invoice and an older held sale carry no options and are not checked.
- Turning a group or a choice off removes it from Sell; a held sale that holds it marks that line for removal, and posted sales keep it.

## Café order facts

- Owner decision D2 (2 Dec 2026): a table-service sale keeps how it was served (dine in, takeaway or delivery), its table and guests, and an order number, frozen on the sale and printed on its receipt. A sale without them prints exactly as before.
- The server gives the order number when the sale posts: 1, 2, 3… for each business date (the sale's transaction date), never reused or changed. With table service an open order takes its number at its first send to the kitchen (on the shop's business date that day) and the sale keeps that number and date; an order paid without being sent gets its number at payment. A number once given is never taken back, even when the order is discarded.
- Items move between open orders while table service is on: to another order or to a new one, which takes its own next number once the kitchen has any of its items. Nothing is posted; each order still becomes one sale. Of a line that splits, what the kitchen has not been sent moves first, and what it has goes along, so it is never made twice nor wrongly stopped. A discount on the whole order, a tip and the guests stay with the first order; joining two orders needs the discount and tip taken off first, and the order left empty closes.
- A table and guests (1 to 99) belong to dine in only. Order facts are refused while table service is off and on a sale that fulfils an accepted quotation.
- Order facts are display only: no ledger, stock or report rule reads them.

## Hotel stays

- Owner decision (11 Dec 2026): a stay is working state and posts nothing. Its bill is an ordinary held sale with the nights as lines of the room type's item; room income, like any sale, is recorded when that bill is completed, not night by night.
- A night counts as billed once its held sale becomes a sale. A stay has at most one open bill; that bill cannot be discarded, its nights cannot be moved to another order, and billing never charges a night twice.
- A room holds one guest on a night. A guest past their leaving date still holds tonight. A stay with billed nights cannot be cancelled; return the sale instead.
- Leaving early, staff choose the nights stayed or all nights booked. Checking out marks the room for cleaning.
- A deposit is an ordinary customer deposit. A night at a price other than the room type's needs the price-change permission to bill.
- No room tax and no passport or identity numbers are kept.

## Tips, service charge and Z reports

- Owner decision D4 (2 Dec 2026): a tip is money owed to staff (Tips owed to staff, a liability), never income; a service charge is its own income line (Service charge income).
- The service charge is the shop's percent (above 0, at most 50; off when unset) of the items after discount. It applies only to a direct sale with an order type, and only to dine in while the shop keeps it dine-in only. The cashier may remove it from a sale; the till only asks for it, and the server works out the amount from the shop's setting, refusing it when the setting is off or the order type does not qualify.
- Net sales, item reports and margins leave out both the tip and the service charge; Home sales leave out tips. Cancelling a sale reverses its tip and service charge with the rest.
- Tips are paid out only as cash from the open till, never more than the tips owed, and one payout at a time. Tips owed may fall below zero when a tipped sale is cancelled after its tip was paid; no payout is allowed until new tips bring it back above zero.
- Closing a till freezes its Z report with the next Z number; a Z report is never changed or deleted. It covers sales posted while the till was open, and a cancellation counts in the shift its reversal was posted.

## Delivery channels

- Café step P6 (3 Dec 2026, approved with the build plan): a delivery app (Talabat, Snoonu, Keeta…) is a customer of the shop. A delivery sale through it is sold to that customer, normally on account; the app's payout is a customer receipt, and the commission it keeps is an expense (6150 Delivery app commission), never a cut of sales. Kawave has no link of its own to these apps; what a shop connects itself ([integrations](specs/integrations.md)) can read sales but never posts one.
- A channel without a customer is the shop's own riders: the customer pays the shop as on any sale.
- A channel belongs to delivery orders only, must be on when the sale posts, and an app's sale must be to its customer. The channel's name and commission percent freeze on the sale when it posts; later changes to the channel touch only later sales.
- A payout may carry the commission the app kept, only from a channel's customer (on or off): the receipt clears the payout plus the commission from what the app owes. A receipt never carries a negative commission.
- Sales by channel works out the expected commission from each sale's frozen percent; the posted expense is what the payouts record, so the two may differ.
- Net sales, item reports and margins are unchanged by channels; a channel's commission is never taken out of sales.

## Internal transfers

- Same-business transfers only; ownership continues in transit. Transit cannot be sold or reserved.
- Drafts are cancellable. Dispatch removes source availability and carries exact source issue value into transit.
- A device in `return_hold` cannot be dispatched: receipt and return would silently restore `available` and clear the hold. Staff release the hold first.
- Transfer legs appear in Stock history labelled by their source (Transfer out, Transfer in, Transfer returned), not as stock corrections.
- Partial receipt adds carried value to destination average. Undelivered remainder may return to source at carried value.
- Received legs cannot be generically cancelled/reversed; use a new reverse-direction transfer.
- Owner/accountant may dispatch/receive. Only owner may approve reasoned transit loss to dedicated inventory-loss expense.
- No negative stock. Locations bearing stock or in-transit inventory cannot be deactivated. An item with stock on hand or in transit cannot be deactivated either; a transfer already dispatched can still be received, returned or written off if the item was deactivated earlier.
- Transit is an explicit inventory location/subpool under existing inventory control accounts. Normal transfer legs create no revenue or automatic P&L; no separate transit-control-account policy is introduced.
- Location selection belongs to transfers; ordinary sales/receipts remain current-shop operations.

## Stock counts and corrections

- No operational stock freeze. Capture expected stock; intervening relevant mutation makes posting stale and requires rebase plus explicit recount confirmation.
- Owner/accountant may create/count. Owner alone approves with mandatory reason. Self-approval is allowed but audited. Cashier has no stock count access.
- Draft/count/preview is nonposting. Approval/posting is atomic in an open period.
- Shortages debit stock-loss expense; surpluses credit inventory-gain income, with corresponding inventory effects.
- Quantity shortages use current pool issue value. Surplus uses current average; without a positive pool, owner supplies documented unit cost.
- Serialized shortages write off known devices. Unknown serialized surplus must use identifier-validated intake; adjustment cannot invent a device.
- Owner may post standalone reasoned adjustments under the same controls.
- Reasons: count correction, damage, loss, found stock, waste, staff meal, comp (given away), other. Other requires a note. Waste, staff meal and comp are for standalone adjustments only and only take stock out; they post as stock loss.
- No negative resulting inventory or duplicate identity. No generic reversal/silent undo.

## Reservations

- Optional explicit owner/accountant Reserve action on accepted orders only. Acceptance itself never reserves.
- Hold exact device IDs or quantity stock at a named source/current location; never services or transit.
- Every request must be fully satisfiable or fail atomically. Staff may request less than remaining demand.
- Available-to-promise is physical available inventory minus active reservations. No backorder promises, priority or overbooking.
- Direct sales, transfers, supplier returns and negative adjustments respect other orders' holds.
- Own fulfillment consumes holds atomically; unreserved fulfillment checks availability. Partial fulfillment leaves only unconsumed remainder held.
- Sale returns do not reopen demand or reservations. Generic reversal of fulfillment-linked sales remains forbidden.
- Owner/accountant may release or extend with mandatory reason.
- Optional staff-entered expiry; **no default TTL**. Persist UTC, display in the shop's time zone.
- Expiry frees availability at the expiry instant even if cleanup is delayed. Inventory access and periodic job perform idempotent expiry auditing/cleanup.
- Eligible order cancellation atomically releases only that order's holds. Cashier cancellation authority does not grant general release authority.
- No customer messages.

## Batches, expiry and quarantine

- Opt-in for quantity variants only. Enabled variants require supplier lot identifier on intake; expiry is mandatory only when expiry tracking is enabled.
- Existing stock remains legacy-unattributed. Never fabricate lots or dates.
- Legacy attribution requires audited provenance/count facts and does not change aggregate stock or value.
- Combine balances only for identical variant, supplier, lot and expiry. Moves/splits preserve identity; never merge different lots.
- FEFO selects earliest expiry first, known no-expiry lots last.
- Legacy-unattributed stock on newly expiry-tracked variants is quarantined until attributed.
- Expired stock cannot be sold; **no override**. Expiry date remains sellable through that date's end-of-day in the shop's time zone.
- Expired returns enter quarantine, not automatic write-off. Device/service paths are unaffected.
- Return identity derives from original issue identity; unidentified/ambiguous physical returns enter quarantine pending identification.
- Shortages reduce explicitly identified lot balances. Tracked surplus needs real lot facts.
- Expiry warning window defaults to 30 days, configurable by owner/accountant.

## Devices and warranties

Owner-approved fixes of 3 November 2026:

- A warranty runs through its end date in the shop's time zone. The minute sweep marks active warranties whose end date has passed as `expired`; a claim on a warranty that has ended is refused even before the sweep runs.
- With warranties turned off in Settings › Features, a sold device gets no warranty. Warranties already given keep running, and claims on them still open.
- Cancelling or returning a sale voids its warranties (active or expired). Claims already opened stay on record.
- A phone the shop sold, returned to its supplier or wrote off may be bought or taken in again. It keeps its device record and history: the new intake updates its model, condition, cost and location, adds identifiers it did not have (at most 2 IMEIs and one serial per maker) and voids any warranty still running. Notes are kept.
- Every identifier entered for one phone must point at the same known phone, or at none. A phone already in stock cannot be taken in again, and one IMEI cannot appear twice in the same purchase.
- A purchase that took back a phone the shop had before cannot be cancelled; the phone is returned to the supplier or sold instead. When every earlier document that had the phone was cancelled, the shop never had it, so the new purchase cancels like any other. An earlier sale or return of that phone cannot be cancelled or returned after it came back.
- Opening-balance device intake does not reuse earlier device records yet.

## Cancelled sales and invoices

Owner-approved fixes of 3 November 2026:

- A cancelled sale counts nowhere: Home "Sales today", register totals and the weekly staff email leave it out. The weekly email also leaves out cancelled customer payments and deposits.
- A cancelled invoice cannot get a credit note, including from a draft saved before the cancellation.

## Accounting periods

Owner-approved fix of 3 November 2026:

- The next accounting period opens by itself once today is within 30 days of the latest period's end. A period of 28 to 31 days is followed by the next month; any other length is followed by 12 months. The new period starts the day after the latest one ends, so periods never overlap or leave gaps.
- The sweep catches up at most 5 periods per run, takes the period-create lock and audits each as `period.open_next`. A calendar year is named by its year ("2027"), any other period by its dates.
- Closing and reopening periods stay manual.

## Staff names

- Records show a staff member's profile name, then their sign-in email when the profile has no name. Internal account names such as `managed-<id>` are never shown.

## Product and release exclusions

- No payment-provider charging or PAN storage. Standalone terminal references are bookkeeping only. A shop pays Kawave for AI outside the app, and an operator records the payment in the Console ([AI](specs/ai.md)).
- Agents look things up and answer. They never post, change, send or approve anything.
- No offline mode, multi-shop tenancy, payroll, FX, tax filing or guessed tax rules for any country.
- No repair-workshop workflow; warranty text is configurable, not legal guidance.
- No automatic customer messaging, historical recosting, transfer revenue, expired-sale override, fabricated lot facts or generic adjustment/received-transfer/linked-fulfillment reversals.
- No deployment, production certification, hardware certification or statutory/accountant approval follows from local tests.

Current implementation and evidence: [Status](status.md). Detailed behavior and permissions: [API](api.md).

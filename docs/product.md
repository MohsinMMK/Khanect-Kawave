# Product

What Khanect Kawave is for, who uses it, the scope it is allowed to cover, and the owner decisions that shape it. Current delivery state is in [status](status.md).

## Users and purpose

- **Who:** owner, accountant and cashiers of independent Qatar shops. Each business has its own owner/admin and restricted staff; each business is one shop (multi-location stock, not multi-shop chains).
- **What:** a browser-based POS, inventory and accounting app replacing an old installed POS. Internet is required. Production entry is `kawave.khanect.com`; the main Khanect website is separate.
- **Language:** English and Arabic interface (Arabic switches the layout to right-to-left). Arabic covers the shell, Settings and Home so far; other screens follow. Printed documents and statutory receipt wording stay English until reviewed. Other countries are future expansion, not current compliance scope.

## Authorized scope

- Phones, electronics and accessories: new, used and refurbished.
- Exact IMEI/serial tracking; dual IMEI is one device.
- Buying from suppliers and individuals; trade-ins (a party may be both customer and supplier with separate values).
- Immediate service fees. **Not** a repair workshop.
- Shop warranty tracking per device (configurable terms, not legal guidance).
- Customer and supplier credit, customer deposits, supplier advances.
- Full in-app accounting: journals, AR/AP, cash/card clearing, periods and statements derived from posted facts.
- Quantity stock uses per-location moving weighted-average costing; devices use specific identification. Tax is not configured.

**Out of scope:** payment-provider charging or card-number (PAN) storage (record the standalone terminal reference and reconcile), guessed tax rules, offline mode, multi-shop chains, payroll, subscriptions, CRM pipelines, repair workshop, automatic marketing messages. See [policy exclusions](policies.md#product-and-release-exclusions).

## Business accounts

- Owners sign up (when registration is open) with an email and a password, or with Google. Email signup sends a single-use confirmation link; opening it and entering the same password confirms the email, signs the owner in and opens a short setup wizard. Staff join by invitation; membership fixes the role. Legacy username accounts still work.
- `/signup` checks server readiness and fails closed when registration or verified email delivery is unavailable. Production keeps email sign-up, email and outbound document delivery closed until those gates are accepted; sign-up with Google is open (see [status](status.md#current-production-release)).
- Business switching retires the previous session generation, queries and drafts. Client-selected business IDs never grant authority.

Contract: [platform spec](specs/platform.md).

## How staff work

- **Sales** (sidebar): Invoices (posted sale invoices, drafts, returns), Quotes (quotes, sales orders and held sales; all types shown by default with a Type filter) and Warranties. **New sale** is the fast counter flow, opened over any page (Alt+N).
- **First run:** a managed owner is routed to the setup wizard (your shop: shop name and your name, with the location shown as Qatar · Qatari Riyal (QAR) → what you sell → contact details, skippable → invoice style → done), then Home. Finishing setup opens the books for the current Qatar calendar year. Owners see a "Get ready to sell" card on Home (add your first product, add starting stock or record a purchase) driven only by server readiness.
- **Settings** are pages listed under You (Profile, Appearance, Printer and scanner), Shop (Shop profile, Locations, Invoices & quotes, Warranty, Team, Features) and Help (Setup checklist, About & checks). Each page is titled with its own name. Profile is every person's own page: name, sign-in, password, sessions and shops. Shop profile holds what prints on every document: logo, shop name, address, phone and email. Settings are rows with one save bar per page; Team sets each person's role and, on top of it, their permissions.
- **Sell:** attaching a customer shows “Customer owes”; payments are a removable list prefilled to the balance due with QAR quick-cash buttons; Hold sale (Alt+H) parks the cart on the server. The till opens with one starting-cash field and closes as Count cash → Check the difference → Close and print.
- **Search & actions:** Ctrl/Cmd+K everywhere; role-filtered create actions, then invoice, quote, customer or supplier, product and device search; `g` + letter jumps to a workspace; `/` focuses page search.

Design system: [DESIGN.md](../DESIGN.md). Screen-level rules: [Workspace directions](workspaces.md).

## Owner decisions

Settled; do not re-ask. New decisions are added here.

| Date | Decision |
| --- | --- |
| 8 Oct 2026 | Sales sidebar is Invoices · Quotes · Warranties; `/sales` and `/sales-planning` redirect. New sale overlay stays for walk-in sales |
| 8 Oct 2026 | Invoice drafts are server-saved; owner/accountant see all open drafts, a cashier sees only their own |
| 8 Oct 2026 | Customers may decline a pending quote from their link with an optional reason; staff can edit the quote |
| 8 Oct 2026 | Direct invoices have an optional customer reference (PO) and customer-visible notes, frozen and printed; memo stays internal |
| 8 Oct 2026 | Invoices & quotes settings: defaults, numbering prefixes (existing numbers never change), logo, receipt options |
| 8 Oct 2026 | Duplicate invoice/quote, activity timeline, payment reminder emails, summary cards, public invoice link with PDF |
| 8 Oct 2026 | Any staff may edit payment terms/due date (recorded as an invoice override) and add per-line discounts; manual and line discounts replace automatic promotions, never stack |
| 9 Oct 2026 | D1: setup wizard, then a server-backed "Get ready to sell" checklist on Home for owners |
| 9 Oct 2026 | D2: auto-select the accounting period when exactly one open period contains the date (Sell, Purchases receive, invoice review, Money); still visible and changeable |
| 9 Oct 2026 | D3: Settings edits simple values inline with one save model; sheets only for multi-step tasks; Settings in the sidebar |
| 9 Oct 2026 | D4: Search & actions, server-saved held sales, guided till open/close |
| 10 Oct 2026 | Cashier till attribution: staff may attribute cash to the single open till of the business |
| 12 Oct 2026 | New sale payment step keeps date, accounting period and memo behind "More details", defaulting to today in Qatar time; the closed row shows the date and period (D2) and the fold opens itself when something there needs attention |
| 12 Oct 2026 | The sidebar becomes an icon rail plus a panel for the chosen section (Home, Sales, Purchasing, Inventory, Money, Settings), each panel starting with its main task (New sale, New purchase, Add item, Record payment). Customers sit under Sales and Suppliers under Purchasing; Reports under Money. Home holds Pinned pages and records and Recent records, remembered in the browser per person and shop. Settings lists its sections and opens the Settings dialog at the one chosen. The phone dock is unchanged |
| 12 Oct 2026 | The rail keeps only Settings and the account menu at the bottom; Help & shortcuts opens inside the account menu, which shows Light and Dark buttons directly (no Appearance step). Pinning a page moves it from its list to a Pinned group at the top of its panel, in pin order without numbers (Stock pages in their own Pinned stock group); unpinning returns it and the rest close up |
| 12 Oct 2026 | Customers and Suppliers are separate pages over one record model: a record can be both and then appears on both lists. Add customer asks for name and phone first; Add supplier starts as a company. A sale can start from a customer (New sale on their profile opens the sale with them chosen) or from the cart (the customer is attached at payment); both use the same customer picker and add form |
| 12 Oct 2026 | Add item is label-first: the item code is the shop barcode (Code 128, item identity only; price and product stay in the catalog), labels print the selling price by default with an option to leave it off, and New purchase and Purchase order can create an item in place (box barcode by default) and offer labels for what arrived |
| 12 Oct 2026 | Settings are pages (`/settings`, `/settings/<section>`), not a dialog, and the account menu has no Settings row. Right-to-left is not a separate switch: Settings › Appearance › Language (English / العربية) sets it, and Arabic turns the layout right-to-left with the shadcn RTL setup and Noto Sans Arabic. First pass translates the shell, Settings and Home; printed receipts stay English until the wording is reviewed |
| 12 Oct 2026 | Each Settings page is titled with its own name (the sidebar and rail already say Settings). Settings groups are You, Shop and Help (Setup checklist, About & checks). Shop becomes **Shop profile**, the one home for the shop identity printed on invoices, quotes and receipts: logo (moved from Invoices & quotes), shop name, and address, phone and email (now editable for every shop), with a preview of the document header. CR and tax numbers are not added yet: they need a migration |
| 12 Oct 2026 | Settings redesign. Every setting is a row (label and description at the start, control at the end) divided by thin lines, with no cards. One save bar per Settings page (“N unsaved changes · Discard · Save”) replaces the per-card Save of D3; switches, Appearance, device preferences and the logo still apply at once, and Features keeps its confirmation. A new **Profile** page, first under You for every role, holds the person's name, sign-in, password, sessions and shops. Per-person permissions sit on top of roles: the role sets the defaults, and the owner may turn listed permissions off for one accountant or cashier, or allow a cashier to change item prices on a sale and record sales and payments on an earlier date; owners and admins always have everything, and changing a role clears the person's adjustments (migration approved). Invoices & quotes shows the real invoice and quotation the app prints, live from unsaved values and labelled Example |
| 13 Oct 2026 | Settings refinement. Settings rows use the page width in balanced proportions instead of leaving the right side empty, with fewer separator lines (spacing and group headings separate things). A setting's explanation moves from always-visible text under its name into a hover tooltip on an info button (tap on phones); text that warns about a consequence or reports an error stays visible. Opening Settings goes straight to Profile so a Settings page is always shown |
| 13 Oct 2026 | One page header for every workspace except Settings, modelled on Catalog: on desktop and tablet one row with the title, view switch, search, Filters, More and the main action; on phones two rows (title with search, More and the main action, then the view switch and Filters), with applied filters as removable chips |
| 16 Oct 2026 | Public entry. Signed-out `/` is a white-and-blue landing page (Home stays `/` for staff); account pages share its header and a blue panel with an example invoices screen. The Kawave KW mark (from the Khanect website’s Kawave page) is the logo on the landing page, account pages and browser tab. Sign in is the bare form centred in its column: Email or username, Password, Sign in and Forgot password?, with no visible heading or description. Pricing and customer quotes stay off the page until real ones exist; Get started links to sign-up. The Khanect Kawave item in the khanect.com menu and the Request access button on khanect.com/kawave open the landing page. This is the one marketing page DESIGN.md allows |
| 17 Oct 2026 | Sign in with Google. Accounts may sign in with Google only, with no password. Google signup is open when `KHANECT_REGISTRATION_ENABLED` is on and Google is configured, even with email delivery off; email signup rules are unchanged. A staff invitation can be accepted with Google when the Google email equals the invited email, and doing so signs the person in (this replaces "no automatic login" for the Google path only). The social sign-in exclusion on account pages is lifted; the official Google "G" is the one exception to Hugeicons-only. Microsoft is the next provider |
| 17 Oct 2026 | Books open by themselves. Completing setup opens one accounting period for the current Qatar calendar year (1 January–31 December, named after the year) when the shop has no period yet; it runs once, in the setup transaction, and is audited. Home shows the books only when they need attention (no open period covers today, or the status is unavailable), with "Open the books for {year}" for owners and accountants; otherwise the status shows only the till. The "Get ready to sell" checklist drops its period row. Staff-facing copy says "books" for an open accounting period ("Open the books", "Close the books"); Accounting keeps the "Accounting periods" name and explains it. The rule that postings need an open period is unchanged |
| 17 Oct 2026 | Every Google account creates a password first. After a Google signup or Google invite acceptance, the app stays closed until the person creates a password on a required step: the Google email shown locked, password and re-enter, no username. Afterwards they sign in with that email and password or with Google. A Google sign-in in the last 10 minutes is the proof, so the step needs no extra Google check, and the person stays signed in; after that window it asks them to confirm with Google |
| 17 Oct 2026 | New shops wait for approval. There is no paywall: a shop started by signup (email or Google) finishes setup, then waits on an approval page until the product owner lets it in. The owner gets one email per shop with an Approve button and a 6-digit access code to hand over instead; an operator command on the VPS lists waiting shops and approves one as the backup. Five wrong codes lock the code box for 15 minutes. Shops that existed before this change count as approved, and staff invites into an approved shop do not wait. No SMS |
| 17 Oct 2026 | The Console. One person, the product owner, named by email in the server settings, gets a Console page in the app: the shops waiting for approval with what they filled in at setup, every shop with its owner, status and number of users, and each shop's users. Approving a shop there needs the owner's password or a Google confirmation and replaces the email as the everyday way to let shops in (the email and the operator command stay as options). The account menu shows a Console item with the number of waiting shops. Everyone else gets "not found" for the Console. Phase 1 only reads and approves; changing a shop's users from the Console comes later |
| 18 Oct 2026 | Signup follows Meteroid: email signup asks only for the email and a password entered twice, with Continue with Google beside it; the shop name, the person's name and the location come in the first setup step, and the currency is chosen from the location (Qatar → Qatari riyal). Books stay QAR only, so setup accepts only Qatar until other currencies are decided |
| 18 Oct 2026 | Owner invoice corrections. The owner may correct a posted invoice that nothing has touched yet: its customer, due date, reference and notes, and its invoice date between the records posted just before and just after it, inside an open period and not in the future. Journals, stock cost and settlements move with the date. The rules and exclusions are in [policies](policies.md) |
| 18 Oct 2026 | Customer side sheet: Details is the first tab. A company keeps its legal name, mobile, email, address and a map link, plus one contact person (name, job title, mobile, email); a walk-in person keeps name, mobile and email. The map link shows as a short place name, opens the map and copies the full link. Email opens the mail app or Gmail. Staff notes may carry a follow-up date; quotes and invoices sit together under Documents. No website, LinkedIn, employee count or founded year |
| 19 Oct 2026 | Customers is the record standard everywhere except Settings: every register opens its record in the Customers drawer (or a real full page) with details edited in place |
| 20 Oct 2026 | A draft quote keeps its offer: Valid until, terms and the customer's reference are saved with the draft (migration 0090) and used when it is sent. Reopening a sent quote clears a Valid until day that has already passed |
| 20 Oct 2026 | A unit's name and symbol can be corrected while items use it; turning it off stays blocked then. Recorded lines keep the symbol they were saved with, and current stock shows the new one, so a rename fixes wording and never converts quantities |

Anything that changes a financial or stock invariant, a migration contract or a DESIGN.md rule not listed here needs an owner decision first.

## Product principles

- Staff tasks and clear feedback over decoration. Clear, calm, efficient.
- Server confirmation governs financial and stock truth; distinguish drafts and previews from saved business data.
- Never fabricate business metrics, imagery or compliance claims. No marketing-style dashboards.
- Do not guess tax law or warranty entitlement; defaults are not legal guidance.
- Keep scope narrow; do not invent service or country requirements.
- Accessibility target: WCAG 2.2 AA, keyboard access, visible focus, contrast, reduced motion. A target, not a certification.

## Foundation

- React + TypeScript, Vite+ (from the official shadcn Vite scaffold), TanStack Router, Query and Form; separate Rust Axum/Tokio API with SQLx/PostgreSQL. One repository with `frontend/` and `backend/`.
- shadcn preset `b6le17DwPa`: Base UI/Luma, cyan theme, neutral base and charts, DM Sans body, Montserrat headings, Hugeicons, small radius, translucent menus. The preset wins over automatic palette suggestions; lockfiles and generated theme tokens define current values.

```bash
pnpm dlx shadcn@latest init --preset b6le17DwPa --template vite --base base --rtl --pointer --no-monorepo
```

## Staff setup guide

The backend is the authority for roles, prices, stock, accounting and posting; creating a profile or catalog item never posts anything.

### Customers and suppliers

1. **Customers** lists who you sell to and **Suppliers** who you buy from. Search by name, phone or email before adding. A record that is both (you buy from a customer, or sell to a supplier) appears on both lists, marked "Also a supplier" or "Also a customer".
2. **Add customer** and **Add supplier** ask Person or Company first, then the name, mobile and email, and for a Company the contact person. Added from a sale or purchase, a customer starts as a person and a supplier as a company, and the other role sits under More details. Everything else (address, note, and for owner/accountant the customer group and payment terms) is added on the profile. If the name, phone or email matches an existing record, use that record instead; when it lacks the role, "Use … as a supplier too" (or customer) adds the role rather than a second record.
3. To sell to a known customer, open them and choose **New sale**: the sale opens with the customer chosen and you add the items. To start with the cart, open **New sale** and attach the customer at payment. Both use the same customer picker, whose "Add customer" row opens the same add form, as do Quotes, New purchase, Purchase order and Trade-in; the draft is kept.
4. Contact details, groups, terms and credit controls live on the profile; terms and credit are owner/accountant only. Editing identity later does not change earlier documents.
5. The profile shows linked sales, purchases, returns and payments; owner/accountant also see the separate Customer account (unpaid invoices and deposits) and Supplier account (unpaid purchases and advances).
6. **Archive** (owner, with a reason and typed name) removes a profile from active choices but keeps history; **Restore** from Inactive. Customers and suppliers are never deleted.

### Products, items and accessories

1. **Catalog** model: Brand → model or accessory → optional edition → item (unique item code, optional barcode). Services are fees for work, not stock. IMEI/serial belongs to a received device, not the catalog item.
2. **Add item** for one item, or **More → Add model and items** for a guided model, editions, items and prices. Add item asks what you are adding (Device, Accessory or Service, and its product, created in place when new), then details and price, then barcode and label; after saving, **Print labels** prints the shop barcode with the name and price. Base units and packs govern accessory quantities.
3. Creating an item adds no stock. Use **New purchase** for received stock or **Purchase order** then receiving. Both can add a missing item with **New item** without leaving the draft, and after stock arrives they list **Labels for what arrived**, with **Print all** for one print run of every received item.
4. Set prices in Add item, **More → Manage pricing** or item details. Reprint labels when a price changes.
5. Catalog and party imports (CSV or one-sheet XLSX, up to 500 rows and 5 MB) preview, report row errors and commit atomically. Imports never create stock or balances.

**Model suggestions:** `frontend/src/features/catalog/market-models.ts` holds a small reviewed offline list of manufacturer models (Apple iPhone 16, iPad Air M3, MacBook Air M4; Samsung Galaxy S25; Xiaomi Redmi Note 14 Pro 5G; vivo X200 Pro), checked against manufacturer pages on 28 September 2026. It is not a live feed or proof of regional availability. Update it only after checking the manufacturer page; the app never generates every combination or guesses a price.

### Quick verification path

In a disposable environment: create a customer; create a product and item; receive stock (New purchase, or confirm and receive an order); check Devices or Stock history; set a price; make a sale; open the posted document and the customer's history.

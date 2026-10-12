# Product

What Khanect Kawave is for, who uses it, the scope it is allowed to cover, and the owner decisions that shape it. Current delivery state is in [status](status.md).

## Users and purpose

- **Who:** owner, accountant and cashiers of independent Qatar shops. Each business has its own owner/admin and restricted staff; each business is one shop (multi-location stock, not multi-shop chains).
- **What:** a browser-based POS, inventory and accounting app replacing an old installed POS. Internet is required. Production entry is `kawave.khanect.com`; the main Khanect website is separate.
- **Language:** English first, RTL-ready layouts. Arabic translation and statutory receipt wording need later review. Other countries are future expansion, not current compliance scope.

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

- Owners sign up (when registration is open), receive an emailed single-use setup link, then finish a short setup wizard. Staff join by invitation; membership fixes the role. Legacy username accounts still work.
- `/signup` checks server readiness and fails closed when registration or verified email delivery is unavailable. Production keeps registration, email and outbound document delivery closed until those gates are accepted.
- Business switching retires the previous session generation, queries and drafts. Client-selected business IDs never grant authority.

Contract: [platform spec](specs/platform.md).

## How staff work

- **Sales** (sidebar): Invoices (posted sale invoices, drafts, returns), Quotes (quotes, sales orders and held sales; all types shown by default with a Type filter) and Warranties. **New sale** is the fast counter flow, opened over any page (Alt+N).
- **First run:** a managed owner is routed to the setup wizard (shop name prefilled from signup → what you sell → contact details, skippable → invoice style → done), then Home. Owners see a "Get ready to sell" card on Home (add your first product, open an accounting period, add starting stock or record a purchase) driven only by server readiness.
- **Settings** opens as a dialog over the current page: You (Appearance, Printer and scanner) and Shop (Shop, Locations, Invoices & quotes, Warranty, Team, Features, About & checks, Setup checklist). Single values edit inline with a per-card Save.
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

1. Search **Customers & suppliers** by name, phone or email before adding. Choose Customer, Supplier or both (a trade-in needs both).
2. Contact details, groups, terms and credit controls live on the profile; terms and credit are owner/accountant only. Editing identity later does not change earlier documents.
3. Quick create (Add customer, Add supplier, Add seller, Add trade-in customer) inside New sale, Quotes, New purchase, Purchase order and Trade-in checks for matches first and keeps the draft.
4. The profile shows linked sales, purchases, returns and payments; owner/accountant also see the separate Customer account (unpaid invoices and deposits) and Supplier account (unpaid purchases and advances).
5. **Archive** (owner, with a reason and typed name) removes a profile from active choices but keeps history; **Restore** from Inactive. Customers and suppliers are never deleted.

### Products, items and accessories

1. **Catalog** model: Brand → model or accessory → optional edition → item (unique item code, optional barcode). Services are fees for work, not stock. IMEI/serial belongs to a received device, not the catalog item.
2. **Add item** for one product, or **More → Add model and items** for a guided model, editions, items and prices. Choose **Device (IMEI or serial)** or **Accessory (counted by quantity)**; base units and packs govern accessory quantities.
3. Creating an item adds no stock. Use **New purchase** for received stock or **Purchase order** then receiving.
4. Set prices in **More → Manage pricing** or item details.
5. Catalog and party imports (CSV or one-sheet XLSX, up to 500 rows and 5 MB) preview, report row errors and commit atomically. Imports never create stock or balances.

**Model suggestions:** `frontend/src/features/catalog/market-models.ts` holds a small reviewed offline list of manufacturer models (Apple iPhone 16, iPad Air M3, MacBook Air M4; Samsung Galaxy S25; Xiaomi Redmi Note 14 Pro 5G; vivo X200 Pro), checked against manufacturer pages on 28 September 2026. It is not a live feed or proof of regional availability. Update it only after checking the manufacturer page; the app never generates every combination or guesses a price.

### Quick verification path

In a disposable environment: create a customer; create a product and item; receive stock (New purchase, or confirm and receive an order); check Devices or Stock history; set a price; make a sale; open the posted document and the customer's history.

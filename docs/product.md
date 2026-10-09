# Khanect Kawave — Product

## Users

Cashiers, accountant, and owner of one Qatar shop at one location. Internet is required. Staff sell phones, electronics, and accessories, take immediate service fees, and record customer/supplier credit inside the app.

## Product Purpose

Replace an old installed POS with a cloud-hosted browser application for one Qatar shop.

Authorized business scope:

- Phones, electronics, and accessories; new, used, and refurbished.
- Exact IMEI/serial tracking, including dual IMEI as one device.
- Buy from suppliers, buy from individuals, and trade-ins.
- Immediate service fees. Not a repair workshop.
- Shop warranty tracking per device (configurable terms; not legal guidance).
- Customers and suppliers on credit; a party may be both (trade-in) with separate purchase and sale values.
- Customer deposits and supplier advances.
- Full in-app accounting: journals, AR/AP, cash/card clearing, periods, and statements derived from posted facts.

Current delivery includes the staff app (API + UI), purchasing/receiving, sales/fulfillment, credit and promotions, internal inventory controls, lots/expiry, reservations, accounting and reports. Quantity inventory uses approved per-location moving weighted-average costing; devices use specific identification. Tax stays not configured. The deployed release is live with registration closed and no production businesses/users at its recorded release check; local verification does not establish real-shop acceptance. See [release status](release.md) for deployed source identity and [current status](status.md) for verified workflows and remaining acceptance gaps.

In the staff app, the Sales section holds **Invoices** (`/invoices`: posted sale invoices and returns), **Quotes** (`/quotes`: quotations, sales orders and held carts, all shown by default with a Type filter) and **Warranties**. The former `/sales` and `/sales-planning` addresses redirect there. New sale remains the fast counter flow over the current page.

Other countries are future expansion, not current compliance scope.

## Simplified staff flows (October 2026, branch `ux/simplify`, awaiting browser acceptance)

First run: a new managed owner signs in to a short setup wizard — shop name (prefilled from signup), what the shop sells, contact details (skippable), documents look (preselected), Done — then Home. Until setup is complete the shell routes the owner back to the wizard. Owners then see one "Get ready to sell" card on Home (add items, open a period, record opening stock or a purchase), driven only by server readiness; it disappears when done and staff never see it.

Settings opens as a dialog over the current page with You (Appearance, Printer and scanner) and Shop (Business, Locations, Invoices & quotes, Warranty, Team, Capabilities, System, Readiness) sections. Single values edit inline with a per-card Save; switching sections with unsaved edits asks first.

Sell stays the fast counter flow over the current page: attaching a customer shows their open receivable balance, payments build as a removable list prefilled to the balance due with QAR quick-cash buttons, and Hold (Alt+H) parks the cart on the server for later resume — reload-safe, unlike closing the panel, which keeps only the in-memory draft. The till opens with one opening-float field and closes as Count cash → Review differences → Close and print.

Ctrl/⌘K opens a command palette everywhere with role-filtered create actions first, then invoice, quote, party, product and device search; `g` plus a letter jumps to a workspace and `/` focuses page search. See [status](status.md) for what is verified and what is not.

## Business accounts and release boundaries

User-confirmed direction: separate businesses each have their own owner/admin and restricted staff. Current source implements managed identities, memberships, purpose-bound setup/invitation/reset capabilities, schema-pinned business sessions and saved onboarding, alongside legacy username compatibility. `/signup` consults server lifecycle readiness and fails closed when registration or verified email delivery is unavailable; acceptance does not imply completed account creation or inbox delivery. Business switching retires the previous session generation, queries and mounted drafts. Client-selected business IDs never grant authority.

The recorded deployed release keeps registration, email and outbound document delivery closed. First-owner use and provider/business acceptance remain separate gates; the local refinement branch and uncommitted overlay are not deployed merely because the app is live. See [architecture](architecture.md), [API](api.md) and [release status](release.md). Historical account-entry preview observations remain dated evidence in [status](status.md), not the current lifecycle contract. Main Khanect website remains separate from Kawave; each business retains the approved one-shop scope.

## Brand Personality

Clear, calm, efficient.

## Anti-references

Avoid marketing-style dashboards, decorative complexity, fabricated business metrics, and copying legacy visual clutter. Screenshots will inform workflows, not require copying old appearance.

## Design Principles

- Prioritize staff tasks and clear feedback over decoration.
- Use official shadcn/ui components consistently; preserve user-selected preset.
- Distinguish demonstration/configuration state from saved business data.
- Server confirmation governs financial and stock truth.
- Keep first release narrow; do not invent service or country requirements.
- Do not guess tax law or warranty entitlement. Defaults are not legal guidance.
- External card charging is out of scope: record standalone terminal reference and reconcile. Never collect PAN.

## Accessibility & Inclusion

Target WCAG 2.2 AA, keyboard access, visible focus, adequate contrast, and reduced motion. English initially with RTL-ready components and layout verification. Arabic translations and statutory receipt wording require later review. This target is not a claim of certified compliance.

## Approved Foundation

React and TypeScript; Vite+ frontend tooling after official shadcn Vite scaffolding; TanStack Router, Query, Table, and Form; separate Rust Axum/Tokio API with SQLx/PostgreSQL foundation. One application repository with frontend/backend folders, not a generated JavaScript monorepo. No production deployment or payment-provider integrations authorized.

User preset: `b6le17DwPa`; official requested command:

```bash
pnpm dlx shadcn@latest init --preset b6le17DwPa --template vite --base base --rtl --pointer --no-monorepo
```

Decoded visual choices: Luma, cyan theme, neutral base/chart colors, DM Sans body, Montserrat headings, Hugeicons, small radius, translucent menus and subtle menu accent. User preset takes precedence over automatic palette suggestions. Dependency lockfiles and generated theme tokens define the current versions and values; do not guess or independently override them.

## Staff setup workflow

This guide describes the order staff should follow when adding people and stock. The backend remains the authority for roles, prices, stock, accounting and posting; creating a profile or catalog item does not post a transaction.

### Customers and suppliers

1. Search **Customers & suppliers** by name, phone or email before adding a record. Choose Customer, Supplier, or both. A trade-in requires both roles because it posts a purchase and a sale separately.
2. Record a contact method if known. Phone, email and internal notes stay on the profile. Customer group, terms and credit controls are available to owner/accountant roles. Staff can edit identity later without changing previous documents.
3. Staff may also select **Add customer**, **Add supplier**, **Add seller**, or **Add trade-in customer** inside New sale, Quotes, New purchase, Purchase order or Trade-in. The compact form checks existing name/contact matches first. Selecting a match reuses it; creating a distinct record keeps the transaction draft and selects the new person. The profile records the creation context.
4. Open the profile for linked posted sales, purchases, returns and payments. A sale currently in the cart appears after posting. Owner/accountant roles also see separate customer receivable/deposit and supplier payable/advance statements; a paid cash sale can appear in transaction history without appearing in an open-balance statement.
5. To retire a profile, an owner selects **Archive**, reviews the effect, enters a reason, and types the current name. This removes the profile from active choices while retaining identity, documents, balances and audit history. Find it under **Inactive** and use **Restore** if needed. Customer and supplier records are never permanently deleted.

### Products, variants and accessories

1. Search **Catalog** by name, brand, SKU or barcode. A **Product** is the model or family. A **Variant** is the sellable SKU under that product. A **Service** is an immediate fee, separate from physical stock.
2. Use **Add item** for an individual product then its variant, or **More → Add model family** for a guided model, trims, multiple variants and prices. On a variant, choose **Serialized device** for IMEI/serial stock or **Quantity accessory** for count or measured stock. SKU is unique; barcode is optional and scanner matched. Optional base-unit and pack settings govern accessory quantities.
3. Creating a variant does not add stock. Use **New purchase** for stock already received, or **Purchase order** for supplier intent followed by receiving. A missing SKU can be added in Catalog in a separate tab from the purchase forms; the draft stays open, and **Refresh item choices** makes it available. Stock movements show the posted movement after receiving.
4. Set a base/group selling price in **More → Manage pricing** or from variant details. A manual price at checkout still requires staff confirmation where applicable. Inspect variant details for SKU, tracking, identifier, base unit and base price. Physical device identifiers belong to individual devices, not the catalog variant. New sale points staff to Catalog and receiving when an accessory SKU is missing, with a refresh action for the item choices.
5. Catalog and party imports use preview, row errors and atomic commit. Import does not silently create stock or financial entries. Check import duplicates and ambiguous pack/quantity values before committing.

### Verification path

For a new customer and SKU in a disposable environment: create/reuse the person; create product and variant; receive stock in New purchase (or confirm and receive an order); inspect Devices or Stock movements; set price; make a sale; inspect the posted document and the customer's profile history. For a supplier, inspect the linked purchase and the separate payable statement. Archived people remain visible in history and cannot be selected for new posting. Staff can reopen the in-app **Getting started** guide from the sidebar help button.

## Catalog model reference

The staff catalog uses **Brand → model or accessory → optional edition → sellable option**. A sellable option is the exact configuration the shop identifies with its own unique SKU and optional scanner barcode. IMEI or serial number belongs to an individual received device, not to the catalog option. Services remain separate immediate fees.

The Add model and options flow combines two sources: models and options already saved by this shop, and a small reviewed set of manufacturer examples in `frontend/src/features/catalog/market-models.ts`. The latter is an **offline reference**, not a live market feed or proof of stock or regional availability. Staff can always type a different model, memory, RAM, color, edition, SKU or barcode. The app never generates every possible combination or guesses a selling price. Each chosen option is previewed and committed through the atomic catalog import API; this does not receive stock.

The initial examples were checked against manufacturer pages on 28 September 2026:

| Manufacturer | Reference | Used for |
| --- | --- | --- |
| Apple | [iPhone 16 specifications](https://www.apple.com/sa/iphone-16/specs/) | iPhone 16 and 16 Plus names, capacity and finishes |
| Apple | [iPad Air M3 announcement](https://www.apple.com/qa/newsroom/2025/03/apple-introduces-ipad-air-with-powerful-m3-chip-and-new-magic-keyboard/) | 11-inch iPad Air M3 sizes, capacities and colors |
| Apple | [MacBook Air 13-inch M4 specifications](https://support.apple.com/en-ie/122209) | Laptop model, memory, storage and finishes |
| Samsung | [Galaxy S25 specifications](https://www.samsung.com/ae/smartphones/galaxy-s25/specs/) | S25, S25+ and Ultra model names, capacity and colors |
| Xiaomi | [Redmi Note 14 Pro 5G specifications](https://www.mi.com/my/product/redmi-note-14-pro-5g/specs/) | RAM/storage configurations and colors |
| vivo | [X200 Pro specifications](https://www.vivo.com/ae/en/products/param/x200-pro) | RAM/storage and finish |

Manufacturer ranges change and some combinations are sold only in particular regions or channels. Update the curated file only after checking a manufacturer's page for that model. A live provider would require a separately chosen, licensed data source, refresh policy and credentials; none is connected. Brand logos are shop-managed uploads, and an initial monogram appears until a logo is provided.

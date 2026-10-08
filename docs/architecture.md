# Architecture

## Runtime

```text
Staff browser
  React + TanStack Router/Query + Base UI/shadcn + Tailwind
        │ same-origin /api; session + CSRF
  Vite proxy during local development
        │
  Rust Axum HTTP/auth layer
        │
  Domain validation, authorization, locks and SQL transaction
        │
  PostgreSQL documents, journals, stock, subledger and audit
```

Frontend and backend are sibling applications, not a generated JavaScript monorepo. Backend uses Tokio, SQLx and PostgreSQL 18.6. Lockfiles define exact dependencies. Frontend uses Vite+, React 19 and TypeScript 7; keep the Vite+ catalog pins aligned with its bundled Vitest version.

## Backend source map

| Path | Responsibility |
| --- | --- |
| `backend/src/main.rs`, `config.rs`, `db.rs` | Startup, validated configuration, database connection/migrations |
| `backend/src/auth/`, `http/` | Sessions, CSRF, roles, request handlers and routing |
| `backend/src/domain/posting.rs`, `ledger.rs`, `subledger.rs` | Posting, balanced journals, party balances and allocations |
| `domain/catalog*.rs`, `devices.rs`, `pricing.rs` | Catalog/import, identifiers, base units, immutable pack versions and pricing |
| `domain/purchase*.rs`, `reorder.rs`, `returns.rs`, `trade_in.rs` | Purchasing, receiving, linked returns and trade-ins |
| `domain/sale.rs`, `sales_work.rs`, `fulfillment.rs`, `invoice_drafts.rs` | Direct sale, server-saved invoice drafts, saved sales work, accepted snapshots and fulfillment |
| `domain/credit.rs`, `promotions.rs`, `reservations.rs` | Credit exposure, discount entitlements and explicit stock holds |
| `domain/stock*.rs`, `cost.rs`, `locations.rs`, `adjustments.rs`, `transfers.rs`, `lots.rs` | Physical stock, valuation, counts, transfers, lot identity and quarantine |
| `domain/payments.rs`, `cash.rs`, `card.rs`, `daily_money.rs` | Collections/payments, tills, terminal clearing and reconciliation |
| `domain/reports.rs`, `operational_reports.rs`, `readiness.rs` | Derived reports and read-only local-readiness facts |
| `domain/settings.rs`, `document_settings.rs`, `users.rs`, `period.rs`, `warranty.rs` | Policy/configuration (including Invoices & quotes settings and the immutable business logo), staff, periods and warranty records |
| `backend/src/live_tests*.rs`, `test_support.rs` | Disposable PostgreSQL integration scenarios and owned fixtures |
| `backend/migrations/` | Ordered SQL migrations through `0044_product_trims.sql` |

Paths abbreviated as `domain/` are relative to `backend/src/`. Do not collapse or delete old migrations: a migration sequence is required runtime structure, not obsolete project documentation.

## Frontend source map

- `frontend/src/routes/`: application routes; generated route tree stays generated.
- `frontend/src/components/app-shell.tsx`: staff navigation, sidebar, RTL and shell.
- `frontend/src/features/sell/sale-workspace-provider.tsx`: one lazy global sale workspace and in-memory draft across background routes; `use-new-sale.ts` exposes its action to callers. `SellWorkspace` owns cart/payment/posting state, and the shared `FormSheet` owns the responsive presentation.
- `frontend/src/components/ui/`: shared Base UI/shadcn primitives.
- `frontend/src/features/`: accounting, auth, catalog, devices, documents, home, inventory, money, parties, purchases, reports, sales, sell, settings, trade-in and warranty.
- `frontend/src/lib/api.ts`: typed HTTP boundary. Monetary/quantity values remain decimal strings.
- `frontend/src/features/**/*.test.tsx`: workflow and regression tests.
- `frontend/qa/`: UI-specific detection tooling; not business logic.

Account entry uses shared `components/auth-layout.tsx` outside staff chrome. The consolidated account lifecycle supports managed identities, business memberships, invitation/setup/reset capabilities and schema-pinned business sessions, alongside legacy public-schema compatibility. Signup consults server registration status and fails closed when registration or verified email delivery is unavailable. Business switching rotates session/context authority and clears business-scoped queries and drafts. Control migrations live in `kawave_control`; each registered business has a pinned schema and business migration ledger. Client business identifiers never grant membership or role authority. Production keeps registration closed until its mail and onboarding release gates are separately accepted. See [upgrade contract](specs/upgrade-contract-v1.md) and [release status](release.md).

TanStack Query manages server state; mutations invalidate relevant queries. Local form/cart state is a draft, never proof that a financial or stock action committed. Posted responses and fetched documents are authoritative.

## Posting model

1. Authenticate and authorize the actor; check Origin and CSRF for mutations.
2. Validate exact decimal input, period, identifiers, document relationships and business rules.
3. Resolve idempotency. Same actor/key/payload returns the original result; changed payload conflicts.
4. Acquire the workflow's established lock order and recheck stock, credit and reservations.
5. Commit document, journal, stock effects, subledger, immutable snapshots and audit atomically.
6. Return the committed result. UI refreshes affected server state.

Sale discounts (automatic promotions, the document manual discount and staff per-line discounts, which replace promotions for the whole invoice) never net revenue lines: revenue posts at gross, one contra-revenue debit carries the total discount, and each line's frozen net entitlement records its share for returns and credit notes. A staff payment-terms override on a direct invoice changes only that invoice's receivable due facts (`invoice_override` provenance) and frozen terms.

Draft purchase orders, sales work, invoice drafts, counts and previews do not post accounting. An invoice draft is syntax-validated working state (no catalog, party or price lookup and no business lock) that carries no authority: `POST /api/sales` fully revalidates the submitted sale, and a linked draft is locked after idempotency replay and consumed by version CAS in the same transaction as the posting, so a failed post leaves it open. Order acceptance does not reserve stock: reservation is a separate explicit action. Fulfillment posts a sale; linked returns do not reopen order demand.

## Data invariants

- QAR money uses exact decimal strings at scale 2 and half-away rounding. Quantities use up to four decimals; no floating-point financial arithmetic.
- Posted documents and identity/pricing/pack snapshots remain immutable. Corrections use authorized compensating workflows, never history edits.
- Device costing uses specific identification. Quantity costing uses approved per-location moving weighted average; final depletion exhausts residual cents.
- Physical lot/FEFO identity does not change financial costing. Expired/quarantined inventory is not sellable; transit is not available to promise.
- Customer AR and supplier AP remain distinct, even for a dual-role party.
- Accounting reports derive from posted facts; operational reports label unavailable dimensions instead of fabricating them.
- Role restrictions, open-period checks, idempotency and audit are server-enforced, not UI-only.

Detailed constraints: [policies](policies.md). Request shapes: [API contract](api.md).

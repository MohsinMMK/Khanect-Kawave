# Khanect Kawave

Official product name: **Khanect Kawave**. Local repository slug: `khanect-kawave`.

Browser-based staff POS and accounting for a Qatar shop. React/TypeScript frontend, Rust/Axum API, PostgreSQL. Internet required; no payment-provider charging.

**Current state: consolidated `main` is live at https://kawave.khanect.com, with zero production businesses/users and registration closed. Full Linux verification passed 1,170 tests; first-owner use, email/PDF provider setup and operational/business acceptance remain pending.**

Official source and release entrypoint: [Release status](docs/release.md). All feature work is consolidated into `main`; production registration remains closed and local business data is never deployed.

## Start here

| Document | Purpose |
| --- | --- |
| [Current status](docs/status.md) | What exists, what passed, and what still needs acceptance |
| [Development](docs/development.md) | Safe setup, isolated runtime, tests and builds |
| [Architecture](docs/architecture.md) | Source map, data flow and posting boundaries |
| [API](docs/api.md) | Endpoints, payloads, permissions and errors |
| [Business policies](docs/policies.md) | Binding financial/stock rules and explicit exclusions |
| [Operations](docs/operations.md) | Readiness, recovery rehearsal and hardware checks |
| [Product](docs/product.md) | Users, scope and product constraints |
| [Design](DESIGN.md) | Current visual system and interaction rules |
| [Release](docs/release.md) and [CI verification](docs/ci-verification.md) | Deployed source identity, CI routing and release policy |
| [Specifications](docs/specs/) | Feature contracts: documents, parties, payments, dates, quotes, identity and upgrades |
| [Refinement plan](docs/refinement/pos-source-refinement-plan.md) | Active 15-phase POS refinement plan, evidence and gate reports |

## What is present

- Catalog, serialized devices/IMEIs, quantity stock, exact pack conversion, pricing and barcodes.
- Purchases, purchase orders, partial receiving, supplier returns and reorder planning.
- Sales, returns, quotations, accepted orders, partial fulfillment, credit controls, promotions and optional reservations.
- Stocktakes, adjustments, internal transfers, lots, expiry and quarantine.
- Customer/supplier balances, deposits/advances, receipts/payments, tills, card reconciliation, journals and reports.
- Staff roles, audit, warranty records, import preview, printing/CSV and local-readiness checks.

See [status](docs/status.md) for verification limits. A feature existing in code does not imply full browser, hardware or production acceptance.

## Repository map

```text
backend/          Rust API, domain logic, business and control-plane migrations, unit/DB tests
frontend/         React staff UI, feature tests, Vite+ configuration
scripts/          Restricted backup/restore rehearsal tools and tests
docs/             Current product, architecture, API, policy, setup, operation, status and release guides
docs/specs/       Feature contracts and design records
docs/refinement/  Active POS refinement plan, evidence and gate reports
verification/     Latest local verification only; not application runtime
local-backups/    Ignored safety copies and existing database backup; never seed data
```

Dependency lockfiles are authoritative: `frontend/pnpm-lock.yaml`, `backend/Cargo.lock`. Generated dependencies and builds are ignored, not business data.

## Quick checks

From the repository root, run `./scripts/verify-local.sh` for all normal local checks, `./scripts/verify-local.sh full` for audits and all disposable integrations, or `./scripts/verify-local.sh focused BASE` for conservative affected lanes. A focused pass is not full validation. Run `git config core.hooksPath .githooks` once so pushes run the normal checks first. Main/merge-group/release CI retains the full suite and both audits. See [Development](docs/development.md#automated-checks) and [CI routing/release policy](docs/ci-verification.md).

```sh
# From backend/
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo test
cargo test -- --ignored --test-threads=1  # Docker required; owned disposable DBs

# From frontend/
pnpm exec tsc -b
pnpm run lint
pnpm exec vp fmt --check
pnpm exec vp test --run --maxWorkers=60% --exclude=src/features/sell/sell-workspace.test.tsx
pnpm exec vp test --run src/features/sell/sell-workspace.test.tsx
pnpm run build
```

## Safety

**Do not run the newer API/bootstrap against the protected database on port 5433.** Startup automatically applies migrations. Do not overwrite or load `backend/.env` for acceptance testing, disturb existing services on 5173/8080, prune unrelated containers, or restore backups into existing business databases. Use the isolated procedure in [Development](docs/development.md).

Tax calculation, statutory Qatar receipt approval, hardware certification and payment-provider charging are not delivered. Terminal payments record references only; never enter card PANs.

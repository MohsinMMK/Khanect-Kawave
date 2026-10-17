# Khanect Kawave

Browser-based staff POS, inventory and accounting for independent Qatar shops selling phones, electronics and accessories. React/TypeScript frontend, Rust/Axum API, PostgreSQL. Live at <https://kawave.khanect.com> (registration closed). Current release and open work: [status](docs/status.md).

**Coding agents and contributors: start with [AGENTS.md](AGENTS.md).** It is the index to every doc and holds the working rules.

## What it does

- Catalog with serialized devices (IMEI/serial) and quantity stock, packs, pricing, barcodes.
- Sales: counter sales, held sales, invoices with drafts, quotes with customer approve/decline links, returns, credit notes, reservations.
- Purchasing: purchases, purchase orders, receiving, supplier returns, trade-ins.
- Inventory: stock counts, stock corrections, transfers, batches and expiry.
- Money and accounting: tills, payments, deposits, card reconciliation, journals, periods, AR/AP, reports.
- Multi-business accounts with owner, accountant and cashier roles.

Not delivered: tax calculation, payment-provider charging, offline mode, hardware or statutory certification.

## Repository map

```text
backend/       Rust API (one crate, 3 binaries), domain logic, business + control-plane migrations, tests
frontend/      React app, feature tests, Vite+ config
scripts/       Local verification, CI planning, release packaging, backup/restore rehearsal, sample data
docs/          Product, architecture, development, API, policies, operations, status, workspaces, specs/
DESIGN.md      Design system: shadcn preset tokens and UI rules (linted)
local-backups/ Ignored safety copies; never seed data
```

## Quick start

```sh
./scripts/verify-local.sh          # normal local checks
git config core.hooksPath .githooks # check staged files on commit, run normal checks before every push
```

Never run the API or bootstrap against the protected database on port 5433, never load or edit `backend/.env`, and never disturb services on 5173/8080. Use the [isolated manual runtime](docs/development.md#isolated-manual-runtime).

# Repository guide

Khanect Kawave is a browser-based staff POS and accounting product for a Qatar shop: sales, purchasing, inventory and financial records. Read [README.md](README.md) first for orientation.

## Where to look

Use the existing documentation before searching broadly or changing behavior:

| Need | Read |
| --- | --- |
| Product purpose, users and scope | [docs/product.md](docs/product.md) |
| Frontend/backend structure, data flow and posting model | [docs/architecture.md](docs/architecture.md) |
| Setup, dev servers, environment and verification commands | [docs/development.md](docs/development.md) |
| API routes, payloads, authentication and permissions | [docs/api.md](docs/api.md) |
| Business rules, accounting and stock constraints | [docs/policies.md](docs/policies.md) |
| Implemented features, acceptance evidence and remaining gaps | [docs/status.md](docs/status.md) |
| Recovery, hardware and operational readiness | [docs/operations.md](docs/operations.md) |
| UI conventions and current workspace directions | [DESIGN.md](DESIGN.md) |
| Feature contracts (documents, parties, payments, dates, quotes, identity) | [docs/specs/](docs/specs/) |
| Active POS refinement plan, evidence and next phase | [docs/refinement/pos-source-refinement-plan.md](docs/refinement/pos-source-refinement-plan.md) |
| UX simplification program and multi-CLI (Codex/Muse/Grok) workers | [docs/ux-simplification/README.md](docs/ux-simplification/README.md) |

## Runtime and navigation

- `frontend/`: React + TypeScript, TanStack Router/Query and Vite+. Browser requests use `/api` through the development proxy.
- `backend/`: Rust + Axum + SQLx, with PostgreSQL. The API owns authorization, business validation and transactional posting.
- Start development using [Isolated manual runtime](docs/development.md#isolated-manual-runtime): disposable PostgreSQL, owner bootstrap/API, then frontend in separate terminals. Follow its prerequisites, ports, environment and cleanup instructions exactly.
- Existing database port **5433**, services **5173/8080** and `backend/.env` are protected. API/bootstrap startup applies migrations; do not use them against the protected database.
- Graphify's local map is `graphify-out/graph.json`; follow [Code navigation with Graphify](docs/development.md#code-navigation-with-graphify). GraphQL/GraphiQL is not configured; use the HTTP API contract above.

## Working rules

- Inspect relevant source, types and documentation first. Keep changes scoped; preserve unrelated work.
- For frontend UI work, read [DESIGN.md](DESIGN.md) and the affected workspace direction before editing. Classify the page family, inspect `frontend/components.json` and the installed primitive, then use the shared layout, density and state rules. Add a named shared variant before repeating feature-level restyling; document intentional exceptions. Update design guidance when behavior changes, and retest the affected control at desktop and phone sizes.
- Use explicit types, descriptive names and meaningful error handling. Keep secrets in environment configuration.
- Preserve migrations, generated-file boundaries and the financial/stock invariants in the architecture and policies. Verify graph findings against current source.
- Before finishing, run `./scripts/verify-local.sh` for all normal checks, or `./scripts/verify-local.sh focused BASE` for conservative affected lanes using an explicit reviewed base. Use `./scripts/verify-local.sh full` when full local validation is required; critical/shared/unknown focused changes fall back to this full gate. Main/merge-group/release CI always retains the full suite and both audits. Follow [Automated checks](docs/development.md#automated-checks) and [CI routing and release policy](docs/ci-verification.md); report the base, selected lanes, failures and skipped checks honestly. A focused pass is not full validation.
- The normal verification also runs Google's `DESIGN.md` linter through `pnpm run design:lint` and the official shadcn lint rules through `pnpm run lint` in `frontend/`. Keep YAML design tokens aligned with `frontend/src/index.css` and shared component styles. The Google linter checks document structure and token references; shadcn lint checks source styling against the installed components with a zero-warning gate. Keep exceptions narrow and explained at their source. Browser review checks actual rendering and interaction.
- For each task, check the relevant current document above, then current source and tests. Treat dated evidence in [status](docs/status.md) as bounded observations; distinguish code, automated tests, browser checks, and production acceptance.
- Update the relevant documentation when behavior or procedures change; keep detailed explanations there rather than expanding this file.
- Use Conventional Commits when committing. Handoffs/PRs include a two-sentence summary, exact verification commands and any new environment variables.

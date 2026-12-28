# Repository guide

Khanect Kawave is a browser-based staff POS and accounting product for independent shops in any country: sales, purchasing, inventory and financial records. This file is the entry point for agents. Read the doc that matches your task before searching broadly.

## Where to look

| Task or question | Read |
| --- | --- |
| What the product is, scope, owner decisions | [docs/product.md](docs/product.md) |
| What exists now, open backlog, release history | [docs/status.md](docs/status.md) |
| Dependency upgrades: what is waiting or held | [docs/status.md](docs/status.md), follow-up DEP-1 |
| Source layout, routes, posting model, invariants, migration numbers | [docs/architecture.md](docs/architecture.md) |
| Setup, isolated runtime, env vars, scripts, verification and CI | [docs/development.md](docs/development.md) |
| HTTP routes, payloads, auth, permissions, errors | [docs/api.md](docs/api.md) |
| Binding business, accounting and stock rules | [docs/policies.md](docs/policies.md) |
| Production topology, automatic and manual release, backups, managed-business upgrade, hardware | [docs/operations.md](docs/operations.md) |
| UI tokens, typography, shapes, component choice, calm-flow rules, words | [DESIGN.md](DESIGN.md) |
| Shell, navigation dock, shared compositions, per-workspace screen rules | [docs/workspaces.md](docs/workspaces.md) |
| Feature contracts | [docs/specs/](docs/specs/), listed below |

| Spec | Governs |
| --- | --- |
| [platform.md](docs/specs/platform.md) | Accounts and lifecycle, capabilities, idempotency, error envelope, business context, session fencing |
| [documents.md](docs/specs/documents.md) | Frozen `RenderDocument` snapshot, numbering, document dates, Simple/Detailed visibility |
| [document-delivery.md](docs/specs/document-delivery.md) | PDF artifacts, renderer, delivery queue, email transport, reminders |
| [quotes.md](docs/specs/quotes.md) | Quote revisions, customer links, approve/decline |
| [payments-credits.md](docs/specs/payments-credits.md) | Credit notes, document balances, allocation |
| [transaction-dates.md](docs/specs/transaction-dates.md) | Backdated posting, the shop's business date |
| [parties.md](docs/specs/parties.md) | Customer/supplier profile, entity type and contact fields |
| [integrations.md](docs/specs/integrations.md) | API keys, connected apps (OAuth 2), the public API, webhooks sent and received, the assistant address (MCP) |
| [ai.md](docs/specs/ai.md) | AI answers: who pays, plans and questions, own keys, look-ups, what leaves the server, the answer stream |

`README.md` is the short human overview.

## Runtime and navigation

- `frontend/`: React + TypeScript, TanStack Router/Query, Vite+. Browser requests use `/api` through the development proxy. Vite+'s own agent guide and docs ship at `frontend/node_modules/vite-plus/AGENTS.md` and `frontend/node_modules/vite-plus/docs/`; `vp run <name>` runs a `package.json` script or `vite.config.ts` task.
- `backend/`: Rust + Axum + SQLx with PostgreSQL. The API owns authorization, business validation and transactional posting.
- Start development with the [isolated manual runtime](docs/development.md#isolated-manual-runtime): disposable PostgreSQL, owner bootstrap/API, then frontend, in separate terminals. Follow its ports, environment and cleanup steps exactly.
- **Protected:** database port **5433**, services **5173/8080** and `backend/.env`. API/bootstrap startup applies migrations; never run them against the protected database. Stop processes by PID, never by name pattern.
- Graphify's local map is `graphify-out/graph.json`. For a codebase question, read the matching doc above, then use Graphify before your first broad search (`graphify def`, `callers` or `importers` for a precise lookup, `graphify query` for a broad one), and pass this rule to subagents that explore code; see [Code navigation with Graphify](docs/development.md#code-navigation-with-graphify). Verify graph findings against current source. There is no GraphQL; use the HTTP API.

## Working rules

- Inspect relevant source, types, tests and the matching doc first. Keep changes scoped; preserve unrelated work.
- Frontend UI work: read [DESIGN.md](DESIGN.md) and the affected [workspace direction](docs/workspaces.md), classify the page family, inspect `frontend/components.json` and the installed primitive, and follow the calm-flow rules. Add a named shared variant instead of repeating feature-level restyling; document intentional exceptions. Retest the changed control at desktop and phone sizes.
- Use explicit types, descriptive names and meaningful error handling. Keep secrets in environment configuration.
- Preserve migrations (see [Migrations](docs/architecture.md#migrations) before adding one), generated files (`routeTree.gen.ts`) and the financial/stock invariants in [architecture](docs/architecture.md#data-invariants) and [policies](docs/policies.md).
- Changes to financial or stock invariants, migration contracts or DESIGN.md rules not covered by an [owner decision](docs/product.md#owner-decisions) need the owner's approval first.
- Distinguish code, automated tests, browser checks and production acceptance when reporting.

## Verification

- Before finishing run `./scripts/verify-local.sh` (normal), `./scripts/verify-local.sh focused BASE` (affected lanes against an explicit reviewed base) or `./scripts/verify-local.sh full` (all integrations and audits). Critical, shared or unknown paths in focused mode fall back to full. A focused pass is not full validation. Details: [Verification and CI](docs/development.md#verification-and-ci).
- Normal checks include `pnpm run design:lint` (Google DESIGN.md linter + token check against `frontend/src/index.css`) and `pnpm run lint` (shadcn rules, zero warnings) in `frontend/`. Keep exceptions narrow and explained at their source.
- Report the base, selected lanes, failures and skipped checks honestly.

## Before pushing or deploying (important)

Pushing `main` deploys production: CI builds the release and the [automatic deployer](docs/operations.md#automatic-deploys) installs any migration-free release within minutes. A green CI run only proves the build and tests; it does not make a release production ready. Commit locally at any time, but push or deploy only when every step below is done, in this order:

1. **Merge.** Every work branch is merged into `main`, conflicts are resolved by keeping both sides' intent, and no needed work is left on another branch.
2. **Clean up.** Remove agent and task worktrees (`git worktree list` shows only the main checkout), delete merged branches locally and on the remote, and leave no stashes. Remove temporary, scratch, debug and unused files from the tree and any staging files on the VPS. Containers you did not create stay.
3. **Review.** Read the whole change against the production commit (`git diff <production sha>..main`; the production commit is in [status](docs/status.md#current-production-release)). For large changes, use reviewer subagents per area. Check it against the [invariants](docs/architecture.md#data-invariants), [policies](docs/policies.md) and DESIGN.md, and fix findings before pushing.
4. **Test.** `./scripts/verify-local.sh full` passes on the final commit; rerun it after any fix. Explain any rerun of a flaky test.
5. **Verify.** Check changed screens and flows in the [isolated runtime](docs/development.md#isolated-manual-runtime) at desktop and phone sizes. Report anything not checked.
6. **Document.** Update the owning docs and the status backlog, then push once.

A release that adds or changes a migration still follows the [manual release](docs/operations.md#manual-release) after these steps.

## Keeping docs current

- Update the doc that owns the topic when behavior or procedures change; do not create new plan, evidence or handoff files. Open work goes in the [status backlog](docs/status.md#open-backlog); a release adds one row to [release history](docs/status.md#release-history).
- Docs hold current facts. Dated verification logs, test counts and session notes belong in commit messages or PR descriptions, not in docs.
- New feature contracts extend an existing spec in `docs/specs/`; add a new spec only for a new domain, and list it in the table above.

## Commits and handoffs

Use Conventional Commits. Handoffs and PRs include a two-sentence summary, the exact verification commands run and any new environment variables.

# Development and verification

## Requirements

- Rust stable with `rustfmt` and `clippy` (the backend uses the Rust 2024 edition; verified with Rust 1.98.1).
- Node.js 26.10.0 (`frontend/.node-version`) and pnpm 12.6.0 (`frontend/package.json` pins the package manager).
- Docker with `postgres:18.6` for integration tests and isolated runtime.
- PostgreSQL client tools (`psql`, `pg_dump`, `createdb`, `dropdb`) for recovery rehearsal only.
- `cargo-audit` for RustSec dependency scanning (install with `cargo install cargo-audit --locked` if missing).

Install frontend dependencies from `frontend/` with `pnpm install --frozen-lockfile`. Keep both application lockfiles. Vite+ bundles its matching Vitest version; do not bump the Vitest override independently of Vite+.

`backend/rustfmt.toml` uses the Rust 2024 parser and formatting style. The API and bootstrap load `.env` before creating Tokio's worker threads; keep that order when changing startup code.

The pnpm workspace pins Vite+ core and the bundled Vitest runner together. See dependency maintenance below for upgrade rules and measurement limits.

React Compiler is configured through Vite's Babel plugin in annotation mode. Only components or hooks with a `"use memo"` directive are compiled; profile and test each additional opt-in before widening coverage.

For Vite+ upgrades, run `vp migrate` with the target Vite+ CLI before `pnpm up --latest` so the catalog and bundled Vitest stay aligned. The workspace's exact Vite+ 1.0.0 release-age exceptions allow frozen installs while that release is new; remove them when pnpm's age policy no longer needs them.

## Code navigation with Graphify

The local code map lives at `graphify-out/graph.json`. If that file and the `graphify` CLI are available, run these from the repository root:

```sh
graphify query "architecture development frontend backend" --budget 1500
graphify query "posting" --dfs --budget 1500
graphify explain "Posting model"
```

Use labels present in the graph when narrowing queries; `graphify path "Node A" "Node B"` traces relationships between exact node labels. Follow returned source locations and verify them against current files: the map can be stale or incomplete. If the CLI/map is unavailable or a query finds nothing, use `rg` and the documentation index in [README](../README.md). Do not rebuild the graph just to answer a navigation question.

Graphify is a development navigation tool, not an application service. This repository has no GraphQL endpoint or GraphiQL explorer; its HTTP API is described in [API contract](api.md).

## Protected local state

The existing PostgreSQL on **5433**, services on **5173/8080**, and `backend/.env` are protected. The API and bootstrap automatically apply migrations at startup. Do not point newer binaries at that database, copy over its environment file, or rerun bootstrap on an existing shop.

`backend/docker-compose.yml` and `.env.example` describe the existing local convention; they are **not the acceptance-test setup below**. No production credentials or default owner account are supplied.

## Automated checks

The full suite includes real PDF rendering. Set
`KHANECT_DOCUMENT_RENDERER_EXECUTABLE` to an absolute regular Chrome/Chromium
executable (on this Mac, `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`).
An absent or symlinked executable fails before running the suite. Optionally set
`KHANECT_DOCUMENT_PDF_EVIDENCE_DIR` to an owned capture directory; otherwise the
script creates a temporary directory and reports its location. These are existing
test/renderer settings, not production signup or email enablement.

From the repository root, run all local checks with one command:

```sh
./scripts/verify-local.sh        # Format, lint, types, unit tests and frontend build
./scripts/verify-local.sh full   # Also dependency audits and isolated database tests
./scripts/verify-local.sh focused BASE  # Conservative affected lanes; not full validation
```

A versioned `pre-push` hook runs the normal checks before every push. Enable it once per clone with `git config core.hooksPath .githooks`; skip it in an emergency with `git push --no-verify`. Commits are not checked.

The script uses frozen frontend dependencies. In normal mode the backend, frontend and Python lanes run concurrently; each lane stops at its own first failure, the buffered backend and Python output is printed at the end with a per-lane status line, and any failed lane fails the run. `full` mode runs the lanes in order and stops at the first failure. Its `pnpm run design:lint` step validates the root `DESIGN.md` against Google's pinned `@google/design.md` format: structural errors fail the run, while warnings are reported. It then runs `qa/check-design-tokens.ts`, which compares the documented light/dark colors (including alpha) and base radius with `src/index.css` using Google's color parser. Keep both aligned when changing a token, then inspect the affected UI in the browser. The comparison covers the documented subset, not every Tailwind utility or rendered state. Do not export the partial token set over the installed Tailwind theme. The `full` mode requires Docker and `cargo-audit`; its ignored Rust tests create and clean up their own disposable database containers. Neither mode starts the manual development runtime or reads `backend/.env`. The individual commands below remain useful while fixing a specific failure.

`pnpm run lint` also runs the official `@shadcn/lint` rules through Vite+'s Oxlint: component restyling, raw colors, arbitrary values, inline styles, unknown classes, and dynamically built component classes. The initial audit found 590 warnings across 67 source files; normal lint now has a zero-warning gate. The installed `src/components/ui/` primitives own their own appearance, so restyling, arbitrary-value, and dynamic-class rules are disabled there, as recommended by the linter's adoption guide. Feature code uses named variants for repeated presentation. The exact-name unknown-class allowlist in `vite.config.ts` is limited to selectors verified in imported authored CSS and the installed Sonner `toaster` hook; it has no wildcard or blanket rule disable. Catalog label and invoice print retain one-line exceptions for dynamic `@page` rules that depend on selected or measured paper dimensions. Review those exceptions before changing print behavior. Both linters inspect source text; browser review remains necessary for hierarchy, responsive layout, keyboard use, dark mode, and RTL.

The device paging regression and local query comparison run in an owned disposable PostgreSQL container: `cd backend && cargo test live_tests_device_paging -- --ignored --nocapture`. It inserts 250 synthetic sold devices, compares 200 individual detail loads with one batched list, and checks pages, filters, warranties, and role redaction. Its elapsed times are local diagnostic samples; use the browser Performance panel and representative shop data before drawing conclusions about real user latency.

The register paging regressions use owned disposable databases: `cd backend && cargo test live_tests_sales_work_paging -- --ignored --nocapture`, `cargo test live_tests_warranty_claim_paging -- --ignored --nocapture`, and `cargo test live_tests_document_paging -- --ignored --nocapture`. They insert more than 200 synthetic rows to check older-record search, page boundaries and complete linked return history. These fixtures prove query behavior; the isolated manual preview has no representative shop population for browser latency claims. Profile populated routes with Chrome Performance and inspect actual database plans with `EXPLAIN (ANALYZE, BUFFERS)` before adding indexes or virtualization.

From `backend/`:

```sh
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo audit
cargo test
cargo test -- --ignored --test-threads=1
```

`cargo test` runs unit tests without a live database. Ignored tests own disposable containers named `khanect-live-test-pg-*`, random loopback ports and no shared volumes. Caller-owned guards clean up on success or unwind. Docker access is required. Never treat the name prefix alone as permission to remove a container created by another run.

From `frontend/`:

```sh
pnpm exec tsc -b
pnpm run typecheck
pnpm run lint
pnpm run design:lint
pnpm exec vp fmt --check
pnpm exec vp test --run --maxWorkers=60% --exclude=src/features/sell/sell-workspace.test.tsx
pnpm exec vp test --run src/features/sell/sell-workspace.test.tsx
pnpm run build
```

Frontend test files run in parallel (`bash scripts/ci-checks.sh frontend` runs both test commands concurrently; the whole normal gate takes about 75–80 seconds on a 10-core Mac). The long Sell suite runs in its own process beside the rest, which finishes sooner than one shared pool. Parallel files share one Node process, so `src/test/setup.ts` keeps `BroadcastChannel` delivery inside each test file; otherwise one file's login/logout notice re-checks the session in another. Long suites are split by scenario so no single file holds up the run; the Money workspace suites share `money-workspace-test-support.tsx` and, where they observe the form, `money-workspace-test-observers.tsx`. Async queries wait up to 10 s and tests up to 30 s (`src/test/setup.ts`, `vite.config.ts`) to absorb parallel CPU load. `pnpm run build` creates `frontend/dist/`; it does not deploy it. [CI routing and release policy](ci-verification.md) defines focused checks, full merge/release gates, independent lanes and isolated integration shards. A narrow focused pass omits dependency audits and must not be reported as full; GitHub audits both lockfiles on every run. Critical/shared/unknown focused changes invoke the full local gate and require all its prerequisites.

From repository root:

```sh
python3 -m unittest discover -s scripts/tests -v
```

Recovery integration needs its own isolated server; see [Operations](operations.md). Current results and acceptance limits are in [Status](status.md).

## Isolated manual runtime

Use three terminals and unused ports **55200 / 18100 / 15200**. If any port is occupied, choose different isolated ports consistently; do not stop an incumbent service. Keep both app processes foreground.

**Terminal 1, repository root — build and create a new disposable database:**

```bash
cargo build --manifest-path backend/Cargo.toml --bins
CONTAINER="$(docker run -d --name "khanect-sandbox-$$" \
  -e POSTGRES_USER=khanect -e POSTGRES_PASSWORD=sandbox-only \
  -e POSTGRES_DB=khanect -p 127.0.0.1:55200:5432 postgres:18.6)"
printf 'Owned container: %s\n' "$CONTAINER"
docker exec "$CONTAINER" pg_isready -U khanect
```

Wait until `pg_isready` succeeds before bootstrap. Retain this terminal and exact container ID for cleanup. Do not reuse an existing container or volume.

**Terminal 2, Bash at repository root — isolated dotenv, owner bootstrap and API:**

```bash
ROOT="$(pwd)"
RUNTIME="$(mktemp -d)"
printf '# Deliberately isolated dotenv file\n' > "$RUNTIME/.env"
export DATABASE_URL='postgres://khanect:sandbox-only@127.0.0.1:55200/khanect'
export BIND_ADDR='127.0.0.1:18100'
export ALLOWED_ORIGINS='http://127.0.0.1:15200'
export COOKIE_SECURE=false
export RUST_LOG=warn
export KHANECT_BOOTSTRAP_USERNAME=sandbox_owner
read -r -s -p 'Disposable owner password (12+ characters): ' KHANECT_BOOTSTRAP_PASSWORD
printf '\n'
export KHANECT_BOOTSTRAP_PASSWORD
(cd "$RUNTIME" && "$ROOT/backend/target/debug/khanect-bootstrap")
unset KHANECT_BOOTSTRAP_PASSWORD
# Continue only after bootstrap succeeds.
(cd "$RUNTIME" && "$ROOT/backend/target/debug/khanect-api")
```

**Terminal 3, `frontend/` — isolated browser server:**

```sh
KHANECT_API_PROXY_TARGET='http://127.0.0.1:18100' \
pnpm exec vp dev --host 127.0.0.1 --port 15200 --strictPort
```

Open `http://127.0.0.1:15200/login` when both processes are ready. To stop: Ctrl+C in API and frontend terminals, then `docker rm -fv "$CONTAINER"` in Terminal 1. Remove only the temporary directory captured as `$RUNTIME` in Terminal 2 after stopping the API. **All sandbox business data is disposable.** Inspect exact ownership if a terminal/tool crashes; never prune broadly.

Bootstrap creates the first owner only and fails if a user exists. Normal sign-in does not bootstrap. `/api/health` proves process liveness; `/api/ready` also probes database/schema readiness. `/api/openapi.json` covers probes only; the business contract is [documented separately](api.md).

For an isolated owner account, `scripts/seed-brand-logos.sh` previews local Mobitron logo mappings without writing. After reviewing preview, run `scripts/seed-brand-logos.sh --apply --username <sandbox-owner> --password-file <sandbox-password-file>` against the isolated API on 18100 (allowed origin 15200); existing logos stay unchanged unless `--force` is added. Script reads the local Mobitron asset directory only; it never targets protected services. SVG seeds require macOS `sips` or ImageMagick `magick` (in that order): script rasterizes them to PNG (up to 320 pixels, preserving class-based logo colors) before upload; apply fails if rasterizer is unavailable or conversion fails. API uploads still accept sanitized SVG.

### Account-entry preview

After isolated runtime startup, open `/login` for connected authentication. Legacy installations continue to use the CLI-bootstrap account. Managed `/signup` follows server lifecycle readiness and registration/mail configuration; an accepted signup request does not claim completed account creation or inbox delivery. Purpose-bound `/setup`, `/reset` and `/invite` links use server validation and keep fragment tokens only in memory after removing them from browser history. Managed owners with incomplete stored onboarding enter `/onboarding` to save business contacts and print defaults; completed and legacy accounts enter Home. Registration and external mail remain closed unless explicitly configured. Keep disposable credentials private and do not reuse them in production.

If recommended ports are occupied, allocate fresh loopback ports consistently as described above. The account-entry review used a newly owned database on 55201 with API/frontend on 18100/15200; incumbent database on 55200 stayed untouched. Runtime logs and captured ownership are under `/tmp/khanect-signup-preview-20261001/` on the review machine. These are ephemeral diagnostics, not seed data or portable startup configuration.

## Reference Catalog profiles

`scripts/fixtures/reference-catalog.json` contains 36 manufacturer model families across nine brands, 44 sellable options, five immediate services, five fictional customer names and six fictional suppliers. Color/storage options belong to variants; shared technical specifications belong to the model. Sources in each model point to manufacturer specifications. Configurations are reference examples and still require comparison with the actual regional device. Sample barcodes are unique internal `KPOS-<SKU>` Code 128 values, never invented manufacturer GTINs. Individual device IMEIs and serials stay on existing device records.

The nine brand images and eleven Apple model photos under `frontend/public/catalog-assets/` are copied from the local Mobitron project; its `logos-oppo.svg` and `logos-vivo.svg` wordmarks are rasterized to PNG for upload. The similarly named `oppo.svg` tagline and `vivo.svg` account icon are not brand marks. The fixture uses the same model reference photo across its color/storage options. These are model references, not color-specific photography. Other models explicitly show missing media until a real photo is added. Media is uploaded through the authenticated API so permission checks and the existing image manager apply.

The loader previews by default and accepts only the isolated API on 18100, origin 15200 and a signed-in `sandbox_owner` session. Export the local browser's cookies to a private, mode-0600 JSON file with a `cookies` array; do not commit or print session values. Then run:

```sh
python3 scripts/load_reference_catalog.py --session-file <private-local-session-file>
python3 scripts/load_reference_catalog.py --session-file <private-local-session-file> --apply --evidence-dir verification/current/catalog-profile-20260930
```

Apply renames only the known `DEMO-001` through `DEMO-010` sample masters, preserves their IDs and device tracking, imports missing options and parties using server preview/commit, and renames known demo services and supplier. Existing unrelated customer records are preserved. Before applying, it saves a master-data snapshot when an evidence directory is provided. Posted document line snapshots stay unchanged. Reruns skip existing SKUs and media. The loader creates no purchases, stock, sales, balances, payments or journals. Delete the private session file afterwards. No new environment variables are required.

Identifier semantics follow [Shopify's variant SKU guidance](https://help.shopify.com/en/manual/products/details/sku?section=Desktop), [Odoo's individual serial tracking](https://www.odoo.com/documentation/19.0/applications/sales/point_of_sale/shop/serial_numbers.html) and [GSMA's IMEI definition](https://www.gsma.com/get-involved/working-groups/terminal-steering-group/imei-database/). Catalog creation remains separate from receiving actual units into inventory.

## Configuration behavior

Backend uses dotenv from its working directory before reading `DATABASE_URL`, `BIND_ADDR`, `ALLOWED_ORIGINS`, `COOKIE_SECURE`, `SESSION_TTL_SECS` and `RUST_LOG`. A local empty `.env` prevents discovery of an ancestor file. Explicit environment values take precedence. Binds must be loopback; wildcard/LAN binds are rejected.

Frontend development defaults to 5173 with API target 8080. The isolated example overrides both. Existing defaults are not permission to replace a running service. Live DB tests do not use the protected user environment file.

## Fictional workflow sample data

After starting the isolated manual runtime, populate it through the public API:

```sh
python3 scripts/load_sample_data.py --username <sandbox-owner> --password-file <sandbox-password-file> --transactions
```

The loader only accepts loopback ports 15200 or 18100; it cannot target the protected services. CSV fixtures under `scripts/fixtures/` contain five fictional customers, five suppliers and 15 products/variants (five serialized and ten quantity items). Without `--transactions`, it imports master records only. With the flag, it also sets missing sample prices, opens a current-month period if needed, receives five fictional purchases, posts five credit sales and allocates one bank-transfer customer receipt. It does not make external payments. Stable idempotency keys protect reruns; a later period or edited payload can correctly conflict rather than silently repost. Existing records and pricing are not overwritten. The CSV files can also be used to exercise the import preview UI.

## Dependency maintenance

The 3 October consolidation removed the unused `shadcn` generator package from
application dependencies. Its dependency chain included the unpatched
[braces stack-exhaustion advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm).
The installed components remain source files; `@shadcn/lint` remains enabled.
The shared stylesheet is now `frontend/src/styles/shadcn.css`, copied from
`shadcn@4.21.0/dist/tailwind.css` and formatted with the repository formatter.
Its upstream SHA-256 is
`bc7d83425702955b4cb67cb14ede9d603f9d912376d57a2d81d661094d2a782a`;
the adjacent `shadcn.LICENSE.md` preserves the MIT license. Compare the built CSS
and review affected browser screens when updating this stylesheet. Generator
commands are maintenance tools; review their current dependency advisories before
running them on demand rather than adding the generator to application runtime
dependencies.

As checked on 29 September 2026, the project used Node.js 26.10.0, pnpm 12.6.0, Vite+ 1.0.0 (bundled Vite 8.3.1 and Vitest 5.0.1), Rust 1.98.1 with the 2024 edition, and PostgreSQL 18.6. The lockfiles and current manifests are authoritative when these versions change. PostgreSQL 19 Beta 4 was tested only in disposable containers; the configured development database remains on stable 18.6.

Keep Vite+ core and its Vitest override at matching versions. For an upgrade, run the [Vite+ migration procedure](https://viteplus.dev/guide/upgrade-project) before updating packages, then check `pnpm exec vp toolchain vitest`, `pnpm outdated --json`, `pnpm audit --json`, `cargo update --verbose --dry-run`, and `cargo audit` in the relevant package directories. Run the automated checks above afterward. React Compiler is annotation-only; profile an additional component before opting it in.

The 29 September audit found no newer direct frontend packages and no npm or RustSec advisories. Synthetic trials measured smaller initial referenced assets after automatic Rolldown splitting and lower render time for a compiled party row and cached RecordsTable column presentation. Those local measurements are diagnostic, not proof of real browser speed; profile representative shop data and query plans before changing paging, indexes or bundle strategy. The paged Devices, Sales planning, Warranty claims and document registers have owned-database tests for older rows.

### Configured document runtime at API startup

The API entrypoint constructs `DocumentRuntime` once after `AppState`, then uses `app_with_document_runtime` for the same staff/public router and middleware. Tests using `app()` remain deterministic and do not read ambient renderer configuration or start workers. Invalid explicit document configuration stops startup with a generic diagnostic before background jobs begin.

`KHANECT_DOCUMENT_RENDERER_EXECUTABLE` is an optional absolute, nonsymlink Chrome/Chromium executable path. A configured renderer supports HTTP PDF exports even while mail/provider transport is unconfigured. Absent `KHANECT_DOCUMENT_DELIVERY_ENABLED` (or `false`/`0`) keeps the document worker disabled. Explicit `true`/`1` additionally requires the renderer and valid existing lifecycle mail configuration/key. Local document capture uses the existing local spool configuration and requires loopback app URL with secure-cookie mode disabled; Resend uses the existing shared provider settings/quota. No credential values, sender provisioning or external delivery are performed merely by runtime construction.

When explicitly enabled, one document worker starts after the API listener binds. Ctrl+C stops further document units and permits an active bounded dispatch to persist its result; startup retains the same renderer/transport dependencies for HTTP and worker use. After HTTP shutdown, the API waits up to90seconds for the worker, then cancels a stuck task; committed emission markers retain uncertain recovery semantics and never authorize automatic resend. Configure and exercise this only in an owned disposable runtime until combined checks, independent review and delivery acceptance pass.

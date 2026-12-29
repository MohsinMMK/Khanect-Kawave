# Development and verification

Local setup, runtime, configuration, scripts and the verification/CI contract. Product scope is in [product](product.md); API contract in [API](api.md); operations, releases and upgrades in [operations](operations.md).

## Requirements

| Tool | Version source | Notes |
| --- | --- | --- |
| Rust stable + `rustfmt`, `clippy` | `backend/Cargo.toml` (`edition = "2024"`); CI pins Rust 1.101.0 (`dtolnay/rust-toolchain`, by the commit of its `1.101.0` branch) | `backend/rustfmt.toml` uses the 2024 style. |
| Node.js | `frontend/.node-version` (26.15.1) | CI reads the same file through `pnpm/setup`. |
| pnpm | `packageManager` in `frontend/package.json` (`pnpm@12.31.0`) | Install with `pnpm install --frozen-lockfile` from `frontend/`. CI's `pnpm/setup` reads the same field. |
| Docker + `postgres:18.6` | `backend/src/test_support.rs`, `backend/docker-compose.yml` | Integration tests and the isolated runtime. |
| PostgreSQL client tools (`psql`, `pg_dump`) | — | Backup/restore rehearsal only. |
| `cargo-audit` | `cargo install cargo-audit --locked` | Required by `verify-local.sh full` and the security lane. |
| `gitleaks` 8.30 | `brew install gitleaks`; CI downloads a pinned release | Secret scan. Required by `verify-local.sh full` and the security lane; the pre-commit hook warns without it. |
| Chrome/Chromium | absolute regular executable | Required by `verify-local.sh full` (PDF tests and browser journeys). |

- Keep both lockfiles (`backend/Cargo.lock`, `frontend/pnpm-lock.yaml`).
- `frontend/pnpm-workspace.yaml` pins Vite+ core and its bundled Vitest together (`vitest@*` override). Do not bump Vitest independently.
- The build has no Babel pass and no React Compiler. Adding either needs a measured gain first.
- The API and bootstrap load `.env` before creating Tokio worker threads. Keep that order when changing startup code.

## Protected local state

- The existing PostgreSQL on **5433**, services on **5173/8080**, and `backend/.env` are protected.
- API and bootstrap apply migrations automatically at startup. Do not point newer binaries at the protected database, copy its environment file, or rerun bootstrap on an existing shop.
- `backend/docker-compose.yml` and `backend/.env.example` describe that existing local convention. They are **not** the acceptance-test setup. No production credentials or default owner account are supplied.
- Live DB tests never read `backend/.env`; they create their own containers.
- Frontend dev defaults (port 5173, API target 8080) are not permission to replace a running service.
- Stop processes by exact PID or container ID; never by name pattern.

## Code navigation with Graphify

The local code map is `graphify-out/graph.json`. If that file and the `graphify` CLI exist, run from the repository root:

For a precise lookup, use the short commands first. They answer with `file:line` and cost far less than `query`:

```sh
graphify def apiRequest                        # where it is defined
graphify callers resolve_price                 # every call site, then an rg cross-check
graphify callees prepare_lines                 # what it calls
graphify chain prepare_lines resolve_price     # shortest call path
graphify importers frontend/src/lib/api.ts     # files that import it
graphify tests apiRequest                      # tests that exercise it
graphify outline backend/src/tenancy.rs        # the file's symbols with lines
graphify section "Data invariants"             # print one Markdown section
```

For a broad question that spans files:

```sh
graphify query "architecture development frontend backend" --budget 1500
graphify query "posting" --dfs --budget 1500
graphify query "tenancy" --seed backend/src/tenancy.rs --budget 1500   # start from a known file or node
graphify explain "Posting model"
graphify path "Node A" "Node B"   # exact node labels
graphify affected "AppError"      # what depends on this node
```

- A name defined in several places is ambiguous: pass `FILE:NAME` (for example `backend/src/domain/sale.rs:post_sale`).
- Query with names that appear in the code or docs, not full sentences; a sentence matches unrelated helpers and tests. Exit code 3 means the name matched several nodes (candidates are listed) and 4 means no match.
- The map can be stale or incomplete. Verify every returned location against current files. It does not include uncommitted edits until `graphify update .` runs.
- If the CLI or map is missing, or a query finds nothing, use `rg` and the index in [README](../README.md). Do not rebuild the graph just to answer a navigation question. Linked worktrees have no map of their own, so use `rg` there or query the main checkout's map with `--graph`.
- `.graphifyignore` keeps generated code, fixtures and shipped images out of the map. After changing it, run `graphify update . --force` once.
- A few large TypeScript files (`lib/api.ts`, `lib/types.ts`) hit parser errors in Graphify's extractor, not in `tsc`. Most of their symbols are still mapped; if `def` misses a name from them, use `rg`.

Set up once per clone, after `core.hooksPath` (see [Verification and CI](#verification-and-ci)):

```sh
uv tool install "graphifyy[sql]"   # the sql extra indexes backend/migrations
graphify install --platform claude # add --platform codex for Codex
graphify update . --force          # build the code map, no model or API key
graphify hook install
graphify hook status
```

Keep `core.hooksPath` the relative `.githooks`: `graphify hook install` and `hook status` refuse an absolute path whose letter case differs from the checkout's.

`hook install` writes `post-commit`, `post-checkout`, `post-merge` and `post-rewrite` into `.githooks/` and creates `.gitattributes`. They hold this machine's Python path and `graph.json` is git-ignored, so list those five paths in `.git/info/exclude` and do not commit them. The hooks rebuild the code map in the background without a model, skip linked worktrees, log to `~/.cache/graphify-rebuild.log` and can be skipped once with `GRAPHIFY_SKIP_HOOK=1`. Docs are re-read structurally the same way; `/graphify . --update` adds model-inferred links and is optional.

Optional Claude Code search reminder: add the `graphify hook-guard search` (`Bash|Grep`) and `graphify hook-guard read` (`Read|Glob`) `PreToolUse` hooks to your own `.claude/settings.local.json`. Do not run `graphify claude install` here: it adds a root `CLAUDE.md` and a tracked `.claude/settings.json`, and this repository keeps agent rules in `AGENTS.md`.

To upgrade: `uv tool upgrade graphifyy`, rerun `graphify install` for each platform, then rerun `graphify hook install` if `graphify hook status` says out of date.

- Graphify is a development tool. There is no GraphQL endpoint or GraphiQL; the HTTP API is in [API contract](api.md).

## Isolated manual runtime

Use three terminals and unused ports **55200 / 18100 / 15200** (database / API / frontend). If a port is occupied, choose other isolated ports consistently; never stop an incumbent service. Keep both app processes in the foreground.

**Terminal 1, repository root — build and create a new disposable database:**

```bash
cargo build --manifest-path backend/Cargo.toml --bins
CONTAINER="$(docker run -d --name "khanect-sandbox-$$" \
  -e POSTGRES_USER=khanect -e POSTGRES_PASSWORD=sandbox-only \
  -e POSTGRES_DB=khanect -p 127.0.0.1:55200:5432 postgres:18.6)"
printf 'Owned container: %s\n' "$CONTAINER"
docker exec "$CONTAINER" pg_isready -U khanect
```

Wait until `pg_isready` succeeds. Keep this terminal and the exact container ID for cleanup. Do not reuse an existing container or volume.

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

The empty local `.env` stops dotenv from discovering an ancestor file; explicit environment values take precedence.

**Terminal 3, `frontend/` — isolated browser server:**

```sh
KHANECT_API_PROXY_TARGET='http://127.0.0.1:18100' \
pnpm exec vp dev --host 127.0.0.1 --port 15200 --strictPort
```

Open `http://127.0.0.1:15200/login` when both processes are ready.

**Stop:** Ctrl+C in the API and frontend terminals, then `docker rm -fv "$CONTAINER"` in Terminal 1. After the API stops, remove only the directory captured as `$RUNTIME`. All sandbox business data is disposable. If a terminal crashes, inspect exact ownership; never prune broadly.

**Runtime facts:**

- Bootstrap creates the first owner only and fails if any user exists. Normal sign-in never bootstraps.
- `/api/health` proves process liveness; `/api/ready` also probes database/schema readiness. `/api/openapi.json` covers the probes only.

### Account-entry preview

- `/login` is connected authentication. Legacy installations keep the CLI-bootstrap account.
- `/signup` follows server lifecycle readiness and registration/mail configuration. An accepted signup request does not claim account creation or inbox delivery. Registration and external mail stay closed unless explicitly configured (see [environment variables](#environment-variables)).
- `/setup`, `/reset` and `/invite` links are purpose-bound and validated by the server. Fragment tokens stay in memory only after being removed from browser history.
- Managed owners with incomplete onboarding enter `/onboarding` (business contacts, print defaults). Completed and legacy accounts enter Home.
- Keep disposable credentials private; never reuse them in production.
- Google sign-in locally: in Terminal 2, also export `KHANECT_PUBLIC_APP_URL='http://127.0.0.1:15200'`, `KHANECT_GOOGLE_CLIENT_ID` and `KHANECT_GOOGLE_CLIENT_SECRET` before starting the API. Read the secret with `read -r -s` as for the bootstrap password; it stays in your own shell only, never in a file, the repository or chat. The Google client must list the redirect URI `http://127.0.0.1:15200/api/auth/google/callback` (the Vite proxy forwards it to the API). Google signup also needs `KHANECT_REGISTRATION_ENABLED=true`, but not email. Console setup: [operations](operations.md#google-sign-in).
- Sign-up locally: start `./scripts/e2e-local.sh --serve` with `KHANECT_REGISTRATION_ENABLED=true`, `KHANECT_EMAIL_MODE=local`, `KHANECT_PUBLIC_APP_URL=http://127.0.0.1:15200`, `KHANECT_EMAIL_FROM='Kawave <sandbox@example.test>'`, a fresh `KHANECT_EMAIL_OUTBOX_KEY="$(openssl rand -base64 32)"` and `KHANECT_EMAIL_SPOOL_DIR` set to an empty private folder (`mkdir -m 700`). Every email lands there as a file with its link; let a shop in with `khanect-shop-access` against the runtime’s database.

## Sample and reference data

All loaders target only the isolated runtime (API 18100, origin 15200) and go through the authenticated public API.

| Loader | Use | Guards and effects |
| --- | --- | --- |
| `python3 scripts/load_sample_data.py --username <owner> --password-file <file> [--transactions]` | Fictional workflow data | `--base-url` must be `http://127.0.0.1:15200` or `:18100`. Imports `scripts/fixtures/sample-parties.csv` (5 customers, 5 suppliers) and `sample-catalog.csv` (15 products/variants: 5 serialized, 10 quantity). `--transactions` also sets missing prices, opens a current-month period if needed, posts 5 purchases and 5 credit sales, and allocates one bank-transfer receipt. Stable idempotency keys protect reruns; existing records and prices are not overwritten. |
| `python3 scripts/load_reference_catalog.py --session-file <file> [--apply --evidence-dir <dir>]` | Reference catalog profile | Preview by default. Requires a signed-in `sandbox_owner` owner session exported to a private mode-0600 JSON file with a `cookies` array; delete it afterwards. Apply renames known `DEMO-001`–`DEMO-010` samples (IDs and tracking kept), imports missing options/parties via server preview/commit, uploads media, and saves a master-data snapshot when `--evidence-dir` is given. Reruns skip existing SKUs and media. Creates no purchases, stock, sales, payments or journals. |
| `scripts/seed-brand-logos.sh [--apply --username <owner> --password-file <file> [--force]]` | Brand logos from the local Mobitron asset directory (`MOBITRON_LOGOS`) | Preview by default. `--api-url` must be loopback port 18100. Existing logos stay unless `--force`. SVGs are rasterized to PNG (max 320 px) with macOS `sips` or ImageMagick `magick`; apply fails if neither works. |

Reference fixture (`scripts/fixtures/reference-catalog.json`):

- 36 manufacturer model families, 5 services, 5 fictional customers, 6 fictional suppliers. Colour/storage are variants; shared specs belong to the model. Each model cites manufacturer sources; configurations still need comparison with the actual regional device.
- Sample barcodes are internal `KPOS-<SKU>` Code 128 values, never invented GTINs. Device IMEIs/serials stay on device records.
- Media comes from `frontend/public/catalog-assets/` (brand images and Apple model photos). One model photo is reused across that model's options; other models show missing media until a real photo is added.

## Environment variables

Never print or commit secret values. Boolean flags marked "truthy" accept `1`, `true`, `TRUE` or `yes`.

| Name | Used by | Default | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | `khanect-api`, `khanect-bootstrap`, rehearsal scripts | unset (API runs but `/api/ready` fails) | PostgreSQL URL. Startup applies control migrations, legacy business migrations and seeds. Rehearsal scripts require an allowlisted loopback URL. |
| `BIND_ADDR` | `khanect-api` | `127.0.0.1:8080` | Listen address. Must be loopback; wildcard/LAN binds stop startup. Unparsable values fall back to the default. |
| `ALLOWED_ORIGINS` | `khanect-api` | `http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:8080,http://localhost:8080` | Comma-separated trusted origins. |
| `COOKIE_SECURE` | `khanect-api` | false | Truthy sets Secure cookies. Local email capture requires false. |
| `KHANECT_TRUST_LOOPBACK_PROXY` | `khanect-api` (`auth/extract.rs`) | false | Truthy (`1`, `true`, `TRUE`, `yes`) makes the client IP the right-most `X-Forwarded-For` entry, but only when the TCP peer is loopback. Set it only when the API sits behind a same-host reverse proxy (production Caddy) that overwrites `X-Forwarded-For`. Leave it off for local development and anywhere the API is reachable without that proxy. Drives the login throttle, pre-auth cooldowns and the public-route throttle. Startup logs the effective setting and warns about any other value (such as `True`), which reads as off. |
| `SESSION_TTL_SECS` | `khanect-api` | `43200` (12 h) | Session lifetime; non-positive or invalid falls back to default. |
| `RUST_LOG` | `khanect-api` | tracing default | `tracing_subscriber` env filter. |
| `KHANECT_BOOTSTRAP_USERNAME`, `KHANECT_BOOTSTRAP_PASSWORD` | `khanect-bootstrap` | required | First owner only. Secret password; unset it after bootstrap. |
| `KHANECT_REGISTRATION_ENABLED` | API lifecycle (`auth/lifecycle.rs`) | false | Truthy opens public signup. Never inferred from email settings. |
| `KHANECT_EMAIL_MODE` | API (`email/config.rs`) | `disabled` | `disabled`, `local` or `resend`. Enabled modes fail closed on missing/invalid settings; an invalid email config is recorded and email stays disabled. |
| `KHANECT_PUBLIC_APP_URL` | API: email links, quote approval links, invoice share links, Google redirect URI | empty | Trusted public origin. Must be loopback `http` or `https`. `local` mode requires a loopback URL. Google sign-in uses `{origin}/api/auth/google/callback` as its redirect URI. |
| `KHANECT_GOOGLE_CLIENT_ID` | API (`auth/google.rs`) | unset | Google OAuth web client ID; must end in `.apps.googleusercontent.com`. Set it together with the secret and a valid `KHANECT_PUBLIC_APP_URL` to turn on Sign in with Google. Neither set: Google stays off silently. Only one set, an invalid value or a missing public URL: startup logs a warning ("Google sign-in is off: …") and Google stays off; the API still starts. A valid setup logs "Google sign-in is on". |
| `KHANECT_GOOGLE_CLIENT_SECRET` | API (`auth/google.rs`) | unset | **Secret.** The client secret for that ID; at most 200 printable ASCII characters (as is the ID). |
| `KHANECT_ACCESS_APPROVER_EMAIL` | API (`auth/shop_access.rs`) | unset | Where the new-shop email goes (approve link and access code, [platform spec](specs/platform.md#shop-access)). Needs working lifecycle mail. Unset or mail off: no email, startup logs "new-shop emails are off" and waiting shops are approved with `khanect-shop-access`. An invalid address is logged as a warning and treated as unset. |
| `KHANECT_CONSOLE_TOTP_KEY` | API (`auth/console/factor.rs`) | unset | **Secret.** Base64 of exactly 32 bytes; seals Console authenticator secrets (AES-256-GCM, [platform spec](specs/platform.md#console)). Unset: the Console is off and every `/api/console` route answers 404; startup logs "the Console is off; set KHANECT_CONSOLE_TOTP_KEY to turn it on". An invalid value is logged as a warning ("the Console is off: …", never the value). Set: "the Console is on; add operators with khanect-console". Changing it makes every saved authenticator unreadable, so each operator needs `khanect-console reset-two-factor`. Console mail (setup, email change, alerts) uses the lifecycle email settings and goes out even while signup is closed. |
| `KHANECT_TWO_FACTOR_KEY` | API (`auth/two_factor.rs`) | unset | **Secret.** Base64 of exactly 32 bytes; seals shop two-factor secrets ([platform spec](specs/platform.md#two-factor-sign-in)). Unset or invalid (logged as a warning): new secrets are saved unsealed. Set: every saved secret is sealed at startup. Once set, keep it: without the same key nobody with two-factor on can sign in with a password until the Console resets their authenticator. |
| `KHANECT_BACKUP_STATUS_FILE` | API, Console System page (`auth/console/system.rs`) | unset | Path to a JSON file the [off-server copy](operations.md#off-server-copies) writes after each run: `{"finished_at": RFC 3339 time, "ok": bool, "size_bytes"?: number}`, a regular file of at most 16 KiB that the API can read. The System page shows the last backup as `not_set` (unset), `missing`, `unreadable` (too big, not a file or not that JSON), `failed` (`ok` false), `late` (finished over 36 hours ago) or `ok`. Not a secret. |
| `KHANECT_EMAIL_FROM` | API email | empty | From header; required when enabled. |
| `KHANECT_EMAIL_OUTBOX_KEY` | API email and document delivery | unset | **Secret.** Base64 of exactly 32 bytes; seals the outbox. Required when enabled. |
| `KHANECT_EMAIL_SPOOL_DIR` | API, `local` mode | unset | Capture directory; document emails go to `<dir>/documents`. Required for `local`. |
| `KHANECT_RESEND_API_KEY` | API, `resend` mode | unset | **Secret.** Required for `resend`. |
| `KHANECT_DOCUMENT_RENDERER_EXECUTABLE` | API (`document_runtime.rs`), PDF tests, `verify-local.sh full`, CI integration | unset | Absolute, non-symlink Chrome/Chromium. Enables HTTP PDF exports. |
| `KHANECT_DOCUMENT_DELIVERY_ENABLED` | API (`document_runtime.rs`) | unset = off | `true`/`1` starts the document worker and requires the renderer plus valid email config and key; `false`/`0` off; any other value stops startup. See [document delivery](specs/document-delivery.md). |
| `KHANECT_AI_SEAL_KEY` | API (`ai/`) | unset | **Secret.** Base64 of exactly 32 bytes; seals the shops' own AI keys ([AI](specs/ai.md#a-shops-own-key)). Unset or invalid (logged as a warning): shops cannot add their own key, and saved ones stop working. |
| `KHANECT_AI_OPENAI_KEY` | API (`ai/`) | unset | **Secret.** Kawave's own OpenAI key, for shops on Kawave AI. Unset: Kawave AI is not offered. See [AI keys](operations.md#ai-keys). Never set it on a development machine; use a stand-in on a loopback address. |
| `KHANECT_AI_OPENAI_URL`, `KHANECT_AI_DEEPSEEK_URL` | API (`ai/`) | the provider's own address | Only the provider's own https host or a loopback address for tests; anything else turns that provider off with a warning. |
| `KHANECT_AI_OPENAI_MODEL`, `KHANECT_AI_DEEPSEEK_MODEL` | API (`ai/`) | `gpt-6-luna`, `deepseek-flash` | The model that answers. |
| `KHANECT_INTEGRATIONS_SEAL_KEY` | API (`integrations/`) | unset | **Secret.** Base64 of exactly 32 bytes; seals webhook signing secrets, headers and senders' secrets ([integrations](specs/integrations.md#credentials)). Unset or invalid (logged as a warning): no webhooks are sent and new ones are refused; API keys, connected apps and assistants still work. |
| `KHANECT_MAIL_WEBHOOK_SECRET` | API (`integrations/mail.rs`) | unset | **Secret.** The signing secret (`whsec_…`) Resend shows for the address `/api/hooks/mail`. Unset: that address answers 404. |
| `KHANECT_INTEGRATIONS_DISCOVERY` | API (`integrations/oauth.rs`) | off | `on` announces where apps sign in, at `/.well-known/oauth-*`. Turn it on only where the web server sends those addresses to the API ([connected apps](operations.md#connected-apps)). |
| `KHANECT_WEBHOOK_TEST_RECEIVER` | API (`integrations/address.rs`) | unset | Development only: one loopback `http` origin webhooks may also go to, such as `http://127.0.0.1:15678`. Never set it in production. |
| `KHANECT_PRODUCT_LOOKUPS` | API (`product_lookup/`) | unset = every source whose setting is present, in the order below | Outside sources for Add item's Scan to fill ([product lookups](#product-lookups)). `off` or `none`: shop records only. Otherwise a comma list of source ids sets which are asked and their merge priority; a listed source whose setting is missing, or an unknown id, is logged as a warning and skipped. Startup logs the sources in use ("Scan to fill asks shop records, then merges …" or "Scan to fill reads shop records only"). |
| `KHANECT_TAC_DATABASE_FILE` | API, `tac_file` source | unset | Path to a TAC list CSV read once at start (at most 64 MB): a `tac` column with brand and model columns, such as Osmocom's export or `tac,brand,model`. An unreadable or unrecognised file is logged as a warning and the source is off. Not a secret. |
| `KHANECT_HICELLTEK_KEY` | API, `hicelltek` source | unset | **Secret.** HiCellTek IMEI TAC API key. Unset: the source is off. |
| `KHANECT_ICECAT_USERNAME` | API, `icecat` source | unset | Open Icecat account username (free registration). Unset: the source is off. Not a secret. |
| `KHANECT_UPCITEMDB_KEY` | API, `upcitemdb` source | unset | **Secret.** UPCitemdb paid-plan key. Unset: the keyless trial is used (no account). |
| `KHANECT_UPCDATABASE_TOKEN` | API, `upcdatabase` source | unset | **Secret.** UPC Database API token (free account). Unset: the source is off. |
| `KHANECT_DOCUMENT_PDF_EVIDENCE_DIR` | PDF tests, `verify-local.sh full`, CI | temp dir created by `verify-local.sh full` | Owned directory for rendered PDF evidence. |
| `KHANECT_LIVE_TEST_TRACE` | live DB tests (`test_support.rs`) | unset | Any value appends fixture lifecycle trace lines to a temp log. |
| `KHANECT_LOCAL_MIGRATION_DATABASE_URL` | `khanect-migrate-business` | required | **Secret.** Explicit owned loopback database. The CLI never reads `DATABASE_URL` or dotenv. |
| `KHANECT_API_PROXY_TARGET` | `frontend/vite.config.ts` | `http://127.0.0.1:8080` | Dev-server `/api` proxy target. |
| `KHANECT_REHEARSAL_DB_NAME`, `KHANECT_REHEARSAL_DB_PORT`, `KHANECT_REHEARSAL_SOURCE_DB_NAME`, `KHANECT_BACKUP_FILE` | backup/restore rehearsal scripts | required | Allowlisted names, port and backup path; see [operations](operations.md#backups-and-restore-rehearsal). |
| `KHANECT_REHEARSAL_TEST_ADMIN_URL`, `KHANECT_REHEARSAL_TEST_PORT` | `scripts/tests/rehearsal-db-integration.sh` | required | Owned isolated admin URL (`postgres` database) and port. |
| `MOBITRON_LOGOS` | `scripts/seed-brand-logos.sh` | owner's local Mobitron `public/brand-logos` | Logo source directory (must be a real directory). |
| `CI_PLAN_JSON`, `CI_NEEDS_JSON`, `CI_EVENT_NAME`, `GITHUB_*` | CI scripts | set by workflow | Plan, job results and event data for `ci-shards.py`, `ci-gate.py`, `ci-plan.py`. |
| `WORKER_TIMEOUT_SECONDS`, `CODEX_MODEL`, `MUSE_MODEL`, `GROK_MODEL` | `scripts/agents/run-worker.sh` | see script | Optional overrides for headless worker runs. |

### Product lookups

Add item's Scan to fill (`POST /api/catalog/lookup`, [API](api.md#catalog)) reads shop records first and, on a miss, asks every outside source that knows that kind of code together and merges their answers. Each field comes from the first source in the order below that has it; a later source's different value is returned as an alternative, and specification rows are pooled by name (at most 20). Every source is optional; with none configured Scan to fill reads shop records only. A retail barcode goes only to the barcode sources and a phone's TAC (the first 8 IMEI digits; the full IMEI never leaves the server) only to the TAC sources. Free quotas count per server IP and are shared by every shop on the server.

Identify, then fill: a TAC source names the model, and when it also gives a model number (`SM-S928B`, `A3106`; HiCellTek's `model` or a code-like TAC file model, kept as the `Model number` specification) and Open Icecat is configured, Open Icecat is asked for that brand and model number after the TAC sources answer, within the same 6-second budget. Its specifications, category and photos are merged last; its title, color and sizes are left out because a TAC covers every size and color. Open Icecat often files phones under full retail SKUs (`SM-S928BZKGEUB`), so a plain model number can miss; that miss is kept like any other. Open Icecat answers also offer up to 4 product photos each (the gallery's main photo first); Add item fetches a chosen one through `GET /api/catalog/lookup/photo`, which only fetches `https` links on `images.icecat.biz`, follows no redirects and checks the picture's bytes, and Open Icecat's terms ask for the source to be credited.

| Priority | Id | Looks up | Needs | Free use |
| --- | --- | --- | --- | --- |
| 1 | `hicelltek` | TAC | `KHANECT_HICELLTEK_KEY` | Free key, check its terms before turning it on |
| 2 | `tac_file` | TAC | `KHANECT_TAC_DATABASE_FILE` | Local file, no calls |
| 3 | `icecat` | Barcode, and a TAC's model number | `KHANECT_ICECAT_USERNAME` | Open Icecat brands only; best specifications and photos |
| 4 | `upcitemdb` | Barcode | nothing (`KHANECT_UPCITEMDB_KEY` optional) | Keyless trial: 100 a day, paced to 5 a minute |
| 5 | `upcdatabase` | Barcode | `KHANECT_UPCDATABASE_TOKEN` | Free account |
| 6 | `openproductsfacts` | Barcode | nothing | Paced to 10 a minute |

Each source gets 3 seconds and the whole look-up 6, the last second of it kept for storing answers. Open Icecat's model-number question is skipped when less than a second is left, and a source the 6-second budget cut short is neither rested nor kept, so the next scan asks it again. Each shop reaches outside sources at most 40 times a minute (look-ups and photos together, at most 4 photos fetched at once across the server); past that a scan uses shop records and kept answers only. A source that answers 429 or a quota error rests for its `Retry-After` (15 minutes without one, between 30 seconds and a day); a refused key rests it an hour and logs a warning; a timeout or other error rests it a minute. Staff never see these errors: the other sources' answers are used. Each outside source's answer is kept per code in the control table `product_lookup_answers`: a found answer for 30 days, a miss for 7; a failure is never kept. A repeated scan, a restart or another shop asks only the sources with no kept answer, so a source added later is the only one called. The TAC file is never kept; without a database the answers are kept in memory instead. Reading or keeping answers waits at most a second and a problem only logs a warning; expired rows are removed at most hourly. Rows hold public product data keyed by a retail barcode or a TAC, never a shop, person or full IMEI. Raise `FACTS_FORMAT` in `product_lookup/mod.rs` when a source's facts gain a field, so older rows are asked again. Logs name the source, never the code scanned. Unit tests use mocked sources (`cargo test --locked product_lookup`) and make no network calls; `keeps_answers_in_the_control_table` checks the table on owned Docker PostgreSQL (`--ignored`).

## Scripts and binaries

| Path | Purpose |
| --- | --- |
| `scripts/verify-local.sh [quick\|full\|focused BASE]` | Local verification entrypoint (see below). `quick` is the default. |
| `scripts/e2e-local.sh [--serve [--large] \| --update-looks] [-- playwright arguments]` | On a disposable runtime: the [screen appearance checks](#screen-appearance-checks), the browser journeys ([Browser journeys](#browser-journeys)), then the browser [speed checks](#speed-checks). `--update-looks` saves new screen pictures and stops. |
| `scripts/load_large_shop.py` | Fills the journey runtime's empty database with the large shop; called by `e2e-local.sh` only ([Speed checks](#speed-checks)). |
| `scripts/make-upgrade-shop.sh <commit>` | Saves a fictional shop as that commit's release left it, for the [upgrade tests](#upgrade-tests). |
| `scripts/ci-checks.sh backend\|frontend\|python\|security` | Independent check lanes shared by local and CI runs. No runtime, dotenv or business DB. `backend-format`, `backend-lint` and `backend-test` run one part of `backend`, and `frontend-checks` and `frontend-tests [part/parts]` one part of `frontend`; CI runs them as separate steps and jobs. |
| `scripts/ci-plan.py` | Conservative lane selection from Git history (`--base` locally, event payload in CI). |
| `scripts/ci-gate.py` | Aggregate `verify` gate: rejects failed classifiers, failed checks and unexpected skips. |
| `scripts/ci-shards.py prepare\|check-inventory\|run-lanes` | Compiles the library test executable and validates the shard manifest, then runs the plan's exact ignored tests (or one shard of them) in parallel lanes, each with its own PostgreSQL container. |
| `scripts/ci-integration-shards.json` | Manifest assigning every ignored library test to exactly one of four shards, with measured times that balance the shards and order each queue. |
| `scripts/package-release.py <dest.tar.gz>` | `--stage-binaries DIR` copies the compiled release binaries with their commit and SHA-256 for a later job; `--staged-binaries DIR` packages them after checking both. Packages `frontend/dist` and the five release binaries with a manifest: source commit, per-file SHA-256 and the embedded migration inventory (version, sqlx SHA-384) used by automatic deploys. |
| `scripts/vps/kawave-autodeploy.py` | VPS auto-deployer, its systemd service/timer and one-time installer. Runs only on the production VPS; see [automatic deploys](operations.md#automatic-deploys). |
| `scripts/vps/kawave-offsite-backup.py` | Copies the encrypted VPS backups to a Cloudflare R2 bucket, lists them, and fetches and checks one, with its own systemd service, timer and installer; see [off-server copies](operations.md#off-server-copies). |
| `scripts/backup-rehearsal-db.sh`, `scripts/restore-rehearsal-db.sh` | Guarded rehearsal backup/restore; not production backup tools. |
| `scripts/rehearsal-db-validate.py` | URL/name/port guard used by the rehearsal scripts; never connects. |
| `scripts/load_sample_data.py`, `scripts/load_reference_catalog.py`, `scripts/seed-brand-logos.sh` | Isolated-runtime data loaders (above). |
| `scripts/fixtures/` | `reference-catalog.json`, `sample-catalog.csv`, `sample-parties.csv`. |
| `scripts/tests/` | Python `unittest` regressions for CI, packaging, loaders and rehearsal guards; `rehearsal-db-integration.sh` (needs an owned server). |
| `scripts/agents/run-worker.sh` | Runs one headless Codex/Muse/Grok worker; output under git-ignored `tmp/agent-runs/`. Workers never stage, commit or push. |
| `.githooks/pre-commit` | Runs `vp staged` (the `staged` block in `frontend/vite.config.ts`: `vp check --fix` on staged frontend files). |
| `.githooks/pre-push` | Runs `scripts/verify-local.sh` before each push. |

| Binary (`backend/src`) | Purpose |
| --- | --- |
| `khanect-api` (`main.rs`) | HTTP API. Applies control migrations, legacy `public` business migrations and seeds at startup; does **not** migrate already-ready managed businesses. |
| `khanect-bootstrap` (`bin/bootstrap.rs`) | One-time first-owner CLI. Applies the same startup migrations. |
| `khanect-migrate-business` (`bin/khanect-migrate-business.rs`) | Dry-run/apply pending migrations for one ready managed business. See [operations](operations.md#managed-business-upgrade-runbook). |
| `khanect-shop-access` (`bin/khanect-shop-access.rs`) | `list` waiting shops, `approve BUSINESS_ID` one. Reads only `DATABASE_URL`; no dotenv, no migrations, prints no secrets. See [operations](operations.md#shop-access). |
| `khanect-console` (`bin/khanect-console.rs`) | `create EMAIL --name NAME` (a pending super admin; the API mails the setup link), `list`, `reset-two-factor EMAIL`, `disable EMAIL`, `enable EMAIL`. Reads only `DATABASE_URL`; no dotenv, no migrations; never sees or prints a password, code, token or link. Each run is written to `console_audit`. See [operations](operations.md#console-accounts). |

## Verification and CI

<a id="automated-checks"></a>

### Local commands

From the repository root:

```sh
./scripts/verify-local.sh                # quick: all normal checks; no DB, PDF, audits or secret scan
./scripts/verify-local.sh full           # quick checks + both audits + secret scan + every integration test + browser journeys
./scripts/verify-local.sh focused BASE   # conservative affected lanes; not full validation
```

| Mode | What runs | Order |
| --- | --- | --- |
| quick (default) | `ci-checks.sh` backend, frontend and python lanes | Concurrent. Frontend streams; backend and Python output is buffered and printed at the end with a per-lane status line. Each lane stops at its own first failure; any failed lane fails the run. |
| `full` | Renderer check, backend lane, `cargo audit`, every integration test (`ci-shards.py prepare`, then `run-lanes` with `ci-plan.py --full`), frontend lane, `pnpm audit --json`, the secret scan, python lane, screen appearance checks, browser journeys and browser speed checks (`e2e-local.sh`) | Sequential; stops at the first failure. Requires Docker, free ports 55200, 18100 and 15200, `cargo-audit`, `gitleaks` and `KHANECT_DOCUMENT_RENDERER_EXECUTABLE` (absolute regular non-symlink executable, checked before anything runs). Creates and reports a PDF evidence directory if `KHANECT_DOCUMENT_PDF_EVIDENCE_DIR` is unset. |
| `focused BASE` | `ci-plan.py --base BASE`, then selected backend/frontend lanes, the python lane, and the selected integration tests (`run-lanes`) | Compares BASE with staged/unstaged tracked work and non-ignored untracked files. A full plan runs `full` instead. |

Rules:

- A focused pass omits dependency audits and the secret scan and is not full validation. An empty comparison runs only Python checks; it is not evidence that the application passes.
- Report the base, selected lanes, omitted checks, failures and source identity honestly. Never describe a local result as a GitHub run.
- No mode starts the manual runtime or reads `backend/.env`. `full` starts only the journeys' own disposable runtime ([Browser journeys](#browser-journeys)).
- Git hooks: enable once per clone with `git config core.hooksPath .githooks`. The pre-commit hook looks for secrets in everything staged, then formats, lints and type-checks staged frontend files; the pre-push hook runs normal verification. Skip with `--no-verify` or `VP_GIT_HOOKS=0`.
- Secret scan (`.gitleaks.toml`): the repository is public, so a secret must be caught before it is committed, and one that reaches a commit is replaced, not only deleted. CI and `full` read every commit. A wrong alarm on a new line gets a `gitleaks:allow` comment saying why; `.gitleaksignore` is for lines already in history.
- The pre-commit hook runs `vp staged --no-stash --fail-on-changes` because every worktree shares one git stash. When a fix rewrites a staged file the commit stops: review the change, stage it and commit again. The repository keeps its own `core.hooksPath`, so the Vite+ hook dispatcher (`vp hooks enable`) is not used.
- Task cache: quick and focused runs set `KAWAVE_TASK_CACHE=1`, so the frontend lint and test steps run as the `cached:lint` and `cached:test` Vite Task tasks in `frontend/vite.config.ts`. A passing step whose tracked files, arguments and environment are unchanged replays its output instead of running. `full` and CI never use the cache. Run everything with `KAWAVE_TASK_CACHE=0 ./scripts/verify-local.sh`, inspect a replay with `pnpm exec vp run --last-details`, and clear the cache with `pnpm exec vp cache clean` in `frontend/`.

Faster frontend loops while editing (in `frontend/`):

```sh
pnpm exec vp check --fix                  # format, lint and type check in one pass
pnpm exec vp test related src/lib/api.ts  # only the tests that import a file
pnpm exec vp test --changed               # tests touched by uncommitted changes
```

`vp check` passes when there are only warnings, so it does not replace `pnpm run lint` (`--max-warnings=0`) before finishing.

### Lane contents

| Lane | Commands |
| --- | --- |
| backend (`backend/`) | `cargo fmt --all -- --check`; `cargo clippy --locked --all-targets -- -D warnings`; `cargo test --locked` |
| frontend (`frontend/`) | `pnpm install --frozen-lockfile`; `pnpm run typecheck`; `pnpm run lint` (or `vp run cached:lint`); `pnpm run design:lint`; `pnpm exec vp fmt --check`; tests (or `vp run cached:test`); `pnpm run build`; `pnpm run size:check` |
| python | `python3 -m unittest discover -s scripts/tests -v` |
| security | `gitleaks git` over every commit; `cargo audit`; `pnpm audit --json` |

Frontend details:

- `vp test --run` runs every test file in one parallel pool. Large workflows are split into separate files (the Sell suite is `src/features/sell/sell-workspace.*.test.tsx` with shared mocks in `sell-workspace.test-mocks.tsx` and helpers in `sell-workspace.test-support.tsx`), so no file holds the run back.
- `src/test/setup.ts` turns off user-event's typing delay (`delay: null`). Tests must wait for the state they act on: wait for a control to be enabled before clicking it (user-event silently skips disabled controls), use `findBy` for content that loads, and render signed-in screens with the role they need.
- Parallel files share one Node process, so `src/test/setup.ts` keeps `BroadcastChannel` delivery within each test file. Async queries wait up to 10 s and tests up to 30 s. A test worker is replaced once it passes 400 MB (`vmMemoryLimit`); without that limit the workers grow until the machine swaps and single tests freeze past their timeout.
- `typecheck` runs `tsc --noEmit` on the app and node configs; `build` runs `tsc -b && vp build`, then `qa/prerender.ts`, which writes the [public pages](operations.md#public-pages-and-the-app-shell) and fails when one is missing its heading or text. Keep both; neither substitutes for the other. `build` writes `frontend/dist/` and does not deploy. Both always run: TypeScript 7's native `tsc` reads files the task cache cannot see, so a cached `tsc` result could hide a new type error.
- `unused` lists files, exports and packages nothing uses (Knip, downloaded on demand and pinned in the script; settings in `frontend/knip.json`). It takes a few seconds and is not part of the lanes: run it after removing or replacing a feature, and expect no findings. Installed code (kloq, `components/ui` and the composer) keeps its spare exports.
- `lint` runs Vite+ Oxlint with the official `@shadcn/lint` rules and `--max-warnings=0`. Installed `src/components/ui/` primitives own their styling, so restyle/arbitrary-value/dynamic-class rules are off there. The vendored kloq calendar has its own narrow override and is left out of formatting ([Vendored kloq calendar](#vendored-kloq-calendar)). The unknown-class allowlist in `vite.config.ts` lists exact selectors only. Catalog label and invoice print keep one-line exceptions for dynamic `@page` rules.
- `design:lint` validates root `DESIGN.md` with Google's `@google/design.md` linter (errors fail, warnings report), then `qa/check-design-tokens.ts` compares documented light/dark colours and base radius with `src/index.css`. Keep them aligned and check the UI in a browser; linters do not prove layout, keyboard use, dark mode or RTL.

Backend integration tests:

- `cargo test` runs unit tests without a database. Ignored tests need Docker; each owns a `khanect-live-test-pg-*` container on a random loopback port with no shared volumes, cleaned up by caller-owned guards. Never treat the name prefix alone as permission to remove another run's container.
- Run one ignored test: `cd backend && cargo test <name> -- --ignored --test-threads=1`. Keep local Docker suites serialized.
- Paging regressions (`live_tests_device_paging`, `live_tests_sales_work_paging`, `live_tests_warranty_claim_paging`, `live_tests_warranty_snapshot_paging`, `live_tests_document_paging`) insert 200+ synthetic rows to check older-record search and page boundaries. Their timings are diagnostics. Profile real data with browser Performance and `EXPLAIN (ANALYZE, BUFFERS)` before adding indexes or virtualization.

### Randomised money and stock tests

These tests draw their inputs from a seed instead of a hand-picked list, and check rules that must hold for every input.

- `backend/src/property_tests.rs` needs no database and runs with `cargo test`: thousands of random amounts through money text, rounding, line totals, percents and the moving-average stock cost, at 0, 2 and 3 decimal currencies. Stock value is never lost, made up or left on an empty shelf.
- `backend/src/live_tests_random_shop_day.rs` is an ignored Docker test. Each seed gets its own database and posts 70 random steps: purchases, sales, customer and supplier returns, payments, stock corrections and cancellations, some of them deliberately wrong. After every step every journal balances, the stock account equals the stock value, what customers owe and suppliers are owed matches the ledger, the shelf holds the expected quantity and never less than zero. A refused action changes nothing, a replayed key adds nothing, and cancelling an untouched sale or purchase must go through.
- A failure names its seed and step. Replay it with `KAWAVE_RANDOM_SEED=<seed> cargo test a_random_shop_day -- --ignored --test-threads=1`; the same variable replays the maths tests. `backend/src/test_random.rs` holds the generator; a new randomised test uses it and adds no dependency.
- Not covered yet (TEST-6): devices with serial numbers, transfers between locations, discounts and promotions, deposits and credit notes, cash drawer sessions, and several lines on one document.

### Upgrade tests

A shop that has traded for months must come through a release with its records untouched. These tests upgrade a saved older shop instead of an empty database.

- `backend/fixtures/upgrade/shop-NNNN.sql` is a fictional shop as the release at business migration `NNNN` left it: the sample parties and catalog, five purchases, five sales, one receipt, one open and one closed period, the owner `sandbox_owner` and the control tables. It is a plain `pg_dump` and is never edited.
- `backend/src/live_tests_upgrade.rs` is an ignored Docker test. For each saved shop it restores the file, checks that no migration the shop already applied was edited or deleted, and upgrades it the way API startup does (control migrations, business migrations, seed). Every saved row of every table must be unchanged, the trial balance, stock on hand and value, document numbers and states and party balances must be the same, and a second upgrade must change nothing at all. Then the saved owner signs in, the registers list the saved records, a saved invoice opens, and a new cash sale posts with the books still balanced.
- An upgrade that is meant to rewrite saved rows names the table and the reason in `ALLOWED_CHANGES` in that file; a listed table that no longer changes fails the test.
- **A release that adds a migration adds a saved shop.** Run `scripts/make-upgrade-shop.sh <production commit>` before the release (it builds that commit in a temporary directory and uses ports 55200 and 18100), add the new file to `SAVED_SHOPS`, and keep the older saved shops.
- Not covered yet (TEST-7): real shop data, a managed business upgraded with `khanect-migrate-business`, the Console's own records, and the backup and restore steps of a manual release.

### Speed checks

A shop that has traded for years must stay quick. These checks run against a large fictional shop and fail on a large slow-down; they do not measure small changes.

- **The large shop** (`backend/fixtures/large-shop/`): about three years of a busy shop, with 5,000 items, 3,000 customers and suppliers, 20,000 devices with identifiers, 50,000 sales and 10,000 purchases with their lines, ledger entries and stock history. `base.sql` adds the parties and catalog, `models.json` posts eight model documents through the real API, and `grow.sql` copies those posted documents inside the database, so every copy balances the way its model did. It needs an empty database, because the shop is back-dated three years.
- **Server** (`backend/src/live_tests_large_shop.rs`, an ignored Docker test in the integration lanes): signs in as the owner and times the lists and searches for sales, purchases, items, devices, customers and stock history, the reports, and posting one new sale and one new purchase. Each call has a time limit. Lists and posting also run on a shop fifty times smaller, and the large shop may not take much longer than the small one. Run it alone with `cargo test --lib live_tests_large_shop -- --ignored --test-threads=1 --nocapture`; it prints every time.
- **Browser** (`frontend/e2e/speed/*.speed.ts`): after the journeys, `e2e-local.sh` gives the runtime a second empty database, loads the large shop into it with `scripts/load_large_shop.py`, and times Sell, Items, Customers, Documents and Stock from opening to showing records, plus one search on each register for a record that is not on the first page; Sell's All items (5000 items) must draw only the rows on screen, at the top and at the end. Desktop and phone size. `./scripts/e2e-local.sh --serve --large` keeps that runtime up; run the checks from `frontend/` with `E2E_SPEED=1`.
- **Start-up size** (`frontend/qa/check-startup-size.ts`, `pnpm run size:check` after a build, part of the frontend lane): fails when the compressed start-up scripts or stylesheet pass their limits, or when a built page lost its content policy. A limit sits about a fifth above the size when it was set; a change that passes one on purpose raises it in the same change and says why.
- Reads that are already slow on the large shop keep a looser server limit marked `known_slow` and are listed in PERF-4; tighten the limit when one is fixed.
- Not covered yet (TEST-8): real shop data, many people working at once, a slow network or a slow phone, and small slow-downs. The limits suit a developer laptop.

### Screen appearance checks

A change to a shared style or component can move or recolour a screen nobody opened. These checks compare each screen with a saved picture and fail when they differ.

- **What is pictured** (`frontend/e2e/looks/screens.looks.ts`): Home, the Sell page, every main screen and Settings page in `e2e/support/screens.ts`, one customer, one brand and one invoice record, and the signed-out pages. Each in four looks: light and dark, at desktop and phone size. The picture is the part of the screen visible on opening, in English.
- **The pictures** live in `frontend/e2e/looks/pictures/<desktop|phone>/<light|dark>/` and are committed. They were taken with Chrome on macOS and only match there, so these checks run on a developer Mac, not in CI.
- **When they run:** `e2e-local.sh` runs them first, on the sample shop exactly as loaded, because a journey that posts a sale would change the pictures. They are skipped when Playwright arguments narrow the run. Against a `--serve` runtime that no journey has posted into, run them from `frontend/` with `E2E_LOOKS=1`.
- **Keeping them steady** (`e2e/support/steady.ts`): the browser's clock is pinned to 15 January 2026 and every date in the API's answers is moved by the same number of days, so the shop loaded today always shows the same dates. A check fails if today's real date still shows on a pictured screen. Devices and Stock history rows that the server orders by record id (ids differ in every fresh shop) are put in item-code order on their way to the screen. Animations are off, scrollbars are left out from each page's first frame (`e2e/looks/steady.css`, given by `layOutWithoutScrollbars`: with macOS's automatic scroll bars, a connected mouse adds a classic scrollbar gutter that moves every screen about 11px, and a layout measured once at load, such as the Sell page's cart split, keeps that width even if the scrollbar goes before the picture), the pointer is parked, and the list of signed-in sessions on Settings → Security is covered because every sign-in adds a line. Up to 60 differing pixels are allowed.
- **An intended design change** fails these checks until the pictures are refreshed: run `./scripts/e2e-local.sh --update-looks`, look at every changed picture in the git diff, and commit them with the change. It deletes every saved picture first, so a run narrowed with `-- --grep` leaves the others deleted, and a picture written afresh can differ from the saved one by faint edge colours the check already accepts. Never refresh pictures to make an unexplained difference go away; a failure leaves the expected, actual and difference pictures under `frontend/node_modules/.e2e/results/`.
- **A new screen** added to `e2e/support/screens.ts` is pictured automatically; its first pictures come from `--update-looks`.
- Not covered yet (TEST-9): Arabic, hover and focus states, open menus and dialogs, content below the first screenful, an item's and a device's record, the Calendar, the Console, printed documents, other browsers and CI.

### Browser journeys

`frontend/e2e/` holds whole-journey tests: Playwright drives the system Chrome through the built frontend, the real API and a throwaway PostgreSQL. They catch what component tests cannot, such as a screen that fails to open, a posting that does not reach its register, or a server error behind a calm screen.

```sh
./scripts/e2e-local.sh                          # build, start, load sample data, run every journey, clean up
./scripts/e2e-local.sh -- journeys/03-counter-sale.journey.ts --project desktop
./scripts/e2e-local.sh --serve                  # keep the runtime up while writing a journey (Ctrl+C stops it)
```

- The script owns database port 55200, API 18100 and frontend 15200, refuses to start when one is taken, and stops only what it started (by process ID and container ID). It uses an empty dotenv, a generated owner password kept in a temporary file, and sample data with `--transactions`. `playwright.config.ts` refuses any other address, so journeys cannot run against the dev servers or production.
- Chrome comes from `KHANECT_DOCUMENT_RENDERER_EXECUTABLE`, else the default macOS Chrome path. No Playwright browser download is needed.
- Files are named `*.journey.ts` so the unit-test runner ignores them; `typecheck`, `lint` and `vp fmt` cover them. Import `test` and `expect` from `e2e/support/journey.ts`: its `pageProblems` fixture fails any journey that sees an uncaught page error, a console error or a 5xx response.
- Projects: `setup` signs in once and saves the session under git-ignored `e2e/.auth/`; `desktop` (1440×900) runs everything; `phone` (Pixel 7) runs only journeys tagged `@phone`, which read and move around. Documents are posted once, on desktop. One worker, no retries: journeys share one shop and post real documents into it, so each makes its own names with `journeyTag()` and never relies on a count another journey changes.
- Covered: every main screen opens, add a customer, counter sale for cash, purchase on account into stock, customer payment, quote draft, invoice on account, trial balance in balance, open and close a period, add a location and send a transfer, the agent beside a page (one open chat across pages, unsent words kept), browser Back over a half-typed customer, sign out.
- Accessibility (`journeys/10-accessibility.journey.ts`, `e2e/support/accessibility.ts`): axe checks Home, every main screen, every Settings page, the Calendar, the Sell page, a customer's record, the open agent and the signed-out pages against the WCAG 2.2 AA rules a machine can test (names, roles, contrast, labels, landmarks, language), in three looks: English light (also on the phone), English dark and Arabic light. It also checks the page direction follows the language. It cannot judge wording, reading order by ear or keyboard comfort. A finding left on purpose is one narrow, explained line in `KNOWN_EXCEPTIONS` in that file; anything else fails. A new screen is added to `e2e/support/screens.ts`, which the screens journey shares.
- A failure leaves a trace, screenshot and `error-context.md` under `frontend/node_modules/.e2e/results/`. With `--serve`, the `E2E_*` variables are written to git-ignored `frontend/e2e/.runtime-env`.
- `verify-local.sh full` runs the [screen appearance checks](#screen-appearance-checks), then the journeys, then the browser [speed checks](#speed-checks). CI does not run them yet (TEST-5).

### CI workflow

`.github/workflows/verify.yml` ("Verify and package main") runs on PRs to `main`, pushes to `main`, `v*` tag pushes, `merge_group` (`checks_requested`) and manual dispatch. There is no workflow-level path filter. Same-ref runs cancel earlier ones.

Jobs: `plan` → `backend`, `frontend`, `frontend-tests` (three parts), `integration` (four shards) and, when the plan releases, `release-build`; `python` and `security` start at once with `plan` (they read none of its outputs, and the gate still rejects the run when `plan` failed) → `verify` (always runs) → `release` (packaging only, after `verify`, `frontend` and `release-build`). Time limits: `plan` 5 minutes, `backend` 20, `frontend` 20, `frontend-tests` 20, `python` 5, `security` 20, `integration` 35, `verify` 5, `release-build` 25, `release` 15.

Every job runs on its own fresh GitHub-hosted `ubuntu-24.04` runner, so jobs run side by side and share only the run's artifacts and GitHub's caches (see [operations](operations.md#ci-runners)). `scripts/tests/test_ci_workflow.py` pins the job names, the runner, time limits, permissions, cache rules, the memory guards below and the release artifacts.

- Every `uses:` is a full 40-character commit SHA with a `# vX.Y.Z` comment, and every `actions/checkout` sets `persist-credentials: false` (no job pushes, and the plan job passes its token explicitly). `dtolnay/rust-toolchain` publishes each Rust version as a branch, not a tag; its `1.101.0` branch commit fixes the toolchain, so the SHA is that branch's commit and the comment names the Rust version. `.github/dependabot.yml` opens one weekly pull request for all action updates (SHA and comment together) and ignores `dtolnay/rust-toolchain`: toolchain bumps stay with [DEP-1](status.md#open-backlog). Review that pull request like any workflow change.

- `backend`, `integration` and `release-build` restore the Rust build cache (`Swatinem/rust-cache`, `workspaces: backend`), so unchanged dependencies are not recompiled. Only `main` saves it: a pull request builds on `main`'s cache and adds none of its own. `backend/build.rs` makes cargo rebuild when a migration file is added or removed, because `sqlx::migrate!` embeds both folders.
- `backend` builds the backend library first, then compiles the tests: compiling the library (about 2.3 GB) and its test harness (about 4.7 GB) at once needs more memory than a 7 GB runner (private repositories, no swap) has, and stalls or kills the job. An `integration` shard compiles only the library's test harness, never the library beside it. Both guard the test compile: it sets `CARGO_BUILD_JOBS=1` when `MemAvailable` is under 12 GiB (or unreadable) and otherwise leaves cargo's default, which on the 16 GB public runners uses every CPU. The log prints the value and the memory it saw.
- The frontend lane is two jobs: `frontend` runs `scripts/ci-checks.sh frontend-checks` (format, lint, types, build) and `frontend-tests` runs `frontend-tests <part>/3`, each part taking a third of the test files. `scripts/ci-checks.sh frontend` still runs the whole lane.
- `frontend`, `frontend-tests` and `security` get pnpm and Node from `pnpm/setup`; the two frontend jobs restore the pnpm store (saved by `frontend` on `main` only), and `security` installs a prebuilt `cargo-audit` and `gitleaks` and checks out the whole history.

Gate policy (`scripts/ci-gate.py`):

- `verify` is the required check. It needs classifier success, Python and security success, success for every selected lane (every part and shard of it), and `skipped` for every unselected lane. Failures, cancellations, missing jobs and unexpected skips fail it.
- Push, manual and merge-group events must be full plans, except a docs-only `main` push. A full plan must select backend, frontend and integration. A docs-only plan selects no code lane and no release.
- The Python and security lanes run on every event, including docs-only PRs and pushes.
- A successful `verify` does not mean a release was packaged.

### Routing (`scripts/ci-plan.py`)

PRs compare against the single merge base; pushes compare before/after. Push, manual dispatch and merge groups select the full suite, with one exception: a push to `main` whose every change since the newest successful `main` push run (an ancestor of the pushed commit, read from the Actions API) is prose. It runs only the Python and security lanes, builds no release and so deploys nothing. Comparing with the last successful run, not `before`, keeps code from a run that a later docs push cancelled in the full suite. Anything unclear (API error, no such run, empty comparison, tags, other branches) selects full. Missing history, multiple or invalid merge bases, new/deleted refs, and malformed paths select full. Any path status other than modified (added, renamed, deleted, copied, type change) selects full, unless every path in that change is prose. Paths are read NUL-delimited and never reach a shell.

| Modified path | Selected lanes (plus Python and security) |
| --- | --- |
| Prose: `README.md`, `AGENTS.md`, `docs/**/*.md` (not `DESIGN.md`, which the frontend lane lints) | None |
| `frontend/src/features/{catalog,devices,home,inventory,parties,purchases,reports,sales,sell,trade-in,warranty}/…` | Whole frontend lane |
| `frontend/src/routes/_app/…` except `settings/`, `money.tsx`, `accounting.tsx` and `documents/` | Whole frontend lane |
| `backend/src/domain/catalog_media.rs`, `backend/src/http/catalog_media.rs`, `backend/src/live_tests_catalog_media.rs` | Backend lane + `live_tests_catalog_media::*` + the two-business media isolation test |
| Frontend `documents`, `money`, `accounting`, `auth`, `settings`, `identity`, `business`, `onboarding` features; critical routes; any other path (`DESIGN.md`, non-Markdown files under `docs/`, unknown feature families, shared components/libraries, generated routes, frontend config/lockfile, other backend, migrations, Cargo files, scripts, CI) | Full |

Any full-fallback path overrides narrow selection; combined narrow changes select both lanes. New mappings need routing regressions in `scripts/tests/test_ci.py` and cross-layer review.

### Integration lanes

- `scripts/ci-integration-shards.json` assigns every ignored library test to exactly one of four shards. CI runs each shard as its own job, side by side; `verify-local.sh full` runs all four in one go. The per-test seconds (measured in CI) balance the shards and put the slowest tests first in each queue. A narrow plan can leave a shard with nothing to run, which passes; a full plan never can.
- `ci-shards.py prepare` compiles locked test executables (`--library-only`, used by the CI shards, compiles only the library's), lists ignored tests without running them, and rejects missing, obsolete or duplicate assignments. It also rejects ignored tests in bin/integration targets and ignored doctests until explicit shard support exists; with `--library-only` it cannot see those targets, so the `backend` job runs `ci-shards.py check-inventory`, the same checks without writing anything. `prepare` writes the executable and its metadata (source commit, binary SHA-256, inventory) to the job's own `runner.temp`.
- `ci-shards.py run-lanes` validates the executable and the plan's selection (only shard N's tests with `--shard N`), then starts one PostgreSQL container per lane (`khanect-live-test-pg-lane<n>-<pid>-…`, loopback port, fsync off) and runs each test with `--ignored --exact <name> --test-threads=1`, one test per lane at a time; each invocation must report exactly one pass. Lanes default to a third of the CPUs, two to four (`KAWAVE_INTEGRATION_LANES` or `--lanes` overrides it); `--timings FILE` records each test's seconds. It removes only the containers it started. On the 2-CPU and 4-CPU hosted runners that is two lanes. The CI step sets `KAWAVE_INTEGRATION_LANES=3` only when `nproc` is at least 4 and `MemAvailable` at least 12 GiB (the 16 GB public runners), and prints the lane count; test time limits are never changed. The integration job also starts `docker pull -q postgres:18.6` in the background during the Chrome and Docker check, so the image is local when the lanes start (best effort; a test pins the tag to `POSTGRES_IMAGE` in `ci-shards.py`).
- Inside a lane the fixture (`backend/src/test_support.rs`) reads `KHANECT_TEST_POSTGRES_CONTAINER`/`_PORT`: each test gets its own database, and `migrated_pool()` clones it from a template migrated once per test executable (`kawave_tmpl_<hash>`, built under an advisory lock). Teardown drops the database and any roles the test created and resets the shared login role. Tests that stop or restart PostgreSQL use `OwnedTestPostgres::spawn_dedicated()`, which keeps a container of their own. Without the variables (a single test run by hand) every test gets its own container as before.
- Job summaries (`GITHUB_STEP_SUMMARY`): `run-lanes` adds the lane count, test counts, total time and the ten slowest tests; `ci-gate.py` adds a table of every job's selection and result. Both are best effort: an unset or unwritable summary file never changes an exit code.
- CI sets `KHANECT_DOCUMENT_RENDERER_EXECUTABLE` to the runner image's `/opt/google/chrome/chrome`, writes renderer evidence to a per-job `runner.temp` directory and uploads it.
- **Adding or renaming an ignored test requires a manifest update, or CI fails closed.** Lanes are the only supported local concurrency; keep other Docker suites serialized.

### Release job

- Runs only when `verify` succeeded and the plan allows release: `push` or `workflow_dispatch` on `refs/heads/main` or `refs/tags/v*`. PRs and merge groups never package. Manual dispatch on other branches validates fully without packaging.
- Tags must be ancestors of `origin/main` (`git merge-base --is-ancestor`).
- `release-build` starts with the checks when the plan releases, on its own runner: it builds `cargo build --locked --release --manifest-path backend/Cargo.toml --bins`, stages the binaries with their commit and checksums (`package-release.py --stage-binaries`) and uploads them as `release-binaries-<sha>` (1-day retention).
- `release` waits for `verify`, `frontend` and `release-build`, downloads the same run's `frontend-dist-<sha>` and `release-binaries-<sha>`, checks the staged binaries' commit and checksums (`--staged-binaries`), then packages and uploads `kawave-linux-<sha>` (30-day retention). A final step, allowed to fail so it can never block a release, prints the tarball's SHA-256 in the log and job summary and, for a push with a known base, whether files under `backend/migrations` or `backend/control_migrations` changed ("Migration files changed in this push: the automatic deployer will hold it for a manual release"). The absence of that line is not a promise to auto-deploy: the deployer decides from the manifest's migration inventory against production. Packaging sets file modes itself (0755 for binaries and folders, 0644 for the rest), because artifacts do not keep them. A failed check leaves the compiled binaries unpackaged, so nothing deploys.
- No workflow step deploys or receives production credentials; the VPS pulls verified artifacts itself. Caches hold toolchain/dependency output only, never dotenv files, credentials, backups or shop data. Deployment is in [operations](operations.md#release-procedure).

## Dependency maintenance

- Lockfiles and manifests are authoritative for versions.
- Vite+ upgrade: `vp upgrade` updates the global CLI; then run the [Vite+ migration procedure](https://viteplus.dev/guide/upgrade-project) (`vp migrate` in `frontend/`) before `vp update --latest` so the catalog and bundled Vitest stay aligned. Afterwards confirm the `vitest@*` override in `frontend/pnpm-workspace.yaml` equals `vp toolchain vitest` (migrate to 1.3.0 removed it instead of re-pinning) and that `node_modules/.pnpm` holds one `vitest@` version. If pnpm's release-age policy blocks a just-published Vite+ release, add temporary `minimumReleaseAgeExclude` entries and remove them once it no longer does.
- Check: `vp toolchain`, `vp outdated`, `pnpm audit --json`, `cargo update --verbose --dry-run`, `cargo audit`. Then run the verification above.
- The `shadcn` generator CLI is not an application dependency (its dependency chain carried an unpatched advisory). Installed components are source files; `@shadcn/lint` stays enabled. Run generator commands only on demand, after reviewing current advisories.
- `frontend/src/styles/shadcn.css` is copied from `shadcn@4.21.0/dist/tailwind.css` (upstream SHA-256 `bc7d83425702955b4cb67cb14ede9d603f9d912376d57a2d81d661094d2a782a`), formatted with the repository formatter; `shadcn.LICENSE.md` keeps the MIT licence. Compare built CSS and review affected screens when updating it.
- PostgreSQL development and tests stay on stable 18.6.
- Performance claims need representative data: profile browser routes and query plans before changing paging, indexes or bundle strategy.

### Preset drift check

`frontend/src/qa/preset-drift.test.ts` (part of the normal frontend tests) compares each file in `src/components/ui` with `src/qa/preset-baseline.json`, the class lists of a fresh coss ui install. Every official class must still appear in the same part (function or constant) of the local file unless the test lists it, as `Part: class`, with a reason; a listed exception that the file no longer needs fails too. Primitives no screen uses are not kept: add one back with `pnpm dlx shadcn@latest add @coss/<component>` when a screen needs it, along with its baseline entry. `dropdown-menu.tsx`, the app's own menu, is compared the same way against the matching parts of the baseline's `menu.tsx` (the file itself is not installed), and its pressable rows must keep `max-md:min-h-9`. Added classes that override an official one through class merging are not caught, so review those with `pnpm dlx shadcn@latest add @coss/<component> --diff`. Refresh the baseline only when deliberately updating coss: in a throwaway copy of `frontend/` outside the repository run `pnpm dlx shadcn@latest add @coss/ui --overwrite` (it rewrites `src/components/ui` as coss ships it), then from this `frontend/` run `node qa/preset-baseline.ts <throwaway copy>/src/components/ui` and review the JSON diff (the script formats it).

### Vendored kloq calendar

`frontend/src/components/kloq/` (173 files, MIT, `LICENSE` beside them) is the kloq calendar from the official `@kloq` registry (`components.json` › `registries`), used only by the Calendar page (`src/features/calendar`) through `@/components/kloq`. It is kept close to upstream ([DESIGN.md › Vendored calendar](../DESIGN.md#components)). The shadcn CLI drops the leading file comment of many `.ts` files when it installs them; that is the install, not a local edit. Its npm dependencies are `@base-ui/react` and `class-variance-authority` and `cn` (already app dependencies) plus `lucide-react`, which only kloq uses. Its licence notice ships with the app as `public/licenses/kloq.txt`.

Local edits, the only differences from the registry source (each needed by the app's strict TypeScript settings or the Calendar page):

| File | Edit | Why |
| --- | --- | --- |
| `calendar/calendar-app.tsx` | Passes `onEventClick` on to `CalendarAppInner` | Upstream drops the prop, so a click on an event in the day and week grids never reached the page (app dates open their record) |
| `calendar/event-overflow.tsx` | Each row of a "+N more" list carries `data-cal-overflow-event`, and the list `data-cal-overflow` | Upstream rows only select their event, so a record date or activity chip in that list could not open |
| `calendar/calendar-app.tsx` | The root uses `overflow-clip`, not `overflow-hidden` | The header's invisible title-measuring strip is wider than a phone, so a hidden-overflow root could be scrolled sideways by any scroll-into-view and stayed shifted |
| `lib/month-grid.ts` | `compareForDay` keeps the host's order for all-day events instead of sorting them by title | Month and agenda views otherwise showed record dates alphabetically and hid the day's activity behind "+N more" |
| `calendar/use-drag-engine.ts`, `timeline/use-timeline-drag.ts` | The lane and canvas pointer-down ignores `[data-cal-overflow]` | The list is portalled but its presses still bubble to the lane, which captured the pointer and took the row's click |
| `calendar/use-selection.ts`, `calendar/context-menu-shared.tsx`, `calendar/calendar-app.tsx` | Copy, ⌘C, Duplicate and ⌘D skip read-only events, and their menu items are disabled when nothing else is selected | Upstream copies them, and a copy loses `readOnly` once pasted, so a record date or activity chip became a staff event |
| `calendar/nav.tsx`, `calendar/month-year-picker.tsx` | The range title is a `Button size="sm"` at 14px on every screen, and `TITLE_METRICS` measures that box | The app's one header title size (owner direction, 4 Nov 2026); upstream's is an `xs` button, 12px on desktop |
| `lib/utils.ts` | Re-exports `cn` from the `cn` package | One class merger for the whole app; upstream's is `twMerge(clsx())`, which would need two more packages |
| `design-mode/` removed; `calendar/calendar-app.tsx`, `calendar/kloq-command.tsx` | No design-mode provider, overlay, `designMode` prop or command | A theme-editing tool for kloq's own demo; its ⌥D shortcut stayed live on the Calendar page even with the overlay off |
| `calendar/shortcuts-overlay.tsx`, `lib/command-model.ts` | The ⌥D "Design mode" row and the `design-mode` command id are removed | Both named a tool the page no longer has |
| `lib/keyboard-scope.ts` | A press in the calendar's own portal (`[data-kloq-portal]`) counts as a press in the calendar | After "This event" in the repeating-event dialog nothing has focus, and ⌘Z and the letter keys stopped working until the next click; `calendar-keyboard-scope.test.ts` holds it |
| `calendar/event-panel.tsx` | One line under Remind and under the guests says they are saved here only | The shop calendar sends no alerts or invitations |
| `calendar/use-view-navigation.ts`, `lib/navigation.ts` | A host that clears `date` keeps the last place, and Today and the visible range use the display zone's clock | The address drops `date`, and the browser's date can be a day off the shop's |
| `calendar/event-block.tsx`, `calendar/all-day-chip.tsx` | Titles set `dir="auto"` | Arabic titles read correctly in the left-to-right calendar |
| `lib/date-format.ts` | The formatter cache key is joined with `\0` | A space can appear in the values themselves |
| `calendar/calendar-app.tsx`, `calendar/event-panel.tsx` | `watchSystemScheme` runs only when the host gives no `scheme`; two memo dependency lists are complete | The page follows the app's theme; React hooks rules |
| `calendar/settings-dialog.tsx`, `ui/{slider,switch,tabs}.tsx`, `lib/color.ts`, `styles/tokens.css` removed | Files nothing imports once design mode is gone | No unused code ships or is kept |
| `styles/kloq.css` | The named colour themes and the design-mode rules are removed | The page follows the app's theme and offers no kloq theme picker |
| `ui/*`, `lib/segmented-control.ts` | Controls that are not typed into use 14px text and 16px icons on phones, with coss's desktop checkbox and radio sizes | Same phone sizes as the rest of the app (owner direction, 5 Nov 2026); upstream's are 16px and 18px |
| `calendar/event-panel.tsx` | The event description field is 16px on phones and 12px from `sm` | A typed field stays 16px on phones so iOS does not zoom into it (owner direction, 5 Nov 2026); upstream's is 14px on phones |
| `ui/input.tsx`, `ui/textarea.tsx`, `ui/input-group.tsx`, `calendar/event-panel.tsx`, `calendar/move-to-input.tsx`, `calendar/quick-add-input.tsx` | Typed fields add `pointer-coarse:text-base` | They stay 16px on every touch screen, as in `components/ui`, because iOS zooms into smaller fields at any width; upstream drops to 14px from `sm` |
| `calendar/month-view.tsx` | The unused weekday-header parameter `d` is `_d` | `noUnusedParameters` |
| `lib/calendar-store.ts` | Constructor parameter properties (`private adapter`, `private seam`) become declared fields assigned in the constructor | `erasableSyntaxOnly` |
| `lib/density.ts` | Removes the unused `DENSITY_STORAGE_KEY` and `ZOOM_STORAGE_KEY` constants | `noUnusedLocals` |
| `styles/kloq.css`, new `styles/kloq-theme.css` | The `@theme` blocks moved to `kloq-theme.css` | Only the theme must be in the app's Tailwind root; the rules then load with the Calendar page, not in the first stylesheet |

Outside the folder, the app wires kloq in: `src/index.css` imports `components/kloq/styles/kloq-theme.css` once (its `@theme` blocks compile only inside the app's Tailwind root; its tokens are scoped to `[data-kloq-root]`), and `features/calendar/calendar.css` imports `kloq.css`, so its rules load with the Calendar page, sizes the page and keeps kloq's portalled menus LTR.

Checks: the normal frontend lane type-checks and builds kloq like any source, with these exclusions, each kept as narrow as upstream needs:

- `vite.config.ts` lint override for `src/components/kloq/**`: turns off only the rules its upstream source trips: four shadcn rules (arbitrary values, inline styles, unknown classes, raw colours), six React hooks and refresh rules, `typescript/unbound-method`, `typescript/no-floating-promises`, two unicorn rules, `no-empty`, `no-useless-assignment` and `no-undef`. Feature code keeps every rule.
- `vite.config.ts` format `ignorePatterns` lists `src/components/kloq/**`, so `vp fmt` keeps upstream's formatting and a re-sync diffs cleanly.
- `src/qa/design-rules.test.ts` skips `components/kloq/` (its own UI kit and LTR by owner decision).

Re-sync with upstream (on demand, after reviewing current advisories, as for any generator run):

1. In `frontend/components.json` set `"rtl": false`, so the CLI keeps upstream's physical classes instead of rewriting them for RTL (the calendar is always LTR).
2. Run `pnpm dlx shadcn@latest add @kloq/kloq @kloq/calendar @kloq/timeline --overwrite` in `frontend/`. The `--overwrite` rule in DESIGN.md is about `components/ui`; here it is the point.
3. Delete the starter blocks it also writes to `src/components/kloq-blocks/` (`calendar.tsx`, `timeline.tsx`), and in `src/components/kloq/` `settings.ts`, `ui/number-field.tsx` and every file the table marks as removed; the app uses none of them. Remove `clsx` and `tailwind-merge` from `package.json` again.
4. Set `"rtl": true` again and reapply the local edits in the table above (drop any upstream has made unneeded, and update the table).
5. Review the diff of `src/components/kloq/` and `package.json`, then run the frontend lane and check the Calendar page in a browser at desktop and phone sizes, in English and Arabic.

## Document runtime

API startup construction of the document renderer/worker, its enable rules and shutdown behaviour are in [document delivery](specs/document-delivery.md).

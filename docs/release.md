# Official Kawave source and release status

This is the current source-to-production entrypoint. Dated lane handoffs describe
their individual checkpoints; this page records the current application release.

## Official locations

| Purpose | Location |
| --- | --- |
| Source branch | `main` |
| Primary checkout | `/Users/mohsinkhan/Documents/khanect-kawave` |
| Private source repository | <https://github.com/MohsinMMK/khanect-kawave> |
| Production application | <https://kawave.khanect.com> |
| Current local application | <http://localhost:15330> |
| Verification and release artifacts | GitHub Actions → Verify and package main |

Current workflow policy is defined in [CI verification](ci-verification.md).
Every main/manual/tag/merge-group gate remains full. Main pushes and manual dispatch on main
retain exact-SHA release artifacts; version tags must reference main history.
PR feedback uses conservative routing; PR and merge-group events exclude optimized packaging. Release
artifacts require the separate release job to succeed; verification is not deployment.

## 10 October UX simplification release

The current deployed application source is
`c7709e999386da8dacba5fcc92fd0417c864a787` (`main`, fast-forwarded from
`ux/simplify`), built by successful [GitHub run
38068316066](https://github.com/MohsinMMK/khanect-kawave/actions/runs/38068316066)
(plan, security, python, backend, frontend, four integration shards, verify and
release all passed). The first run on `929826f` (38067648974) stopped before
packaging because a new live test was missing from the integration shard
manifest; `c7709e9` adds it. Production selects
`/opt/khanect-kawave/releases/20261010-main-c7709e9`; the previous
`20261009-main-f205f6b` release remains installed. The release delivers the UX
simplification program (setup wizard and Home checklist, inline Settings, simpler
Sell with held sales, guided till, command palette, plain wording), the Phase 7
review fixes D1–D20, and cashier till attribution (owner decision FU-11 option 1).
See [the program handoff](ux-simplification/handoff.md).

The downloaded artifact SHA-256 was
`511d9bcc0ca12325057d824308a545a83ee9e6b30e09b29fcbe1a4bd823ad8e9`; all 238
packaged file hashes passed with no extra files, locally and again on the VPS
before installation. The running unprivileged `kawave` API executable matches
manifest SHA-256
`d40ce1a160aa17f769e4b0f88c1217f1f8b3e60f76cab0da035c28c8c088929a`. API startup
applied business migration 0082 `pos_held_carts` (ledger 70 rows through 81 → 71
rows through 82; control ledger unchanged at six rows) and added one empty table.
No environment-variable names were added and registration/email settings were not
changed. Health, HTTP→HTTPS redirect (308), 401 for unauthenticated Sell and
held-sale routes, the login page and the new frontend bundle
(`assets/index-CPg9siPk.js`, present in the artifact) passed. All 13 containers
kept their IDs; Caddy, the API and the backup timer stayed active.

Pre-release backup `20261010T165304Z` restored all 123 tables and post-release
backup `20261010T165357Z` restored all 124 tables into owned temporary databases
with matching per-table row counts; no temporary database remains. Rollback
requires restoring the pre-release backup together with the previous release,
because the migrations are forward-only. Local verification:
`KHANECT_DOCUMENT_RENDERER_EXECUTABLE=… ./scripts/verify-local.sh full` passed on
`929826f` (backend 344 unit + 277 Docker integration, frontend 187 files / 1759 tests
+ Sell 96, build, both audits, python 32), and the pre-push normal checks passed on
`c7709e9`. The production login page rendered in headless Chrome with this release's copy
("New owners finish a short setup after signing in."). Authenticated production
workflows were not exercised (production has no shop data or accounts created by
this release).

## 9 October invoice and quote redesign release

The current deployed application source is
`f205f6bc94a5d3d11ecf220ee3c7924bc333643a`, built by successful [GitHub run
37954615884](https://github.com/MohsinMMK/khanect-kawave/actions/runs/37954615884)
(attempt 2; attempt 1 failed only on the intermittent purchases-reader identifiers
test and the reorder policy race test, both passing on rerun). Production selects
`/opt/khanect-kawave/releases/20261009-main-f205f6b`; the previous
`20261008-main-7ec3c3e` release remains installed. The release delivers the
invoice/quote redesign rounds 1–2, the independent review fixes and the cashier
pricing follow-up ([plan](refinement/invoice-quote-redesign-plan.md)).

The downloaded artifact SHA-256 was
`a691c2466a7db02b90d8b251b0f7ff5866d9630ecb9e3bc07098849379c7976a`; all 226
packaged file hashes passed with no extra files before installation. The running
unprivileged `kawave` API executable matches manifest SHA-256
`438e127a5db3303522dda8c2e1674209fd40448afc0b87493e3a8e8c21c4e170`. API startup
applied business migrations 0075–0081 (ledger 63 rows through 74 → 70 rows
through 81; control ledger unchanged at six rows) and added seven empty tables
(`business_logo_assets`, `document_issue_presentations`,
`document_payment_terms_overrides`, `invoice_drafts`, `invoice_payment_reminders`,
`invoice_share_links`, `quote_decline_receipts`); every existing table count was
unchanged. No environment-variable names were added: `KHANECT_PUBLIC_APP_URL` was
already present and left unchanged, and email remains disabled. Readiness, trusted
HTTPS, HTTP→HTTPS redirect (308), 401 for unauthenticated business routes and the
login page passed. All 13 other containers kept their IDs; Caddy and the backup
timer stayed active. Browser review of production was not performed in this pass.

Pre-release backup `20261009T163142Z` restored all 116 tables and post-release
backup `20261009T163159Z` restored all 123 tables into owned temporary databases
with matching counts and row digests; both temporary databases were removed.
Rollback requires restoring the pre-release backup together with the previous
release, because the migrations are forward-only. Local normal and full
verification passed (`./scripts/verify-local.sh`, and
`./scripts/verify-local.sh full` with the Chrome renderer configured).

## 8 October POS refinement release

The 8 October application source was
`7ec3c3ecc4b04db4d94b0a6410b0cdc1a81b6609`, built by successful [GitHub run
37726525865](https://github.com/MohsinMMK/khanect-kawave/actions/runs/37726525865)
(full gate, four integration shards, audits and release packaging). Production
selects `/opt/khanect-kawave/releases/20261008-main-7ec3c3e`; the previous
`20261003-main-e278792` release remains installed for a binary rollback. The
release delivers POS refinement phases 6–15 and the Gate B/C browser fixes.

The downloaded artifact SHA-256 was
`db3d5dd893eae8d9cf63c151501be7b6790ef23dbaf83922de621d47f2c7a6da`; all 187
packaged file hashes passed with no extra files before installation. The running
unprivileged `kawave` API executable matches manifest SHA-256
`282193bfd3bb21470ab9237778e82e11e837b6a43400771fb11758f7e2f31cb1`. The release
adds no migrations and no environment-variable names; both migration ledgers
(63 business rows through 74, six control rows) and every table count are
unchanged. Trusted HTTPS, HTTP→HTTPS redirect, readiness, closed
registration/email, 401 for unauthenticated business routes, the live index and
all 161 built assets matched the release manifest. All 13 other containers kept
their IDs; Caddy and the backup timer stayed active. Browser review of the
production login was not performed in this pass.

Pre-release backup `20261008T052311Z` and post-release backup `20261008T052546Z`
each restored all 116 tables into an owned temporary database with matching
counts and row digests; both temporary databases were removed. Production still
contains no users, businesses or documents. Local normal and full verification
of the same source passed (`./scripts/verify-local.sh`, and
`./scripts/verify-local.sh full` with the Chrome renderer configured).

## 3 October IMEI intake release

The 3 October application source was
`e2787923dffaf7f2e63088f3b0f810106b925bfa`, built by successful [GitHub run
37119875665](https://github.com/MohsinMMK/khanect-kawave/actions/runs/37119875665).
Production selects `/opt/khanect-kawave/releases/20261003-main-e278792`.
All 187 packaged file hashes passed before installation; the running API matches
manifest SHA-256 `0cceb433657fa1dc77920e77f7cd2a748695958e5420fd1856f89ac3240a4c30`
and runs as the unprivileged Kawave user. Trusted HTTPS, readiness, HTTP redirect,
unauthorized business-route rejection, the live index and 40 entry assets passed.
The four lazy purchase, receiving, device and camera-scanner assets also matched
the exact release manifest. Production login and closed signup were reviewed in
the browser without creating an account or business.

Direct purchase and order receiving offer camera scan, paste and copy for device
identifiers. An optional second IMEI stays on the same physical device; saved
identifiers can be copied from Devices. Numbers retain leading zeros, scanner
Enter cannot submit the form, and malformed or repeated draft IMEIs are rejected.
Local browser acceptance posted both flows in an owned disposable shop, then
reopened the saved records and copied the raw numbers. Phone copy targets and
receiving at 700px, 900px and 1280px were reviewed. Physical camera and barcode
hardware acceptance remains pending; the software capture callback is tested.

Normal local verification passed **925 tests** plus formatting, lint, design
lint, types and frontend build. The targeted owned database posting regression
also passed. Independent Linux full verification on the exact deployed source
passed 279 Rust library tests, one CLI test, 253 database/PDF integration tests,
630 frontend tests across 100 files and 15 script tests (**1,178 total**), plus
both dependency audits and locked release compilation. Commands were:

```sh
./scripts/verify-local.sh
(cd backend && cargo test purchase_sale_payment_return_tradein_and_guards -- --ignored --test-threads=1)
# GitHub, using its configured Chrome and owned PDF evidence directory:
./scripts/verify-local.sh full
cargo build --locked --release --manifest-path backend/Cargo.toml --bins
```

Production still contains zero businesses, identities, users, memberships,
sessions, contacts, catalog items, devices, documents, journals, signup intents
and email outbox records. The 63 business migrations and six control migrations
are unchanged. Registration, email and outbound document delivery remain closed;
no local business data was copied or production records deleted. All 12 unrelated
containers retained their IDs, and the encrypted daily backup timer stays active.
Pre-release backup `20261003T120814Z` and post-release backup `20261003T121038Z`
each restored all 116 tables with matching counts and row digests; both owned
restore databases were removed. No dependencies, migrations or environment
variables were added. Evidence is retained locally under
`verification/current/imei-intake-20261003/`.

The release documentation commit changes no application files; runtime identity
remains `e278792` above. The earlier consolidation inventory is historical:
a separate unmerged `codex/ci-change-aware` branch and its worktree were created
while this release was running. At the final release check there are two local
branches and two worktrees, with only `main` on GitHub. Those CI changes are
preserved for their own verification and consolidation.

## 3 October consolidation checkpoint

The 15 feature branches cover identity and business isolation, documents and
numbering, customer quote approval, payments and credits, document artifacts,
frontend integration, commercial/contact fields and guarded transaction dates.
`historical-final-check` already combined those capabilities. Its source tree was
fast-forwarded into `main`; remaining equivalent or superseded lane commits were
merged with the already integrated tree retained. All branch tips remain in
`main` history. This avoids restoring older implementations over later fixes.

The before-state branch/worktree inventory, Git recovery bundle and ignored
browser-review artifacts are preserved locally under
`local-backups/consolidation-20261003/`. Generated dependencies and compiler output
are disposable; local database data, configuration and backups are separate from
source and are never packaged or pushed.

Consolidation is complete: **16 local branches → one `main`; 21 worktrees →
one primary checkout**. GitHub also contains only `main`. All 16 original branch
tips are ancestors of the final source, and recovery bundles preserve the earlier
inventory before cleanup.

The application source deployed at consolidation was
`7698a8aa15e559b6ef6f3db7642d866c45521530`, built by successful [GitHub run
37112099902](https://github.com/MohsinMMK/khanect-kawave/actions/runs/37112099902).
At that checkpoint, production selected `/opt/khanect-kawave/releases/20261003-main-7698a8a`.
All 186 packaged file hashes were verified before installation; the actual
running unprivileged API executable matches the release manifest. Trusted HTTPS,
HTTP redirection, readiness, unauthorized business-route rejection and the live
index plus 40 entry-asset hashes passed. Login and closed signup were reviewed at
1280×720 and 390×844; the staff path requires a private invitation. No account or
business was created during review.

Production contains **zero businesses, identities, users, memberships, sessions,
contacts, products, variants, services, devices, documents and journals**. Signup,
email and outbound document delivery remain closed. The existing database was
upgraded from 46 to 63 business migrations (latest version 74), plus six control
migrations; its standard structural tables are not shop seed data. No local
business records were copied and no production data was deleted. All 12 unrelated
containers retained their IDs. The daily encrypted backup timer remains active.

The pre-release encrypted backup `20261003T093250Z` restored all 80 original
table counts and row digests. The post-release backup `20261003T093735Z` restored
all 116 current public/control tables with identical counts and row digests.
Both owned temporary restore databases were removed. Existing same-VPS/offsite
recovery limitations in [operations](operations.md) still apply. A separate local
restore matched all 100 business tables before restarting the local application;
MOBITRON remains available at port 15330 with its persistent data preserved.

Combined verification repaired four application regressions: bounded media
uploads were intercepted by a smaller root JSON limit; concurrent provisioning
could collide with the separate unique schema index; quote issue responses used
nanosecond expiry values instead of PostgreSQL's stored microseconds; native
Chromium could evaluate readiness before navigation installed the expected
page. The fixes retain authorization, database identity checks, financial
triggers, renderer deadlines and sandbox rules. An asynchronous purchase-return
test now waits for its query before checking origin filtering. Older SQL fixtures
use the current date-admission and initial-sealing context, and timestamp tests
compare instants rather than fractional-zero formatting.

The unused shadcn generator CLI carried an unpatched dependency and was removed.
Installed components, lint rules and its licensed shared stylesheet remain; all
three CSS assets matched the preceding build byte-for-byte. The public build
includes the upstream license notice. Frontend and Rust dependency audits passed
with zero reported vulnerabilities.

Full local verification passed on `4a74126` with the same runtime code as the
release; the final source adds only the asynchronous test correction and public
license notice. The normal checks passed again on `7698a8a`. Independent Linux
full verification passed on the exact release source: 279 Rust library tests,
one CLI test, 253 database/PDF integration tests, 622 frontend tests across 99
files and 15 script tests (**1,170 total**), plus formatting, lint, types, build
and both audits. Ten Linux PDF fixtures produced 23 pages, with synthetic HTML
and PDFs retained in the build evidence. This is development renderer evidence;
production renderer isolation remains a separate acceptance gate.

The exact local full verification command was:

```sh
KHANECT_DOCUMENT_RENDERER_EXECUTABLE='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
KHANECT_DOCUMENT_PDF_EVIDENCE_DIR=/tmp/kawave-consolidation-navigation-final-pdf-20261003 \
./scripts/verify-local.sh full
```

The final normal check was:

```sh
./scripts/verify-local.sh
```

The targeted asynchronous check, from `frontend/`, was:

```sh
pnpm exec vp test --run src/features/purchases/purchases-workspace.test.tsx --maxWorkers=1 --no-file-parallelism
```

Linux ran `./scripts/verify-local.sh full` with its installed Chrome executable
and owned evidence directory, then:

```sh
cargo build --locked --release --manifest-path backend/Cargo.toml --bins
```

The final documentation commit does not change the deployed runtime source;
that checkpoint retained the application SHA above.

No application environment-variable names were added. Production explicitly keeps
the existing registration, email and delivery settings closed. Native PDF layout
was reviewed separately; the dedicated production renderer isolation gate remains
pending as described in [document delivery](specs/document-delivery.md#production-linux-packaging-assessment).

## What the old branches contained

A branch records a line of changes; a worktree is a separate folder used to work
on or review those changes. The 21 folders comprised 16 branch checkouts and five
detached review checkouts, rather than 21 separate products. The branch prefix
below was `codex/kawave-upgrade/` except for `main`.

| Previous branch | Work included | Result |
| --- | --- | --- |
| `main` | Original staff POS and account-entry design | Retained and advanced |
| `identity` | Account lifecycle, staff permissions, business isolation | Integrated |
| `documents` | Issued document identity, numbering and snapshots | Integrated |
| `quotes` | Customer quote approval and accepted terms | Integrated |
| `payments` | Receipts, credits, deposits, refunds and allocations | Integrated |
| `delivery` | PDF artifacts and durable email-delivery controls | Integrated; deployment gates below |
| `frontend` | Connected UI for the new backend capabilities | Integrated |
| `combined-check` | Combined feature verification and repairs | Integrated |
| `contacts-backend` | Stored business/customer commercial contacts | Integrated |
| `contacts-frontend` | Contact editors and display | Integrated |
| `contacts-integration` | Joined contact backend/frontend | Integrated |
| `migration-gap-fix` | Safe upgrade of existing businesses with migration gaps | Integrated |
| `historical-integration` | Guarded effective transaction dates | Integrated |
| `historical-contacts-integration` | Joined date and contact changes | Integrated |
| `historical-final-check` | Latest combined source and integration fixes | Consolidation source |
| `renderer-check` | Renderer lifecycle and PDF checks | Integrated |

[The original tips and preservation record](consolidation-inventory.json) retain
the exact correlation. Detached reviews were `foundation-check`,
`frontend-wiring-check`, `historical-backend-check`, `historical-check` and
`migration-check`; their reachable commits were preserved before removing the
folders. The remaining primary checkout is on `main`.

These are connected parts of one application. Identity and membership select the
business for staff actions; documents and quotes freeze the commercial facts;
payments and credits post against those facts. Contact fields and transaction
dates apply across those workflows. Artifact and delivery code uses the issued
document snapshots and permission checks. Combining the source does not combine
businesses or copy local business records into production.

## Release procedure

1. Commit reviewed work to `main`; run the normal local checks and the full suite
   for changes to business/auth/migration behavior.
2. Push `main`. The GitHub workflow verifies the exact source and builds a Linux
   application archive with a source commit and SHA-256 file manifest. It contains
   only compiled binaries and the built frontend, with no environment files,
   database dumps, local business uploads or review captures.
3. Before deployment, inspect production users/businesses/documents, the migration
   ledger and current release; take the existing encrypted production backup.
4. Upload and verify the exact successful build. Install an immutable release under
   `/opt/khanect-kawave/releases/`, then switch `current` and restart only the
   Kawave API service. Preserve Caddy, unrelated services and persistent data.
5. Check trusted HTTPS, readiness, registration closure, unauthorized access,
   asset hashes, both migration ledgers and unchanged zero-business counts. Review
   desktop and phone account entry in the browser.
6. Take an encrypted backup of the new release and restore it into an owned
   temporary database. Compare table counts and row digests, then remove only that
   temporary database. Record the release source, build run and recovery result
   on this page.

Deployment remains an explicit release operation; CI does not receive production
credentials or automatically migrate the VPS. Applied database migrations cannot
be undone by switching to an older binary. Prefer forward repair; restoring a
backup is a separate data-loss decision if records were written after it.

Public signup requires separately verified mail-provider settings. Document PDF
exports require an explicitly configured renderer; outbound delivery requires
its separate enable flag and accepted provider configuration. Shipping the code
does not establish email receipt, physical hardware certification or accounting
acceptance. See [operations](operations.md), [status](status.md) and
[document delivery](specs/document-delivery.md) for those boundaries.

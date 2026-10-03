# Official Kawave source and release status

This is the current source-to-production entrypoint. Dated lane handoffs describe
their individual checkpoints; this page records the consolidated release.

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

## 3 October consolidation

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

The deployed application source is
`7698a8aa15e559b6ef6f3db7642d866c45521530`, built by successful [GitHub run
37112099902](https://github.com/MohsinMMK/khanect-kawave/actions/runs/37112099902).
Production now selects `/opt/khanect-kawave/releases/20261003-main-7698a8a`.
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
release identity remains the application SHA above.

No application environment-variable names were added. Production explicitly keeps
the existing registration, email and delivery settings closed. Native PDF layout
was reviewed separately; the dedicated production renderer isolation gate remains
pending as described in [document delivery](document-delivery.md#production-linux-packaging-assessment).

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
[document delivery](document-delivery.md) for those boundaries.

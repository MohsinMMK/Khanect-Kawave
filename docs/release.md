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

Local aggregate verification passed for application source
`46a64cd646fc118264c7bdbe3771150ddef5cf3b`. Linux found a quote-expiry precision
difference; the issue response now reads the stored expiry and a regression
forces nanoseconds on every platform. The independent Linux verification and
release publication are rerunning with that correction. The pre-update
production release is `20261001-initial`; a fresh read-only inspection found zero
users, parties and documents and business migration version 46. No data was
deleted. Production registration and outbound email remain closed. Local business
records are not production seed data.

The combined checks found and repaired two application regressions: the root
JSON date gate was overriding larger bounded image-upload limits, and concurrent
provisioning of one business could hit its separate unique schema index. The
latter now handles both unique constraints while retaining the subsequent
business/schema identity check; see PostgreSQL's [ON CONFLICT semantics](https://www.postgresql.org/docs/18/sql-insert.html#SQL-ON-CONFLICT).
Older direct-SQL fixtures now enter through the root date admission and initial
sealing context, without disabling financial triggers or changing migrations.
A timestamp assertion compares instants rather than optional fractional-zero
formatting. All 253 database/PDF integration checks passed after the concurrency
repair. The subsequent frontend dependency audit found an unused generator's
unpatched dependency; its package was removed while retaining the licensed shared
CSS and installed components. All three built CSS assets are byte-identical to
the preceding build. The final local full check passed 278 Rust library tests,
one CLI test, 253 database/PDF integration tests, 622 frontend tests across 99
files and 15 script tests (1,169 total), plus format, lint, type, build and both
dependency audits.

The exact local verification command was:

```sh
KHANECT_DOCUMENT_RENDERER_EXECUTABLE='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
KHANECT_DOCUMENT_PDF_EVIDENCE_DIR=/tmp/kawave-consolidation-dependency-final-pdf-20261003 \
./scripts/verify-local.sh full
```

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

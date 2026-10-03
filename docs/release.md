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

Aggregate verification and release publication are in progress. The pre-update
production release is `20261001-initial`; a fresh read-only inspection found zero
users, parties and documents and business migration version 46. No data was
deleted. Production registration and outbound email remain closed. Local business
records are not production seed data.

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

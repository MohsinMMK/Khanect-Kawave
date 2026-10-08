# Local readiness, recovery and hardware

## Readiness is an inventory, not approval

Owner-only Settings → Readiness reads existing profile, catalog, staff, period, stock, document, till and audit facts. It writes nothing and never creates sample business activity. There is no automatic `ready_for_local_pilot` certification.

The profile check requires an active serialized variant for electronics or quantity variant for general retail. Period check requires an open period covering today. Document/stock facts exclude reversed sources. The stock step observes recorded stock activity, which can start with a real purchase; it does not verify opening balances or their accuracy. Till check requires a closed zero-variance session. Audit-row existence does not prove review; final linked-run review stays manual. Return history is optional: never fabricate a return to satisfy a checklist.

## Clean-business rehearsal

Use a disposable database, not protected local or production data:

1. Confirm profile/capability dependencies; create a separate cashier/accountant login.
2. Open the applicable period and create a real representative catalog item.
3. If cutover stock exists, enter verified counts/costs in one balanced opening document. Otherwise begin with a purchase; do not invent opening values.
4. Post purchase → sale → partial receipt, with a linked return only when the representative case requires one. Inspect document, journal, stock and party balances. A receipt is collection, not new revenue.
5. Open the till before cash activity; count and close it against computed expected cash. Investigate variance rather than forcing a balance.
6. Review audit and bounded report exports. Record the exact linked workflow, not unrelated historical facts.

Catalog import is preview-first, atomic and nonstock/nonfinancial. Invalid opening data rolls back document, journal, stock, identity and subledger together. Inventory value comes from submitted inventory facts, not extra inventory-account GL lines.

Save a linked-run receipt before calling the rehearsal accepted:

- UTC date, source commit plus uncommitted source manifest, runtime identity, disposable business/profile and actor roles.
- Exact purchase, sale, receipt, optional return and till IDs; journal/stock/subledger reconciliation and counted-versus-expected cash, using exact QAR values.
- Applied report/export scope, artifact identity and saved-state readback; audit reviewer, review date and verdict.
- Failed or skipped steps and reasons, with owner/accountant decisions still pending. Do not include passwords, tokens, payment-card data or unrelated shop data.

Readiness observations cannot supply this receipt. [Release evidence](release.md) is dated; this procedure does not refresh production state. The [real-shop prerequisites below](#before-real-shop-use) remain separate, including authenticated owner workflows, provider delivery, hardware calibration, accounting/statutory approval, offsite/key-loss recovery and external backup-failure alert delivery.

## Restricted backup/restore scripts

`scripts/backup-rehearsal-db.sh` and `scripts/restore-rehearsal-db.sh` are **rehearsal tools, not production backup management**.

Guards before connection:

- Explicit loopback URL, no query/fragment, port in 55000–55999; 5433 and remote hosts rejected.
- Source name matches `khanect_rehearsal_source_[a-z0-9_]+`; destination matches `khanect_rehearsal_restore_[a-z0-9_]+`.
- Source/destination distinct; connected database name checked again with `psql -X`.
- Restore destination must be empty across nondefault schemas and public relations/functions/types/extensions.
- Backup is mode 0600, published exclusively; existing output cannot be overwritten.
- Restore uses `ON_ERROR_STOP` and one transaction; failures roll back schema/data.
- Plain SQL removes only the newer client `SET transaction_timeout` command for PostgreSQL 16 compatibility; it does not skip schema/data errors.

Example after creating two **owned disposable** databases on an isolated server:

```sh
DATABASE_URL='postgres://USER:PASSWORD@127.0.0.1:55436/khanect_rehearsal_source_check' \
KHANECT_REHEARSAL_DB_NAME='khanect_rehearsal_source_check' \
KHANECT_REHEARSAL_DB_PORT=55436 \
KHANECT_BACKUP_FILE='/tmp/khanect-rehearsal.sql' \
./scripts/backup-rehearsal-db.sh

DATABASE_URL='postgres://USER:PASSWORD@127.0.0.1:55436/khanect_rehearsal_restore_check' \
KHANECT_REHEARSAL_SOURCE_DB_NAME='khanect_rehearsal_source_check' \
KHANECT_REHEARSAL_DB_NAME='khanect_rehearsal_restore_check' \
KHANECT_REHEARSAL_DB_PORT=55436 \
KHANECT_BACKUP_FILE='/tmp/khanect-rehearsal.sql' \
./scripts/restore-rehearsal-db.sh
```

After restore, compare migration ledger, document/journal/stock/device/warranty counts, balanced totals and sample identity snapshots. Only start a newer API on the disposable restored database with an isolated dotenv/runtime; startup applies migrations.

Guard tests:

```sh
python3 -m unittest discover -s scripts/tests -v
KHANECT_REHEARSAL_TEST_ADMIN_URL='postgres://USER:PASSWORD@127.0.0.1:55436/postgres' \
KHANECT_REHEARSAL_TEST_PORT=55436 \
./scripts/tests/rehearsal-db-integration.sh
```

The integration script creates and removes only its named rehearsal databases. Supply an owned isolated server, never the protected local environment. A passing rehearsal does not establish production scheduling, encryption, off-host retention, recovery objectives or monitoring.

## Printer and keyboard-wedge scanner

Catalog label presets:

| Preset | Label | Gap | Columns |
| --- | --- | --- | --- |
| Compact | 25 × 20 mm | 2 mm | 3 |
| Standard | 60 × 40 mm | 3 mm | 3 |
| Wide | 100 × 50 mm | 3 mm | 2 |
| Custom | Width 25–120 mm; height 20–80 mm | 0–20 mm | 1–6 |

Preview and print share physical geometry. Local Code 128 accepts printable ASCII. Identity overflow or barcode density below one CSS pixel/module at 100% blocks print.

Calibration:

1. Select measured media. Print one label at **100%**, with fit-to-page disabled.
2. Measure it. Correct driver media/scale, not app dimensions, for a driver mismatch.
3. Scan in Settings → Printer and scanner; confirm exact saved SKU/variant.
4. Repeat after changing printer, media, browser print options or scanner.

Scanner suffix is local-browser preference: Enter default or Tab. Empty Tab, Shift+Tab and modified keys retain navigation. Successful verification clears input. In Sell, a quantity barcode selects the existing item form; staff still review/add/post. A serialized-variant barcode does not identify a physical device; use device identifiers.

Test unknown scans and recovery, narrow-label rejection, keyboard navigation, desktop/390×844, light/dark and RTL. Browser PDF checks do not prove physical printer/scanner behavior.

## Before real shop use

Complete remaining browser matrices and hardware calibration; validate real opening balances and accounting with the owner's accountant; review Arabic/statutory receipt wording, tax obligations and warranty terms; provide approved hosting/TLS, secure cookies, operational monitoring, backup/restore operations and network/power procedures.

No printer, scanner, drawer, terminal, scale, carrier, SMS or email integration is certified. Notification previews do not send messages. See [Status](status.md) for what was actually verified.

## Local safety copies

Ignored `local-backups/database/` holds an existing database backup, `source/` holds saved pre-edit source copies, and `exports/` holds a possibly business-relevant export. None is application code or seed data. Do not delete or restore them into protected or populated databases. The pre-consolidation Markdown archive is stored here as a recovery copy, not as an active documentation set.

## Existing Hostinger hosting and VPS deployment — 1 October 2026

The main website remains on the existing Hostinger Business hosting plan. Hostinger manages the `khanect.com` DNS zone; only `kawave A 194.164.149.3`, TTL 300, was added. Root CDN, www, mail and every other record were verified unchanged against Hostinger's automatic pre-change snapshot. No paid service, upgrade, new domain or persistent MCP permission was added.

Kawave is available at **https://kawave.khanect.com/login**. Native Caddy on the existing Ubuntu VPS serves the immutable frontend and forwards `/api/*` to the native restricted `khanect-kawave-api.service` on `127.0.0.1:18110`. The `kawave` system account has no login shell, sudo or Docker-group membership. The API uses `COOKIE_SECURE=true` and only `ALLOWED_ORIGINS=https://kawave.khanect.com`. PostgreSQL 18.6 runs in its own Docker Compose project with a dedicated bridge, durable `/srv/khanect/data/khanect-kawave/postgres` bind mount and `127.0.0.1:55432` publishing. The app database role owns only this fresh database and has no superuser, database/role creation, replication or RLS-bypass privileges.

The primary source checkout remains this Mac folder. Linux release binaries were compiled from locked source in an ephemeral Rust 1.98.1 container on the VPS, capped at 1.5 CPUs/3 GB. Root-owned immutable release files live under `/opt/khanect-kawave/releases/20261001-initial`; `/opt/khanect-kawave/current` selects the release. API limits are one CPU/768 MB; PostgreSQL limits are half a CPU/1 GB. Passwords and the backup encryption key were generated only on the VPS in root-only mode 0600 files. Never print those files or copy credentials into Git/chat.

The initial deployment has zero users and no copied shop/sandbox business data. It contains the application's standard structural seed chart and 46 migrations. The user must provision the first owner privately from their own Terminal:

```sh
ssh -t khanect-vps 'sudo /usr/local/sbin/khanect-kawave-owner-setup'
```

This prompts for the username and a hidden, confirmed password, runs the existing bootstrap as `kawave`, then takes an encrypted backup. No default owner or browser-based bootstrap exists. Successful production login, issued-cookie inspection and authenticated business workflows remain unverified until this user step.

`khanect-kawave-backup.timer` runs daily at 04:00 UTC with up to five minutes randomized delay, retaining the latest 14 completed snapshots under `/srv/khanect/backups/khanect-kawave`. Dumps and release/config archives are encrypted with a VPS-local root-only key; checksum verification and a disposable restore matched all 80 public tables and 46 migration rows. The restore database was removed. This supports a target of roughly 24 hours between successful scheduled backups, not a guaranteed recovery objective. Same-VPS backups do not protect against loss of the whole server or encryption key. Hostinger's account-specific provider-backup entitlement and an offsite restore were not verified; no paid daily-backup upgrade was enabled.

Runtime checks passed trusted HTTPS, HTTP→HTTPS redirection, readiness, unauthenticated access rejection, missing/untrusted Origin rejection, invalid login without cookies, desktop/mobile login rendering and app-specific API/database restart recovery. All 12 other running containers kept their IDs/start times and existing health checks passed. The normal Mac check passed 135 Rust, 430 frontend and 12 script tests; 121 DB integration tests were ignored in this deployment pass. Hardware/accounting/business acceptance is still governed by the sections above.

The main website's prepared `/kawave` landing is not published yet. Its existing GitHub Actions/SCP workflow remains the publication path and is awaiting explicit commit/push/deploy approval. No Kawave GitHub repository was created. A dedicated Kawave Uptime Kuma monitor was not added; existing shared monitoring was preserved.

The backup robustness follow-up on 1 October includes all eight recovery unit/helper definitions in encrypted archives, excluding the encryption key. Cleanup removes only marked unpublished scratch with validated names, root ownership, private modes and known regular-file contents; completed backups, unmarked/unknown content and symlinks are preserved. Seven cleanup fixture scenarios and an isolated injected shell-failure test passed without production DB/secret access. An intentional temporary systemd failure proved local OnFailure journal/root-only status visibility. The new encrypted backup at `20261001T203717Z` restored all 80 table counts and 46 migrations with zero users, and the disposable restore database was removed. Failed backup visibility is local via systemd/journal and `/var/lib/khanect-kawave-backup`; no external alert delivery or additional monitor credentials were added. Same-VPS/offsite and first-owner limitations remain as above.

Official references: [Hostinger A records](https://www.hostinger.com/support/4468886-how-to-manage-a-records-at-hostinger/), [Docker loopback publishing](https://docs.docker.com/engine/network/port-publishing/), [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https), [PostgreSQL dumps](https://www.postgresql.org/docs/18/backup-dump.html), [Hostinger provider backups](https://www.hostinger.com/support/1583232-how-to-back-up-or-restore-a-vps-at-hostinger/).

## Consolidated main release — 3 October 2026

The earlier infrastructure checkpoint above is historical. The official private
source repository is now <https://github.com/MohsinMMK/khanect-kawave>, containing
only `main`; the Mac has one primary worktree. Application
`7698a8aa15e559b6ef6f3db7642d866c45521530` was deployed under
`/opt/khanect-kawave/releases/20261003-main-7698a8a` at that checkpoint; the
current release is recorded in [release status](release.md).
The prior immutable release and encrypted backups remain available. See
[official release status](release.md) for exact verification commands and the
branch preservation record.

The live API executable and 186 release-file hashes were verified. Business
migrations are now 63 rows through version 74; the control ledger has six rows.
All businesses, identities, users, memberships, sessions, contacts, catalog items,
documents and journals remain empty. Registration, email and outbound document
delivery are explicitly closed; no new application environment-variable names
were introduced. TLS, readiness, unauthorized-route rejection, frontend hashes,
and desktop/phone login and closed-signup rendering passed. No local shop data
was copied, and all 12 unrelated containers retained their IDs.

Encrypted pre-release snapshot `20261003T093250Z` restored all 80 original tables;
post-release snapshot `20261003T093735Z` restored all 116 current public/control
tables with matching row counts and sorted-row digests. Owned temporary restore
databases were removed. The existing daily timer remains active. Same-VPS backups
still do not establish offsite recovery or protection against losing the server
and encryption key. First-owner authenticated workflows, provider email receipt,
production renderer isolation and hardware/accounting acceptance remain pending;
no account was created during deployment or browser review.

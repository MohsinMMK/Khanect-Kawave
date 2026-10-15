# Next session: open problems to fix

Written 13 October 2026 after the Settings refinement and shared page header work (`main` at `4849c28`, pushed but not deployed). Start a session with: "Read docs/next-session.md and fix the problems in it."

This file is temporary. The project rule is one backlog in [status](status.md#open-backlog), so as each item here is fixed, remove it from this file and from the status backlog. Delete this file when it is empty.

## Before you start

1. Read [AGENTS.md](../AGENTS.md), then the doc for the area you touch (DESIGN.md and [workspaces](workspaces.md) for UI, [architecture](architecture.md) and [policies](policies.md) for money or stock).
2. Work in the [isolated runtime](development.md#isolated-manual-runtime) on non-protected ports. Never touch database port 5433, services 5173/8080 or `backend/.env`. Stop processes by PID.
3. Verify with `./scripts/verify-local.sh` while working and `./scripts/verify-local.sh full` before any push. The full run needs `KHANECT_DOCUMENT_RENDERER_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`.
4. Browser checks: Playwright is installed globally (`require("/opt/homebrew/lib/node_modules/playwright")`). Check changed screens at 390, 900, 1100, 1240 and 1440px, and in Arabic for translated screens.
5. Pushing `main` deploys. Follow "Before pushing or deploying" in AGENTS.md exactly.

## 1. Release blockers (do first)

- **CI runs on self-hosted runners.** GitHub-hosted runners were blocked by a billing failure. The two VPS runners keep a Rust build cache, and the frontend lane runs on the owner's Mac while it is online (see [CI runner](operations.md#ci-runner) and [Mac runner](operations.md#mac-runner)). A full run takes about 22 minutes with the Mac, about 35 without; docs-only pushes to `main` skip it. Pushing `main` builds the release artifact; watch the run until it is green.
- **Manual release for migration 0083.** The release adds `0083` (per-person permissions), so the automatic deployer holds it. After CI is green, follow [Manual release](operations.md#manual-release):
  - Download the artifact with `gh run download <run> -n kawave-linux-<sha>` and verify the manifest locally with `verify_manifest` from `scripts/vps/kawave-autodeploy.py`.
  - Stage it with an install script in `/tmp/kawave-release` on the VPS. The owner runs it with one `! ssh -t khanect-vps 'sudo bash /tmp/kawave-release/install-release.sh <sha> <artifact> <sha256>'` command; agents cannot run sudo on the VPS.
  - The script must do these steps, in this order:
    1. Pause the autodeployer (touch `paused`, flock the lock).
    2. Verify the artifact SHA-256 and the manifest.
    3. Take an encrypted pre-release backup (`/usr/local/sbin/khanect-kawave-backup`).
    4. Install into `/opt/khanect-kawave/releases/<date>-main-<short>` and switch `current`.
    5. Restart only `khanect-kawave-api.service`. Startup applies the migration.
    6. Check that `/api/ready` passes and that the running binary hash matches the manifest.
    7. Take a post-release backup.
    8. Resume the autodeployer.
  - **Do not switch back to the old binary on failure**: it cannot start on the migrated ledger. Stop instead, and report the pre-release backup.
  - Production has no ready managed businesses (see OPS-1), so no `khanect-migrate-business` step is needed.
  - Then update [status](status.md): the current production release (latest migration `0083`), a release-history row, and remove SET-2.
- Clean up the VPS staging directory afterwards.

## 2. Fix without owner approval

These are code-only and follow existing rules. Status backlog IDs are in brackets.

- **Main chunk size** [PERF-1]: 756 kB, 221 kB gzip. `frontend/src/lib/i18n/i18n.ts` imports every English and Arabic catalog eagerly. Load the Settings, Team and Profile catalogs with the Settings route. `t()` is synchronous, so add a loaded-catalog gate. Also try Rolldown `codeSplitting` groups for `@base-ui/react`. Measure with `pnpm exec vp build --sourcemap` and compare the `index-*.js` size before and after.
- **Page header gaps** [UI-1] in `frontend/src/components/workspace-toolbar.tsx`:
  - `moreActions` needs radio items and label rows.
  - `description` is hidden on phones.
  - A route (`render`) primary action ignores `pending`, so Home's Checking states show no spinner.
  - Batches & expiry (`features/inventory/lots-workspace.tsx`) should move Load into `primaryAction`, which can now be disabled.
- **Smaller header findings from review** (not yet in status):
  - Devices "Search by" (IMEI or serial) is invisible state: there is no chip or badge when Serial is chosen (`features/devices/devices-workspace.tsx`, `filters` prop).
  - Stock history's Export CSV keeps a text button on the phone header. Move it into `moreActions` on phones (`features/inventory/stock-movements-workspace.tsx`).
  - On one-line headers the toolbar renders an empty `meta` wrapper when the meta content is hidden by a breakpoint (Devices date below 2xl), adding one extra gap.
  - Safari does not focus buttons on click, so tapping Done in the phone search with an empty field skips returning focus to the search button (`closeEmptySearchOnBlur`).
  - Purchase orders search, status and sort now persist when you open an order and come back (state moved up to `purchase-orders-workspace.tsx`). Confirm this is wanted, or reset them.
- **Warranty terms counter** [SET-6]: the screen counts characters, but the server limit is 4,000 bytes. Count UTF-8 bytes so long Arabic text is caught before saving.
- **Leftover role wording** [SET-3]: the shared permission alert ("Your role can't …"), the parties cashier note, and the `FormSheet` close/discard and password show/hide labels. They should be per-person and translated.
- **Empty states and retry labels** [FU-07]; **`useRetainedPostingGuard` re-registers every render** [FU-08]; **stock count Base UI warning and aborted document requests** [FU-10].
- **Leftover shop wording** [COPY-2] and **sample accessories without a unit** [DEMO-1].
- **Flaky tests under load** [TEST-1, TEST-2]: make them deterministic rather than raising timeouts.
- **Arabic for the remaining screens** [I18N-1]: a large job. Do it screen by screen with the `useT()` catalogs, Sell and invoices first.

## 3. Needs the owner first (ask, do not build)

- Questions from the last release:
  - Should an accepted invitation reset that person's permissions to the role defaults (current behaviour)?
  - Should cashiers be able to revise quotes (the server allows it, the screen does not) [SET-5]?
  - Should Sell stay a separate overlay and Reports keep its filters in the page body?
  - Is the shared header's two-row layout on a 900px tablet with the sidebar open acceptable?
- Items needing a migration or an invariant change: SET-1 (CR and tax number), REV-1/REV-8 (card refunds after payout), REV-2 (lock scope), REV-3 (transfer event kind), REV-4 (two batches per purchase), REV-5, POS-1 (multi-till), OPS-1 (managed-business upgrade path).
- UX decisions O1–O15 and M1 in [status](status.md#needs-an-owner-decision).

## Leave alone

- The `kawave-mobitron-local-postgres` container (port 55230) belongs to another project.
- OPS-2 (the autodeployer token expires 2027-10-12) is a date reminder, not work for now.

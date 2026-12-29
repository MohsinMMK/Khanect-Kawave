# Operations

Production topology, releases, backups, managed-business upgrades, hardware and shop readiness. Local setup and CI are in [development](development.md); release history and current acceptance evidence are in [status](status.md).

## Production topology

| Item | Value |
| --- | --- |
| Source of truth | `main` in the public repository <https://github.com/MohsinMMK/Khanect-Kawave> |
| Production URL | <https://kawave.khanect.com> (landing page at `/`, sign in at `/login`) |
| Build artifacts | GitHub Actions → "Verify and package main" → `kawave-linux-<sha>` |
| CI runners | GitHub-hosted `ubuntu-24.04` runners, one fresh machine per job; see [CI runners](#ci-runners) |
| Host | Existing Ubuntu VPS (SSH alias `khanect-vps`), shared with unrelated containers that release work must not touch |
| DNS | `kawave.khanect.com` is served through Cloudflare's proxy; the main website stays on Hostinger shared hosting |
| Web server | Native Caddy: automatic HTTPS, HTTP→HTTPS redirect (308), serves the release frontend, forwards `/api/*`, `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource/*` to the API, and compresses responses (`encode zstd gzip`); the API does not compress. Hashed `/assets/*` files that exist are sent with `Cache-Control: public, max-age=31536000, immutable` and a missing one is a 404; every other path falls back to `index.html` with `no-cache` |
| API | `khanect-kawave-api.service` (systemd) on `127.0.0.1:18110`, running as system user `kawave` (no login shell, no sudo, not in the Docker group). Limits: 1 CPU, 768 MB. |
| API settings | `COOKIE_SECURE=true`; `ALLOWED_ORIGINS=https://kawave.khanect.com`; `KHANECT_PUBLIC_APP_URL` set; registration open; lifecycle email through Resend (`KHANECT_EMAIL_MODE=resend`, sender `no-reply@khanect.com`; DNS: `resend._domainkey` TXT and `send`/`rsend` CNAMEs, one SPF record kept for Zoho, whose MX handles the khanect.com inboxes); `KHANECT_ACCESS_APPROVER_EMAIL` set; the Console's `KHANECT_CONSOLE_TOTP_KEY` set ([Console accounts](#console-accounts)); document delivery closed; Google sign-in on, with its client ID and secret set ([Google sign-in](#google-sign-in)); connected apps on, with webhooks, Resend's email news and discovery ([Connected apps](#connected-apps)) |
| Client IP | Caddy proxies from `127.0.0.1`, so the API sees only loopback. Set `KHANECT_TRUST_LOOPBACK_PROXY=true` in the API environment so the login throttle, pre-auth cooldowns and public-route throttle key on the real visitor (the right-most `X-Forwarded-For` entry). Caddy sets that entry itself; do not configure `trusted_proxies`. Add it once on the VPS, then restart the API. Off by default. |
| Shutdown | The API handles SIGTERM (what systemd sends on stop and restart) and Ctrl-C: it stops accepting requests, lets in-flight requests finish, then waits up to 90 s for the document worker. The unit's drop-in `/etc/systemd/system/khanect-kawave-api.service.d/stop-timeout.conf` sets `TimeoutStopSec=120s` so systemd allows that drain; keep it above 90 s. |
| Time limits | Every API request connection stops a statement after 30 s and an idle open transaction after 60 s; financial reports stop at 10 s (`503 statement_timeout`). Startup migrations, provisioning, the business upgrade and the shop export use their own limits. The minute sweep also deletes sign-ins that ended more than 30 days ago, keeping the newest per person and device, and in the legacy shop and every ready managed shop marks ended warranties `expired` and opens the next accounting period within 30 days of the latest one's end (`period.open_next`). A shop whose pool is cached is swept through that pool; any other shop through a one-off connection that never enters the 10-shop cache. |
| Database | PostgreSQL 18.6 in its own Docker Compose project and bridge network, published on `127.0.0.1:55432`, data bind-mounted under `/srv/khanect/data/khanect-kawave/postgres`. Limits: 0.5 CPU, 1 GB. Started with `shared_preload_libraries=pg_stat_statements` and `pg_stat_statements.track=top` (extension created in the `postgres` database), so the admin role can read the busiest statements; the compose file is `/srv/khanect/stacks/khanect-kawave/compose.yml`. The app role owns only its database: no superuser, database/role creation, replication or RLS bypass. The API opens at most 40 connections, so `max_connections` must stay well above that; it is 100. |
| Releases | Root-owned immutable directories `/opt/khanect-kawave/releases/<YYYYMMDD>-main-<shortsha>`; `/opt/khanect-kawave/current` selects the active one. Keep the previous release installed. |
| Secrets | Passwords and the backup encryption key exist only on the VPS in root-only mode-0600 files. Never print them or copy them into Git or chat. |
| Backups | `khanect-kawave-backup.timer`; `khanect-kawave-offsite.timer` copies them to Cloudflare R2 every hour ([Production backups](#production-backups)) |
| Local persistent runtime | A separate local shop runtime (MOBITRON, `http://localhost:15330`) holds real local data. Treat it as protected; it is not a development target. |

### Public pages and the app shell

`pnpm run build` ends with `qa/prerender.ts`, which writes these into `dist/` beside the app:

| File | What it is |
| --- | --- |
| `index.html`, `privacy.html`, `terms.html` | The public pages, complete without JavaScript, each with its own title, description, canonical address, link preview and structured data |
| `app-shell.html` | The empty app page for every other address, marked `noindex` |
| `robots.txt`, `sitemap.xml`, `llms.txt` | For search engines and AI assistants. `/api/` is not disallowed: the landing page asks it whether someone is signed in, and Google renders the page |

Caddy answers an address with its own file, then its folder's `index.html` (this is what `/` needs: without it `/` gets the `noindex` app shell), then its `.html` file, then the app shell:

```caddyfile
try_files {path} {path}/index.html {path}.html /app-shell.html /index.html
```

With the earlier rule (`try_files {path} /index.html`) every screen still works, but `/privacy`, `/terms` and app addresses are sent with the landing page's text and title until the app loads, so search engines see copies of `/`. The rule is safe to install before or after the release: a release without these files falls through to `index.html`.

### First owner

No default owner or browser bootstrap exists. The owner provisions the first account privately from their own terminal:

```sh
ssh -t khanect-vps 'sudo /usr/local/sbin/khanect-kawave-owner-setup'
```

It prompts for a username and a hidden, confirmed password, runs `khanect-bootstrap` as `kawave`, then takes an encrypted backup.

### Google sign-in

Sign in with Google needs a Google OAuth client ([platform spec](specs/platform.md#sign-in-with-google)). One-time setup in the Google Cloud console:

1. **Google Auth Platform › Branding:** app name Khanect Kawave, a support email (Google offers only the signed-in Google account or a Google Group it manages), home page <https://kawave.khanect.com>, privacy policy <https://kawave.khanect.com/privacy>, terms <https://kawave.khanect.com/terms>, authorized domain `khanect.com`, developer contacts including `connect@khanect.com`. Uploading a logo makes Google review the brand (it needs `khanect.com` verified in Google Search Console) before the logo shows.
2. **Audience:** External.
3. **Clients › Create client › Web application:** authorized redirect URIs `https://kawave.khanect.com/api/auth/google/callback` and, for local testing, `http://127.0.0.1:15200/api/auth/google/callback`. No JavaScript origins are needed (the browser never calls Google's scripts).
4. Put `KHANECT_GOOGLE_CLIENT_ID` and `KHANECT_GOOGLE_CLIENT_SECRET` in the API's environment file on the VPS (root-only, mode 0600), never in Git or chat, and restart the API. `KHANECT_PUBLIC_APP_URL` is already set to the production origin, which makes the redirect URI above. Check the journal for "Google sign-in is on"; "Google sign-in is off: …" names the bad setting, and the API keeps running without Google.

Google signup also needs registration open; email delivery does not. It uses control migration `0010_external_sign_in`. Caddy already serves the app for every path outside `/api/*`, including the `/auth/google/done` page that closes the Google window.

### Shop access

New shops wait for approval after setup ([platform spec](specs/platform.md#shop-access)). The everyday way to approve is the Console, with a [Console account](#console-accounts) at `/console/sign-in` (linked from the landing-page footer; [platform spec](specs/platform.md#console)). The Console lets in only shops that finished setup; a shop still in setup is not approved there. Each Console approval asks for a reason and is stored as `console`, with a `shop.approve` row in `console_audit`. With `KHANECT_ACCESS_APPROVER_EMAIL` set in the API's environment file (and lifecycle mail working), each new shop sends one email with an Approve button and the 6-digit code to hand to the shop. The backup is the operator command, run as `kawave` with the API's environment:

```sh
ssh -t khanect-vps 'sudo systemd-run --quiet --pipe --wait --collect --uid=kawave --gid=kawave -p EnvironmentFile=/etc/khanect/kawave.env -p WorkingDirectory=/var/lib/khanect-kawave /opt/khanect-kawave/current/bin/khanect-shop-access list'
```

`list` prints one tab-separated line per waiting shop (business id, requested time, whether the approval email was queued (`emailed`: a code exists; delivery shows in the email queue), owner email, shop name). A shop that finished setup before the approver address was set shows `no`; once `KHANECT_ACCESS_APPROVER_EMAIL` is set and the API restarted, the recovery worker emails it within a minute. Replace `list` with `approve BUSINESS_ID` to let one in; it prints whether the shop was waiting. The shop's waiting page opens by itself within 10 seconds. Shops that existed when control migration `0011_shop_access` ran stayed open; every later one waits.

### Console accounts

`KHANECT_TWO_FACTOR_KEY` (base64 of 32 new random bytes) seals the shops' saved two-factor secrets from the next start. Set it only after a release that reads it is settled: an earlier release cannot read sealed secrets, so anyone with two-factor on could not sign in after a rollback. Keep it with the other secrets.

The Console is on while `KHANECT_CONSOLE_TOTP_KEY` (base64 of 32 new random bytes, for example from `openssl rand -base64 32`, a secret like the outbox key) is in `/etc/khanect/kawave.env` and the API has restarted; startup logs "the Console is on". Keep the key with the other environment secrets: a lost or changed key makes every saved authenticator unreadable, and each operator then needs `reset-two-factor`. `KHANECT_EMAIL_OUTBOX_KEY` is the same kind of key with no second key to fall back on: every email still queued when it changes is marked dead as `tampered`, and quotes sent before the change stop sending their decision notices. Change it only after the outbox has drained (no `email_outbox` row left `pending` or `leased`) and after telling the owner about open quote links. Console accounts are made on the server only, with `khanect-console`, run as `kawave` with the API's environment like `khanect-shop-access`:

```sh
ssh -t khanect-vps 'sudo systemd-run --quiet --pipe --wait --collect --uid=kawave --gid=kawave -p EnvironmentFile=/etc/khanect/kawave.env -p WorkingDirectory=/var/lib/khanect-kawave /opt/khanect-kawave/current/bin/khanect-console create EMAIL --name NAME'
```

`create` makes a pending super admin and the running API emails a setup link (24 hours) within a minute; the person opens it, chooses their own password, adds an authenticator app and keeps the recovery codes. Nobody else sees the password. Operators made by the command use UTC as their time zone (operators invited from the Console take the inviter's zone); the Overview's daily totals count UTC days. Replace `create EMAIL --name NAME` with `list` (email, name, role, status, authenticator, whether a setup email is due, created and last sign-in), `reset-two-factor EMAIL` (a lost phone: removes the authenticator, ends every session and sends a new setup link), `disable EMAIL` or `enable EMAIL`. The command reads only `DATABASE_URL`, never runs migrations, never prints a password, code, token or link, and writes each change to `console_audit`. Console accounts are not shop accounts: they own no shop and cannot open the shop app.

The move from the email-matched Console is done (24 Oct 2026): the owner's account works, the 23 Oct "Khanect Ai" shop and its identity were removed after a restore-checked backup (a `shop.remove` row in `console_audit`), and `KHANECT_CONSOLE_OWNER_EMAIL` is out of the environment file ([platform spec](specs/platform.md#moving-from-the-released-console)).

### AI keys

Two secrets turn AI on ([contract](specs/ai.md)). Both go only in `/etc/khanect/kawave.env` (root-only, mode 0600) and take effect after a restart of `khanect-kawave-api.service`; never in Git, chat, the Console or a ticket. Startup logs what is on, never a value.

- `KHANECT_AI_SEAL_KEY` (base64 of 32 new random bytes, for example from `openssl rand -base64 32`) lets shops add their own key. Keep a copy with the other secrets: if it is lost or changed, every shop that uses its own key must add it again.
- `KHANECT_AI_OPENAI_KEY` is Kawave's own key and turns on Kawave AI. Add it last, after the release is checked.

Make Kawave's key as narrow as OpenAI allows ([key guidance](https://developers.openai.com/api/docs/guides/api-keys), [limits](https://developers.openai.com/api/docs/guides/spend-limits)):

1. Make a project used by nothing else, and in it a service account, not a person's key.
2. Restrict the key to making model requests (Responses). No files, no administration, no other scope.
3. In the project, allow only the model the server uses, and set low request limits.
4. Set a hard monthly spending limit on the project, and an alert well below it.
5. If the account offers an IP allowlist, allow only the server's address.
6. Give the key an expiry date, and put the date in the calendar.

Type it on the server in an editor, not on a command line, so it stays out of the shell history. To change it: add the new key, restart, ask one question in a demo shop, then revoke the old one. **If it may have leaked,** revoke it at OpenAI first, then replace it; shops read that AI is not available and lose no question.

Beside these, the Console can pause Kawave AI for every shop at once, and its daily ceiling stops answers when all shops together ask more than expected.

### Connected apps

[Integrations](specs/integrations.md) work for API keys and typed addresses as soon as the release is installed. The rest is on in production since 28 Dec 2026; these are the steps for a new server or a changed key. Settings go in `/etc/khanect/kawave.env` (root-only, mode 0600), typed in an editor, then a restart of `khanect-kawave-api.service`:

1. `KHANECT_INTEGRATIONS_SEAL_KEY` (base64 of 32 new random bytes, for example from `openssl rand -base64 32`) turns webhooks on. Keep a copy with the other secrets: if it is lost or changed, every webhook and incoming signing secret must be made again.
2. Delivered and bounced document emails: in Resend, add a webhook to `https://kawave.khanect.com/api/hooks/mail` for `email.delivered` and `email.bounced`, and put its signing secret in `KHANECT_MAIL_WEBHOOK_SECRET`.
3. Assistants that sign in by themselves: Caddy must send `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource/*` to the API like `/api/*`. Check both answer JSON, then set `KHANECT_INTEGRATIONS_DISCOVERY=on`.
4. Cloudflare must not show a challenge page on `/api/v1/*`, `/api/mcp`, `/api/oauth/*`, `/api/hooks/*` and `/.well-known/oauth-*`: programs cannot answer one. A Skip rule can exempt these addresses from most Cloudflare checks, but not from Bot Fight Mode, which covers the whole domain.

### Production backups

- `khanect-kawave-backup.timer`: daily at 04:00 UTC with up to 5 minutes random delay. Keeps the latest 14 completed snapshots under `/srv/khanect/backups/khanect-kawave`.
- Each snapshot encrypts the database dump plus release/config archives and the recovery unit/helper definitions (never the key) with a VPS-local root-only key.
- Cleanup removes only marked, unpublished scratch files with validated names, root ownership, private modes and known contents. Completed backups, unknown content and symlinks are preserved.
- Failure visibility is local only: systemd `OnFailure`, the journal and `/var/lib/khanect-kawave-backup`. No external alert is delivered.
- This supports roughly 24 hours between good backups; it is not a guaranteed recovery objective. Backups on the same VPS do not protect against losing the server, so each one is also copied off it (below). Provider VPS backups are not set up.

#### Off-server copies

`scripts/vps/kawave-offsite-backup.py` copies every finished snapshot to a Cloudflare R2 bucket each hour (`khanect-kawave-offsite.timer`), so the backup before a release is copied too. Only the two encrypted files, their `SHA256SUMS` and a seal made with the backup key leave the server; the key never does. The program has no way to delete a copy, and the bucket's lock refuses it even to someone who took over the server.

Installed on 29 Dec 2026. The steps below set it up again, for example on a new server.

**Set up once, by the owner, in the Cloudflare dashboard** (R2 Object Storage):

1. Create a bucket (Standard storage), without public access. The free tier holds 10 GB; a snapshot is about 35 MB.
2. Bucket › Settings › **Bucket lock rules** › Add rule: prefix `kawave/`, retain for 35 days.
3. Bucket › Settings › **Object lifecycle rules** › Add rule: prefix `kawave/`, delete objects 40 days after upload. The lock wins over this rule, so keep this number the larger one.
4. R2 › Manage API tokens › Create an **account** API token: permission **Object Read & Write**, only this bucket. Never an Admin token: it could remove the lock. Keep the Access Key ID, the Secret Access Key (shown once) and the S3 endpoint for the next step.
5. Keep a copy of the backup key in a password manager, away from the VPS and from Cloudflare. Without it no copy can be opened. Show it once in your own terminal, never in a chat: `ssh -t khanect-vps 'sudo cat /etc/khanect/kawave-backup.key'`.

**Install on the VPS** from the repository root:

```sh
D=$(ssh khanect-vps mktemp -d)
scp -r scripts/vps "khanect-vps:$D/"
ssh -t khanect-vps "sudo bash $D/vps/install-offsite-backup.sh; sudo rm -rf $D"
```

It asks for the four values without echoing the secret (saved root-only in `/etc/khanect/kawave-offsite.env`) and enables the timer only after `check` proves that the access key works, cannot change the bucket's rules and cannot delete a stored object, and after the first copies are made. Running it again updates the program and keeps the settings; `--new-settings` after the script's name asks for them again. Nothing is replaced unless `check` passes.

**Watch it.** Each run writes `/var/lib/khanect-kawave-offsite/status.json` for the Console's System page; `/etc/khanect/kawave.env` names it in `KHANECT_BACKUP_STATUS_FILE` (on a new server, add the line once and restart the API). The page then shows the time of the newest backup that is **off the server**: *failed* when the last run failed, *late* when that backup is over 36 hours old, which also happens when the backup job or this timer stops. No message is sent; `journalctl -u khanect-kawave-offsite.service` has the reason. `sudo khanect-kawave-offsite list` shows the copies.

**Get a copy back**, on any computer with Python 3.9 and OpenSSL, also when the server is gone. Work in a private folder outside this repository, because it will hold the key and the shops' data. Make a new R2 token (Object Read only is enough), then from the repository root:

```sh
D=$(mktemp -d)
(umask 077; touch "$D/offsite.env" "$D/backup.key"); echo "$D"
```

Fill in both files: `offsite.env` with the lines `OFFSITE_ENDPOINT=`, `OFFSITE_BUCKET=`, `OFFSITE_ACCESS_KEY_ID=` and `OFFSITE_SECRET_ACCESS_KEY=`, and `backup.key` with the saved key. Then, in the same terminal:

```sh
python3 scripts/vps/kawave-offsite-backup.py --config "$D/offsite.env" --key "$D/backup.key" list
python3 scripts/vps/kawave-offsite-backup.py --config "$D/offsite.env" --key "$D/backup.key" fetch 20270101T040000Z "$D/restored"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$D/backup.key" \
  -in "$D/restored/database.dump.enc" -out "$D/restored/database.dump"
```

`fetch` fails when a copy was changed, swapped or cut short, or when the key is not the right one. `database.dump` is a `pg_dump` custom-format file for `pg_restore`; `config-release.tar.gz.enc` opens the same way and holds the settings, units and release. The Caddy routes are not in it; [Topology](#production-topology) describes them. Delete the folder when done (`rm -rf "$D"`). Try this once after installing, and after any change to the backup job.

## Release procedure

CI builds; the VPS pulls. CI never receives production credentials and never migrates the VPS. Releases whose migrations are all already applied in production deploy themselves through [automatic deploys](#automatic-deploys); a release that adds or changes a migration is held and follows the manual steps below.

### Automatic deploys

The GitHub ruleset "main is forward-only" blocks force pushes to and deletion of `main`, with no bypass, so a release once installed always stays in `main`'s history and the deployer's "behind the current release" check holds. Fix a bad release with a new commit (for example `git revert`), never by rewriting `main`.

`khanect-kawave-autodeploy.timer` runs `/usr/local/sbin/khanect-kawave-autodeploy` (source: `scripts/vps/kawave-autodeploy.py`) as root every minute (a minute after the previous run ends). Each run:

1. First finishes any interrupted switch: if an `inflight.json` marker is left over, the current release is re-checked for `/api/ready` and the running binary hash, and rolled back to the previous release on failure. A release installed by hand has no marker and is never touched. If a rollback left a release that is not ready, the marker stays (`"restoring": true`): every run re-checks that release, logs that it is still not ready and deploys nothing until it is.
2. Asks GitHub, with a read-only fine-grained token in `/etc/khanect/kawave-autodeploy.token` (this repository only; Actions and Contents read), for successful push runs of "Verify and package main" on `main`, newest first across result pages. It skips runs that are already current, behind or diverged, or lack a `kawave-linux-<sha>` artifact, and continues with the newest run strictly ahead of the current release. The ahead check comes before the artifact lookup, and five behind runs in a row end the scan, so an up-to-date run costs a few API calls. Before that scan, one call reads the newest five runs: when they and the current release are the same as at the last scan that found nothing to do, the run stops there and logs nothing, for up to an hour (five minutes while a release is held). After an error the deployer backs off 1, 2, 4 … minutes up to 30, or until GitHub's `Retry-After` or rate-limit reset when that is later; recovery (step 1) still runs every minute. This state lives in `poll.json`; a missing or unreadable file means no backoff. If GitHub cannot compare against the current release (for example a manual release built from an unpushed commit), the run fails with that reason; deploy the next release manually.
3. Downloads the artifact without forwarding the token to the storage redirect, checks GitHub's SHA-256 digest, extracts regular files only (no links or path escapes) and verifies every manifest hash with no extra files and no absolute, `..` or non-regular manifest paths. A permanently bad artifact (wrong digest, unreadable zip or tarball, duplicate or unsafe entries, missing or invalid manifest, hash mismatch) records `failed` so it is not re-downloaded every run; network and disk errors record nothing and are retried.
4. Records `unchanged` and stops if the application files equal the current release byte for byte. CI's release binaries are not reproducible between runs, so a commit that builds a release is usually still installed (and restarts the API) when its Rust binaries differ. A docs-only commit builds no release, so nothing is installed.
5. Compares the manifest's `migrations` inventory (version and sqlx SHA-384 checksum, written by `package-release.py`) with the production business (`public`), control and every ready managed-schema ledger (listed from `kawave_control.businesses`). Any new, changed or missing migration, any failed (`success = false`) ledger row, or a manifest without an inventory, records `held` (with the inventory) and stops. Held releases are re-checked against the live ledgers on later runs, so once the manual procedure has upgraded production the same release installs itself; `deployed`, `unchanged` and `failed` outcomes are never retried.
6. Outside the optional `KAWAVE_DEPLOY_WINDOW` it defers the download and the switch to the next run inside the window and records nothing.
7. Takes an encrypted backup with `khanect-kawave-backup`, installs a root-owned release directory (rebuilding an interrupted dated directory that has no outcome), writes the switch marker, switches `current`, restarts only `khanect-kawave-api.service`, and requires `/api/ready` within 120 seconds (a wall-clock deadline; each probe's timeout is cut to the time left) and a running binary matching the manifest. It then holds a 30-second stability window: the same API process must keep answering `/api/ready` every 3 seconds, with one slow answer allowed and the last one required. A restart or a second miss fails the install. Only then is it `deployed`; finishing an interrupted switch (step 1) uses the same window.
8. On any failure — including SIGTERM, which runs the same rollback path — it switches back to the previous release, restarts, records `failed` and clears the marker only once the previous release is ready (see step 1 otherwise). Without migrations this rollback is safe.
9. Keeps the newest 5 release directories by install time plus the current and previous ones, and removes stale `.partial` staging directories.

Each commit's outcome (`deployed`, `unchanged`, `held`, `failed`) is stored in `/var/lib/khanect-kawave-autodeploy/outcomes/<sha>.json`; the latest is in `last.json`. Both are replaced atomically (temporary file, flush, rename), so a crash leaves the old record or the new one, never half of one. A switch's record also names the `release`, the `previous` release, the CI `run_id` and the `seconds` it took. Log lines are plain sentences with `key=value` facts and a journal priority: warnings for rollbacks and backoff, errors for failures. Fix a failed release by pushing a new commit or deploying manually; fix a held release with the manual procedure and let the timer pick it up, or deploy that commit manually.

Optional settings live in `/etc/khanect/kawave-autodeploy.env` (read by the service when present; `KEY=value` lines):

| Setting | Default | Purpose |
| --- | --- | --- |
| `KAWAVE_DEPLOY_READY_SECONDS` | 120 | Readiness deadline after a switch or rollback restart, 10–150 seconds. With the 90-second limit on the restart itself, a rollback after SIGTERM fits the unit's 5-minute stop timeout. |
| `KAWAVE_DEPLOY_STABLE_SECONDS` | 30 | Stability window after a forward switch, 0–300 seconds; 0 turns it off. |
| `KAWAVE_DEPLOY_WINDOW` | off (empty) | Quiet window for automatic switches as `HH:MM-HH:MM` in Qatar local time (UTC+3, no daylight saving), for example `02:00-04:00`. Overnight ranges such as `22:00-04:00` are allowed. Outside the window the timer defers both the download and the switch. Rollbacks and held re-checks ignore the window. A malformed value fails the run without recording an outcome. |

| Task | Command (on the VPS) |
| --- | --- |
| Install or update (from the Mac repo root) | `scp -r scripts/vps khanect-vps:/tmp/kawave-autodeploy && ssh -t khanect-vps 'sudo bash /tmp/kawave-autodeploy/install-autodeploy.sh; sudo rm -rf /tmp/kawave-autodeploy'` |
| Watch | `sudo journalctl -u khanect-kawave-autodeploy.service -f` |
| Problems only | `sudo journalctl -u khanect-kawave-autodeploy.service -p warning` |
| Last outcome | `sudo cat /var/lib/khanect-kawave-autodeploy/last.json` |
| Check now, ignoring backoff and idle | `sudo rm -f /var/lib/khanect-kawave-autodeploy/poll.json` (the next tick does a full scan) |
| Check without changing anything | `sudo khanect-kawave-autodeploy --dry-run` (skips recovery too) |
| Pause / resume | `sudo touch /var/lib/khanect-kawave-autodeploy/paused` / `sudo rm` it |
| Replace the token | `sudo rm /etc/khanect/kawave-autodeploy.token`, then rerun the installer |

The installer asks for the token without echoing it, runs a dry run and enables the timer only after confirmation; when the timer is already enabled (an update) it restarts it with the new schedule without asking. Failure visibility is local, like backups: the journal and `last.json`; a failing command's last stderr line is included in the log. Without `KAWAVE_DEPLOY_WINDOW`, automatic deploys restart the API whenever a new release lands, including during shop hours.

Every automatic deploy takes a pre-release backup, and `khanect-kawave-backup` keeps the newest 14 snapshots by count, so each deploy pushes out one older daily snapshot. Batch changes into one push per release (see AGENTS.md "Before pushing or deploying").

### CI runners

Every CI job runs on a fresh GitHub-hosted `ubuntu-24.04` runner. No CI job runs on the VPS or the owner's Mac.

- Ubuntu 24.04 is the VPS's release, so the release binaries built there use the same glibc (2.39) and run on the VPS.
- Each job installs its own tools: Rust 1.101.0 from `dtolnay/rust-toolchain`; pnpm (from `packageManager`) and Node (from `frontend/.node-version`) from `pnpm/setup`; a prebuilt `cargo-audit` from `taiki-e/install-action`; `gitleaks` from its release archive, checked against a SHA-256 written in the workflow. Docker and Google Chrome (`/opt/google/chrome/chrome`) come with the runner image; each integration shard fails first if Chrome is missing or a symlink.
- Caches: Rust build output (`Swatinem/rust-cache`) and the pnpm store. Only `main` saves them; pull requests restore `main`'s and save nothing. GitHub keeps 10 GB per repository and evicts the least recently used.
- Jobs hand build outputs to each other only as artifacts of the same run: `frontend-dist-<sha>` and `release-binaries-<sha>` (kept a day), and the release `kawave-linux-<sha>` (30 days), which the [automatic deployer](#automatic-deploys) downloads from GitHub. Nothing stays on a runner between jobs.
- Jobs get only the run's own `GITHUB_TOKEN`, read-only (`plan` may also read Actions runs), and checkouts do not keep it in the repository's git config (`persist-credentials: false`). No job receives production credentials or reaches the VPS.
- Third-party actions are pinned to full commit SHAs; Dependabot proposes updates weekly in one pull request ([development](development.md#ci-workflow)).
- The repository is public, so hosted runners have 4 CPUs and 16 GB and Actions minutes are free. Private repositories get 2 CPUs and 7 GB and use the account's monthly minutes. The workflow reads `nproc` and available memory: with 12 GiB or more the test builds use every CPU and each integration shard runs three lanes; on smaller runners it builds one crate at a time with the default two lanes.

### Manual release

Pause the autodeployer first and wait for any run already in progress: `sudo touch /var/lib/khanect-kawave-autodeploy/paused && sudo flock /var/lib/khanect-kawave-autodeploy/lock true`. Remove the `paused` file after recording the release below, so the timer cannot switch `current` while you work.

1. **Verify source.** Merge reviewed work to `main`. Run `./scripts/verify-local.sh`, and `./scripts/verify-local.sh full` for business, auth, migration or posting changes. Push `main` (or a `v*` tag on `main` history).
2. **Wait for the release job.** The workflow must pass `verify`, `release-build` and `release`. The artifact `kawave-linux-<sha>.tar.gz` contains `frontend/`, `bin/khanect-api`, `bin/khanect-bootstrap`, `bin/khanect-migrate-business`, `bin/khanect-shop-access`, `bin/khanect-console` and `manifest.json` (`source_commit` plus SHA-256 of every file). It never contains environment files, dumps, uploads or review captures. `package-release.py` refuses symlinks, missing builds and existing destinations.
3. **Inspect production.** Record users, businesses and documents, both migration ledgers (business `_sqlx_migrations`, control `kawave_control.control_schema_migrations`) and the current release. Take an encrypted pre-release backup.
4. **Install.** Download the exact successful artifact and record its SHA-256. Verify every manifest hash, with no extra files, locally and again on the VPS. Install as a new immutable release directory, switch `current`, and restart only `khanect-kawave-api.service`. Do not touch Caddy, other services or persistent data. API startup applies control and legacy business migrations.
5. **Upgrade managed businesses.** API startup does not migrate already-ready managed businesses. Before installing a release that adds business migrations, count the ready managed businesses in production (`SELECT business_id FROM kawave_control.businesses WHERE status = 'ready'`; Google and email sign-ups create them). With none, this step is a no-op. With any, do this in place of step 4's restart: stop the API, switch `current`, upgrade each business with the [production upgrade](#production-upgrade), then start the API (which applies control and legacy migrations).
6. **Check.** The running API executable hash matches the manifest; `/api/ready` passes; HTTPS is trusted and HTTP redirects; unauthenticated business routes return 401; email and Google sign-up match [status](status.md#current-production-release); the live index and assets match the manifest; both ledgers show only the expected new rows; table counts are as expected. Review login on desktop and phone.
7. **Prove recovery.** Take a post-release encrypted backup. Restore pre- and post-release backups into owned temporary databases, compare per-table row counts (and row digests), then remove only those temporary databases.
8. **Record** the source SHA, CI run, artifact hash, release directory, migrations applied and recovery result in the release table in [status](status.md).

**Rollback:** migrations are forward-only, and an older binary can fail on a newer ledger, so switching `current` back is safe only when the release added no migrations. Otherwise rollback means restoring the pre-release backup together with the previous release. That loses anything written since the backup, so it is a separate, explicit owner decision. Prefer forward repair.

Shipping code does not enable signup (needs verified mail settings), PDF export (needs a configured renderer) or outbound delivery (needs its enable flag and provider settings). See [environment variables](development.md#environment-variables) and [document delivery](specs/document-delivery.md).

## Backups and restore rehearsal

`scripts/backup-rehearsal-db.sh` and `scripts/restore-rehearsal-db.sh` are rehearsal tools, not production backup management. They take all input from environment variables.

Guards (`scripts/rehearsal-db-validate.py` runs before any connection):

- `postgres`/`postgresql` URL with an explicit user, a literal loopback host (`127.0.0.1`, `localhost`, `::1`), no query or fragment, and a port in **55000–55999** matching `KHANECT_REHEARSAL_DB_PORT`. Port 5433 and remote hosts are rejected.
- Database names must match `khanect_rehearsal_source_[a-z0-9_]+` or `khanect_rehearsal_restore_[a-z0-9_]+` and equal the URL path. For restore, the source name must match the source pattern and differ from the destination.
- After connecting, `psql -X` re-checks `current_database()`.
- Backup: plain-format `pg_dump --no-owner --no-privileges`, written under `umask 077` to a temp file, mode 0600, then hard-linked to `KHANECT_BACKUP_FILE`. An existing file is never overwritten. Only `SET transaction_timeout` lines are removed (for older server compatibility); no schema or data error is skipped.
- Restore: the backup must be non-empty; the destination must have no non-default schemas and no `public` relations, functions, user types or extensions. Runs `psql --single-transaction` with `ON_ERROR_STOP=1`, so any failure rolls everything back.

Example, after creating two owned disposable databases on an isolated server:

```sh
DATABASE_URL='postgres://USER:PASSWORD@127.0.0.1:55436/khanect_rehearsal_source_check' \
KHANECT_REHEARSAL_DB_NAME='khanect_rehearsal_source_check' \
KHANECT_REHEARSAL_DB_PORT=55436 \
KHANECT_BACKUP_FILE="$PRIVATE_DIR/khanect-rehearsal.sql" \
./scripts/backup-rehearsal-db.sh

DATABASE_URL='postgres://USER:PASSWORD@127.0.0.1:55436/khanect_rehearsal_restore_check' \
KHANECT_REHEARSAL_SOURCE_DB_NAME='khanect_rehearsal_source_check' \
KHANECT_REHEARSAL_DB_NAME='khanect_rehearsal_restore_check' \
KHANECT_REHEARSAL_DB_PORT=55436 \
KHANECT_BACKUP_FILE="$PRIVATE_DIR/khanect-rehearsal.sql" \
./scripts/restore-rehearsal-db.sh
```

After restore, compare migration ledgers, document/journal/stock/device/warranty counts, balanced totals and sample identity snapshots. Start a newer API on the restored copy only with an isolated dotenv/runtime, because startup applies migrations.

Guard tests:

```sh
python3 -m unittest discover -s scripts/tests -v
KHANECT_REHEARSAL_TEST_ADMIN_URL='postgres://USER:PASSWORD@127.0.0.1:55436/postgres' \
KHANECT_REHEARSAL_TEST_PORT=55436 \
./scripts/tests/rehearsal-db-integration.sh
```

The integration script creates and removes only its own `khanect_rehearsal_*_guard_<pid>` databases. Use an owned isolated server. A passing rehearsal does not establish production scheduling, encryption, off-host retention, recovery objectives or monitoring.

## Managed-business upgrade runbook

`khanect-migrate-business` applies pending business migrations to **one already-ready managed business** from the control registry. It exists because API startup migrates only the control plane and legacy `public`, and provisioning returns early for a business that is already ready. Restart and `/api/ready` alone do not prove a managed business is current.

The CLI never scans all businesses, creates a schema, seeds records, changes readiness, bootstraps an owner, or applies control/`public` migrations. It has no schema argument: the canonical business UUID maps to its derived schema, which must match a `ready` control row.

### CLI contract

```text
khanect-migrate-business [--production] --business-id UUID --expected-database NAME
  --expected-port PORT --expected-latest-version VERSION
  [--dry-run | --apply --app-paused --backup-file PRIVATE_CUSTOM_DUMP --backup-sha256 SHA256]
```

- Database URL comes only from `KHANECT_LOCAL_MIGRATION_DATABASE_URL`. No dotenv, no `DATABASE_URL`, no credentials in arguments.
- Dry-run is the default. Missing, duplicate or unknown flags fail. `--apply` requires `--app-paused`, `--backup-file` and `--backup-sha256`; those flags are rejected without `--apply`.
- Target guards: `postgres`/`postgresql` scheme; a **literal loopback IP** (not `localhost`); URL port equals `--expected-port`; URL database equals `--expected-database`; no socket or `options` (search-path) override; `--expected-latest-version` equals the binary's compiled latest business migration. Development ports **5433, 55200, 55201 and 55220** are always rejected.
- Production is an explicit opt-in. Without `--production`, port **55432** (production PostgreSQL) is rejected. With it, `--expected-port` and the URL port must both be 55432, and every other guard still applies: literal loopback IP, database name checked in the URL and again against `current_database()`, no options override, matching compiled version, and `--apply` still needs `--app-paused` plus a verified backup. `--production` with any other port (a relay, an owned or a development port) is a usage error. Production therefore no longer needs the temporary loopback relay used on 20 Oct 2026; never reach production through a relay or other port, which would bypass the opt-in.
- `--business-id` must be a canonical lowercase UUID. Unknown, suspended, mismapped and legacy targets are rejected.
- Backup check: regular non-symlink file with no group/other permission bits, `PGDMP` custom-dump header, SHA-256 equal to `--backup-sha256` (64 hex). This proves file identity and format only, not completeness, provenance or restorability.
- Output: one JSON report with `target` (`owned` or `production`), `business_id`, `schema`, `compiled_latest_version`, `applied`, `versions_before`, `pending_versions`, `versions_after`, `legacy_public_versions`, `legacy_public_pending_versions`, `control_versions`, `backup_sha256`. Errors are typed and redacted (never URLs, arguments, paths or SQL errors). Exit code 2 = usage error, 1 = rejected or failed.

### Behaviour

- Takes the per-business provision advisory lock (5 s wait), then a `FOR SHARE` lock on the registry row, and re-checks `current_schema()`. Sessions use `lock_timeout` 5 s and `statement_timeout` 60 s; the whole command is bounded to **120 seconds**. Timeout or error closes the dedicated connections and releases locks; nothing returns to a shared pool.
- Ledger validation: every applied row must be a known version, successful, checksum-identical and strictly ordered. Missing known versions are pending even when a later version is already applied (for example 72/73 missing beside 74). Pending non-transactional migrations are rejected. Empty, unknown, duplicate, dirty or mismatched ledgers fail closed; there is no skip, ignore-missing, checksum override or ledger rewrite.
- Dry-run writes nothing and fails if the ledger changed during observation.
- Apply runs the standard SQLx business migrator (its own advisory lock, checksums, one transaction per migration). Each migration commits separately: a later failure leaves earlier ones applied, and a failed transactional migration rolls back its own DDL and ledger row. Success requires no remaining pending versions and unchanged `public` and control ledgers.

### Procedure

This is the owned-database procedure (rehearsals and disposable copies). For production, see [production upgrade](#production-upgrade).

1. Build from the accepted source: `cargo build --locked --bin khanect-migrate-business`. Copy the binary to an owned, versioned location and record its SHA-256. Do not copy blindly from a shared target directory that may hold later migrations.
2. Test the exact binary against disposable databases first.
3. Get agreement for the pause: users save and close forms; stop only the app process through its normal supervisor. Keep the database, volume, private environment, accounts and outbox key.
4. Take a complete private custom-format backup **after** the pause, covering control, `public` and every managed schema, and check it:

   ```sh
   umask 077
   PGDATABASE="$KHANECT_LOCAL_MIGRATION_DATABASE_URL" pg_dump --format=custom --file "$BACKUP_FILE"
   pg_restore --list "$BACKUP_FILE" > "$PRIVATE_BACKUP_LIST"
   shasum -a 256 "$BACKUP_FILE"
   ```

5. Dry-run and read the report:

   ```sh
   "$FROZEN_MIGRATION_CLI" --business-id "$BUSINESS_ID" \
     --expected-database "$DATABASE_NAME" --expected-port "$OWNED_DB_PORT" \
     --expected-latest-version "$LATEST_VERSION" --dry-run
   ```

6. Only after the backup, binary hash, dry-run and pause are accepted, apply:

   ```sh
   "$FROZEN_MIGRATION_CLI" --business-id "$BUSINESS_ID" \
     --expected-database "$DATABASE_NAME" --expected-port "$OWNED_DB_PORT" \
     --expected-latest-version "$LATEST_VERSION" \
     --apply --app-paused --backup-file "$BACKUP_FILE" --backup-sha256 "$BACKUP_SHA256"
   ```

7. Dry-run again: `pending_versions` must be empty. Verify the migration's schema change with a read-only check, and confirm `public` is also current (it upgrades through normal API startup). Then restart the app.
8. On failure, run a fresh dry-run before any retry; only the missing versions remain pending. Never drop tables or columns, delete migration rows, or restore history to get past the gate.

### Production upgrade

Run on the VPS during a [manual release](#manual-release), with the API stopped and `current` switched to the new release. Use the release's own `bin/khanect-migrate-business`, whose hash was checked against the manifest in step 4, and set `LATEST_VERSION` to the newest business migration in the manifest's `migrations` inventory. `DATABASE_NAME` is the database in the API's `DATABASE_URL`.

1. **Stop the API**: `sudo systemctl stop khanect-kawave-api.service`. Leave the database running.
2. **Back up after the stop.** Take a fresh custom-format dump of the whole database (`pg_dump --format=custom`, PostgreSQL 18) into a private directory owned by `kawave` (for example `/var/lib/khanect-kawave/upgrade`, mode 0700) as a `kawave`-owned file with mode 0600, so the CLI, which runs as `kawave`, can read it. Check it with `pg_restore --list` and record `sha256sum "$BACKUP_FILE"`. The dump is not encrypted: delete it once the post-release encrypted backup has been restore-checked (step 7 of the manual release).
3. **Hand over the database URL without printing it.** The CLI reads only `KHANECT_LOCAL_MIGRATION_DATABASE_URL`; copy the API's `DATABASE_URL` into a root-only file for systemd, never onto a command line:

   ```sh
   sudo install -m 600 -o root -g root /dev/null /run/khanect-migrate.env
   sudo sh -c 'sed -n "s/^DATABASE_URL=/KHANECT_LOCAL_MIGRATION_DATABASE_URL=/p" /etc/khanect/kawave.env > /run/khanect-migrate.env'
   ```

4. **Dry-run, apply and dry-run again** for each ready business, reading every report (`target` must be `production`, the final `pending_versions` empty; `legacy_public_pending_versions` stays non-empty until the API starts):

   ```sh
   migrate() {
     sudo systemd-run --quiet --pipe --wait --collect --uid=kawave --gid=kawave \
       -p EnvironmentFile=/run/khanect-migrate.env -p WorkingDirectory=/var/lib/khanect-kawave \
       "$RELEASE/bin/khanect-migrate-business" --production --business-id "$BUSINESS_ID" \
       --expected-database "$DATABASE_NAME" --expected-port 55432 \
       --expected-latest-version "$LATEST_VERSION" "$@"
   }
   migrate --dry-run
   migrate --apply --app-paused --backup-file "$BACKUP_FILE" --backup-sha256 "$BACKUP_SHA256"
   migrate --dry-run
   ```

5. **Clean up and start**: `sudo rm /run/khanect-migrate.env`, then `sudo systemctl start khanect-kawave-api.service` and continue with the release checks. On a failure, follow step 8 of the procedure above before any retry; the API stays stopped until the owner decides.

There are no down migrations. An old binary can fail with SQLx `VersionMissing` after an apply, so do not promise immediate API rollback. Prefer forward repair or a frontend-only rollback. Restoring the pre-upgrade backup is a separate, explicitly approved data-loss decision if anything was saved after it.

### Tests

```sh
cd backend
cargo test --locked local_business_upgrade
cargo test --locked --bin khanect-migrate-business
cargo test --locked already_ready_tenant_upgrade_is_dry_then_targeted_and_preserves_other_schemas -- --ignored --test-threads=1
cargo test --locked known_71_74_gap_retries_pending_72_73_without_rewriting_history -- --ignored --test-threads=1
cargo test --locked invalid_applied_version_or_checksum_rejects_without_database_mutation -- --ignored --test-threads=1
```

They cover dry-run with no writes, upgrading only the selected business, unchanged control/`public`/other-business data, gap retry after a partial failure, rejection of unknown versions and changed checksums, and the production opt-in (port 55432 only with `--production`, `--production` only with port 55432, loopback only, pause and backup still required). Synthetic dump bytes test the backup verifier only.

**Open gaps:** backup completeness and restore evidence remain the operator's responsibility. The production mode changes only the target guard, which the unit tests cover; the upgrade itself is the same code path the database tests exercise.

## Hardware

### Label printer

| Preset | Label | Gap | Columns |
| --- | --- | --- | --- |
| Compact | 25 × 20 mm | 2 mm | 3 |
| Standard (default) | 60 × 40 mm | 3 mm | 3 |
| Wide | 100 × 50 mm | 3 mm | 2 |
| Custom | width 15–120 mm, height 10–150 mm | 0–20 mm | 1–6 |

- **Saved printers:** Settings → Printer and scanner → Add printer saves a label printer for the whole shop: brand (suggested list or typed), optional model, print width (2 inch 54 mm, 3 inch 80 mm, 4 inch 108 mm, or not sure) and its rolls, picked from common sizes or typed (width, height, gap, labels across). People who may change the catalog add, change and remove them; everyone who prints sees them. Common sizes include small tags (DYMO 51 × 19, Brother 54 × 17, jewellery 56 × 13 mm). Labels 30 mm tall or less print compactly: no brand, item code and price on one line when they fit, a 5.5 mm barcode, and with a barcode the variant on the name line. Labels 16 mm tall or less (56 × 13 mm) put a 22 mm barcode beside the text. Bars stretch to the label's width up to 0.5 mm each. A label still too small for its barcode and text is refused before printing.
- **Label size:** Print labels lists the saved rolls first, then the presets and Custom size. A saved roll prints as a **Label roll**: each page is one row of labels (`across × width + gaps` wide, the label's height tall, no margin), so the driver's paper must be that size. The last size chosen is remembered per browser; with none, the first saved roll is used. **Sheet grid** keeps the 4 mm page margin and 1–6 columns.
- Quantity per print is 1–100. Preview and print share physical geometry.
- Labels show the shop's name (the brand when no shop is signed in; labels 30 mm tall or less leave it off), product, item name, selling price (on by default when the item has one; Include price turns it off) and the stored barcode, else the item code. Reprint after a price change. A batch run (Print all after receiving) holds up to 500 labels, at most 100 per item; every item's label must fit before any print. Add item gives each new item a 6-digit shop barcode, which fits every common roll down to 32 × 25 mm; the item code prints as text.
- Code 128 accepts printable ASCII only. Identity overflow or barcode density below one CSS pixel per module at 100% blocks printing.

Calibration:

1. Select the measured media (for a saved roll, set the driver's paper to the row size the print dialog shows). Print one label at **100%** with fit-to-page off, and measure it. For a driver mismatch, fix driver media/scale, not app dimensions.
2. Scan it in Settings → Printer and scanner; confirm the exact saved SKU/variant.
3. Repeat after changing printer, media, browser print options or scanner.

### Keyboard-wedge scanner

- Suffix is a per-browser preference: Enter (default) or Tab. Empty Tab, Shift+Tab and modified keys keep normal navigation. Successful verification clears the input.
- In Sell, a quantity barcode selects the existing item form; staff still review, add and post. A serialized-variant barcode does not identify a physical device; use device identifiers (IMEI/serial).
- Test unknown scans and recovery, narrow-label rejection, keyboard navigation, desktop and 390×844, light/dark and RTL. Browser PDF checks do not prove physical printer or scanner behaviour.

### Connecting devices

Settings → Printer and scanner holds the setup steps for this device. The app never pairs a device itself; it uses only what the browser offers on every platform:

- **Scanners:** any scanner in keyboard (HID) mode, over USB, a USB receiver or Bluetooth paired in the phone's or computer's own settings. Phones usually need the scanner's "Bluetooth HID" setup barcode from its manual first. Choose a 2D model: some phone boxes carry QR or Data Matrix codes that a 1D laser cannot read.
- **Camera:** any camera the browser offers (phone, tablet, laptop or webcam; https only), the same scanner Sell uses; Test camera checks permission and reading. With several cameras, choose one in the scanner. The app's own reader is a WebAssembly file served from Kawave, so a web server content policy must keep `'wasm-unsafe-eval'` in `script-src`.
- **Receipt and document printers:** the system print dialog. iPhone and iPad print to AirPrint printers only; a Bluetooth-only receipt printer cannot print from them. Android uses the printer maker's print service app or Mopria. Windows and macOS need the printer driver; for 80 mm receipts choose 80 mm paper, no margins, and turn off browser headers and footers. Print test page checks both edges, Arabic and Latin text.
- The paper chosen there is a per-browser Print / PDF preference for that shop and person; it does not change the shop default.

Not supported: direct ESC/POS, Web Bluetooth, WebUSB or Web Serial printing (Safari on iPhone and iPad has none of them), cash drawer kick, card terminals and scales.

No printer, scanner, drawer, terminal, scale, carrier, SMS or email integration is certified, and no device model has been tested by the project.

## Readiness and clean-business rehearsal

### Readiness

Owner-only `GET /api/readiness` (Settings → Setup checklist and the Home checklist) reads existing facts and writes nothing. There is no automatic pilot certification.

| Step | Observed when |
| --- | --- |
| Catalog | An active variant exists: serialized for an electronics shop, quantity for every other type |
| Team | An active non-owner staff account exists |
| Period | An open accounting period covers today |
| Stock | Unreversed posted stock activity exists (can start with a real purchase; does not verify opening balances) |
| Purchase, sale | Unreversed posted documents exist |
| Partial receipt | An unreversed receipt allocation smaller than its receivable exists |
| Return | Optional. Never fabricate a return to satisfy a checklist. |
| Till | A closed till session with zero variance exists |
| Audit review | Always manual; audit rows do not prove review |

### Clean-business rehearsal

Use a disposable database, never protected local or production data:

1. Confirm profile and capability settings; create a separate cashier or accountant login.
2. Open the current period and create a real representative catalog item.
3. If cutover stock exists, enter verified counts and costs in one balanced opening document. Otherwise start with a purchase; do not invent opening values.
4. Post purchase → sale → partial receipt, plus a linked return only if the case needs one. Inspect document, journal, stock and party balances. A receipt is collection, not new revenue.
5. Open the till before cash activity; count and close it against computed expected cash. Investigate variance rather than forcing a balance.
6. Review audit and bounded report exports for the exact linked workflow.

Catalog import is preview-first, atomic and non-stock/non-financial. Invalid opening data rolls back document, journal, stock, identity and subledger together.

Save a linked-run record before calling the rehearsal accepted:

- UTC date, source commit plus any uncommitted source manifest, runtime identity, disposable business/profile and actor roles.
- Exact purchase, sale, receipt, optional return and till IDs; journal/stock/subledger reconciliation and counted-versus-expected cash in exact QAR.
- Report/export scope, artifact identity and saved-state readback; audit reviewer, date and verdict.
- Failed or skipped steps with reasons and pending owner/accountant decisions. No passwords, tokens, card data or unrelated shop data. Readiness observations cannot replace this record.

## Before real shop use

- [ ] First owner provisioned in production; authenticated owner workflows exercised there.
- [ ] Remaining browser matrices complete (desktop/phone, light/dark, RTL, keyboard).
- [ ] Printer and scanner calibrated with the shop's actual hardware and media.
- [ ] Real opening balances and accounting validated with the owner's accountant.
- [ ] Arabic/statutory receipt wording, tax obligations and warranty terms reviewed.
- [ ] Mail provider verified before enabling signup or email; production renderer isolation accepted before enabling PDF export or document delivery.
- [x] [Off-server copies](#off-server-copies) installed, and one restored into a temporary database with every table's row count matching.
- [ ] The backup key kept in a password manager, away from the VPS and Cloudflare, and external alerting for backup failure and service health.
- [ ] Network and power-loss procedures for the shop; a clean-business rehearsal record accepted.

Notification previews do not send messages. See [status](status.md) for what has actually been verified.

## Local safety copies

Git-ignored `local-backups/` holds an existing database backup, saved pre-edit source copies, possibly business-relevant exports, and pre-consolidation archives. None is application code or seed data. Do not delete them or restore them into protected or populated databases.

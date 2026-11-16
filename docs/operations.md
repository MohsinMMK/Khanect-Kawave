# Operations

Production topology, releases, backups, managed-business upgrades, hardware and shop readiness. Local setup and CI are in [development](development.md); release history and current acceptance evidence are in [status](status.md).

## Production topology

| Item | Value |
| --- | --- |
| Source of truth | `main` in the private repository <https://github.com/MohsinMMK/khanect-kawave> |
| Production URL | <https://kawave.khanect.com> (landing page at `/`, sign in at `/login`) |
| Build artifacts | GitHub Actions → "Verify and package main" → `kawave-linux-<sha>` |
| CI runners | Two self-hosted runners, `khanect-vps-kawave` and `khanect-vps-kawave-2` (labels `kawave-vps`, `kawave-docker`), on the same VPS, plus two optional runners on the owner's Mac: `khanect-mac-kawave` (`kawave-mac`, frontend lane and Python checks) and `khanect-mac-kawave-2` (`kawave-mac`, `kawave-docker`); see [CI runner](#ci-runner) |
| Host | Existing Ubuntu VPS (SSH alias `khanect-vps`), shared with unrelated containers that release work must not touch |
| DNS | `kawave` A record in the Hostinger-managed `khanect.com` zone; the main website stays on Hostinger shared hosting |
| Web server | Native Caddy: automatic HTTPS, HTTP→HTTPS redirect (308), serves the release frontend, forwards `/api/*` to the API |
| API | `khanect-kawave-api.service` (systemd) on `127.0.0.1:18110`, running as system user `kawave` (no login shell, no sudo, not in the Docker group). Limits: 1 CPU, 768 MB. |
| API settings | `COOKIE_SECURE=true`; `ALLOWED_ORIGINS=https://kawave.khanect.com`; `KHANECT_PUBLIC_APP_URL` set; registration open; lifecycle email through Resend (`KHANECT_EMAIL_MODE=resend`, sender `no-reply@khanect.com`; DNS: `resend._domainkey` TXT and `send`/`rsend` CNAMEs, one SPF record kept for Zoho, whose MX handles the khanect.com inboxes); `KHANECT_ACCESS_APPROVER_EMAIL` set; the Console's `KHANECT_CONSOLE_TOTP_KEY` set ([Console accounts](#console-accounts)); document delivery closed; Google sign-in on only once its client ID and secret are set ([Google sign-in](#google-sign-in)) |
| Client IP | Caddy proxies from `127.0.0.1`, so the API sees only loopback. Set `KHANECT_TRUST_LOOPBACK_PROXY=true` in the API environment so the login throttle, pre-auth cooldowns and public-route throttle key on the real visitor (the right-most `X-Forwarded-For` entry, which Caddy sets itself and never copies from the client unless `trusted_proxies` is configured; do not configure it). Add it once on the VPS, then restart the API. Off by default. |
| Shutdown | The API handles SIGTERM (what systemd sends on stop and restart) and Ctrl-C: it stops accepting requests, lets in-flight requests finish, then waits up to 90 s for the document worker. The unit's drop-in `/etc/systemd/system/khanect-kawave-api.service.d/stop-timeout.conf` sets `TimeoutStopSec=120s` so systemd allows that drain; keep it above 90 s. |
| Time limits | Every API request connection stops a statement after 30 s and an idle open transaction after 60 s; financial reports stop at 10 s (`503 statement_timeout`). Startup migrations, provisioning, the business upgrade and the shop export use their own limits. The minute sweep also deletes sign-ins that ended more than 30 days ago, keeping the newest per person and device, and in the legacy shop and every ready managed shop marks ended warranties `expired` and opens the next accounting period within 30 days of the latest one's end (`period.open_next`). A shop whose pool is cached is swept through that pool; any other shop through a one-off connection that never enters the 4-shop cache. |
| Database | PostgreSQL 18.6 in its own Docker Compose project and bridge network, published on `127.0.0.1:55432`, data bind-mounted under `/srv/khanect/data/khanect-kawave/postgres`. Limits: 0.5 CPU, 1 GB. The app role owns only its database: no superuser, database/role creation, replication or RLS bypass. |
| Releases | Root-owned immutable directories `/opt/khanect-kawave/releases/<YYYYMMDD>-main-<shortsha>`; `/opt/khanect-kawave/current` selects the active one. Keep the previous release installed. |
| Secrets | Passwords and the backup encryption key exist only on the VPS in root-only mode-0600 files. Never print them or copy them into Git or chat. |
| Backups | `khanect-kawave-backup.timer` (see below) |
| Local persistent runtime | A separate local shop runtime (MOBITRON, `http://localhost:15330`) holds real local data. Treat it as protected; it is not a development target. |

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

Google signup also needs registration open; email delivery does not. Google sign-in adds control migration `0010_external_sign_in`, so the release that first carries it is held by the automatic deployer and goes out with the [manual release](#manual-release). Caddy already serves the app for every path outside `/api/*`, including the `/auth/google/done` page that closes the Google window.

### Shop access

New shops wait for approval after setup ([platform spec](specs/platform.md#shop-access)). The everyday way to approve is the Console, with a [Console account](#console-accounts) at `/console/sign-in` (linked from the landing-page footer; [platform spec](specs/platform.md#console)). The Console lets in only shops that finished setup; a shop still in setup is not approved there. Each Console approval asks for a reason and is stored as `console`, with a `shop.approve` row in `console_audit`. With `KHANECT_ACCESS_APPROVER_EMAIL` set in the API's environment file (and lifecycle mail working), each new shop sends one email with an Approve button and the 6-digit code to hand to the shop. The backup is the operator command, run as `kawave` with the API's environment:

```sh
ssh -t khanect-vps 'sudo systemd-run --quiet --pipe --wait --collect --uid=kawave --gid=kawave -p EnvironmentFile=/etc/khanect/kawave.env -p WorkingDirectory=/var/lib/khanect-kawave /opt/khanect-kawave/current/bin/khanect-shop-access list'
```

`list` prints one tab-separated line per waiting shop (business id, requested time, whether the approval email was queued (`emailed`: a code exists; delivery shows in the email queue), owner email, shop name). A shop that finished setup before the approver address was set shows `no`; once `KHANECT_ACCESS_APPROVER_EMAIL` is set and the API restarted, the recovery worker emails it within a minute. Replace `list` with `approve BUSINESS_ID` to let one in; it prints whether the shop was waiting. The shop's waiting page opens by itself within 10 seconds. Shop access adds control migration `0011_shop_access`, so its release goes out with the [manual release](#manual-release); every shop that exists when it runs stays open, including one still in setup, while a signup whose shop is created after it (even one confirmed just before the release) waits like any new shop.

### Console accounts

The Console is on while `KHANECT_CONSOLE_TOTP_KEY` (base64 of 32 new random bytes, for example from `openssl rand -base64 32`, a secret like the outbox key) is in `/etc/khanect/kawave.env` and the API has restarted; startup logs "the Console is on". Keep the key with the other environment secrets: a lost or changed key makes every saved authenticator unreadable, and each operator then needs `reset-two-factor`. `KHANECT_EMAIL_OUTBOX_KEY` is the same kind of key with no second key to fall back on: every email still queued when it changes is marked dead as `tampered`, and quotes sent before the change stop sending their decision notices. Change it only after the outbox has drained (no `email_outbox` row left `pending` or `leased`) and after telling the owner about open quote links. Console accounts are made on the server only, with `khanect-console`, run as `kawave` with the API's environment like `khanect-shop-access`:

```sh
ssh -t khanect-vps 'sudo systemd-run --quiet --pipe --wait --collect --uid=kawave --gid=kawave -p EnvironmentFile=/etc/khanect/kawave.env -p WorkingDirectory=/var/lib/khanect-kawave /opt/khanect-kawave/current/bin/khanect-console create EMAIL --name NAME'
```

`create` makes a pending super admin and the running API emails a setup link (24 hours) within a minute; the person opens it, chooses their own password, adds an authenticator app and keeps the recovery codes. Nobody else sees the password. Operators made by the command use UTC as their time zone (operators invited from the Console take the inviter's zone); the Overview's daily totals count UTC days. Replace `create EMAIL --name NAME` with `list` (email, name, role, status, authenticator, whether a setup email is due, created and last sign-in), `reset-two-factor EMAIL` (a lost phone: removes the authenticator, ends every session and sends a new setup link), `disable EMAIL` or `enable EMAIL`. The command reads only `DATABASE_URL`, never runs migrations, never prints a password, code, token or link, and writes each change to `console_audit`. Console accounts are not shop accounts: they own no shop and cannot open the shop app.

The move from the email-matched Console is done (24 Oct 2026): the owner's account works, the 23 Oct "Khanect Ai" shop and its identity were removed after a restore-checked backup (a `shop.remove` row in `console_audit`), and `KHANECT_CONSOLE_OWNER_EMAIL` is out of the environment file ([platform spec](specs/platform.md#moving-from-the-released-console)).

### Production backups

- `khanect-kawave-backup.timer`: daily at 04:00 UTC with up to 5 minutes random delay. Keeps the latest 14 completed snapshots under `/srv/khanect/backups/khanect-kawave`.
- Each snapshot encrypts the database dump plus release/config archives and the recovery unit/helper definitions (never the key) with a VPS-local root-only key.
- Cleanup removes only marked, unpublished scratch files with validated names, root ownership, private modes and known contents. Completed backups, unknown content and symlinks are preserved.
- Failure visibility is local only: systemd `OnFailure`, the journal and `/var/lib/khanect-kawave-backup`. No external alert is delivered.
- The Console's System page reads the last backup from the file named by `KHANECT_BACKUP_STATUS_FILE` in `/etc/khanect/kawave.env`: JSON `{"finished_at", "ok", "size_bytes"}` (at most 16 KiB, readable by `kawave`), which the backup job should write after each run, successful or not. No backup script in the repository writes it yet, so until the backup job does, the page shows the backup as not set (variable unset) or missing ([development](development.md#environment-variables)).
- This supports roughly 24 hours between good backups; it is not a guaranteed recovery objective. Same-VPS backups do not protect against losing the server or the key. Offsite copies and provider VPS backups are not set up.

## Release procedure

CI builds; the VPS pulls. CI never receives production credentials and never migrates the VPS. Releases whose migrations are all already applied in production deploy themselves through [automatic deploys](#automatic-deploys); a release that adds or changes a migration is held and follows the manual steps below.

### Automatic deploys

`khanect-kawave-autodeploy.timer` runs `/usr/local/sbin/khanect-kawave-autodeploy` (source: `scripts/vps/kawave-autodeploy.py`) as root every 5 minutes. Each run:

1. First finishes any interrupted switch: if an `inflight.json` marker is left over, the current release is re-checked for `/api/ready` and the running binary hash, and rolled back to the previous release on failure. A release installed by hand has no marker and is never touched. If a rollback left a release that is not ready, the marker stays (`"restoring": true`): every run re-checks that release, logs that it is still not ready and deploys nothing until it is.
2. Asks GitHub, with a read-only fine-grained token in `/etc/khanect/kawave-autodeploy.token` (this repository only; Actions and Contents read), for successful push runs of "Verify and package main" on `main`, newest first across result pages. It skips runs that are already current, behind or diverged, or lack a `kawave-linux-<sha>` artifact, and continues with the newest run strictly ahead of the current release. The ahead check comes before the artifact lookup, and five behind runs in a row end the scan, so an up-to-date run costs a few API calls. If GitHub cannot compare against the current release (for example a manual release built from an unpushed commit), the run fails with that reason; deploy the next release manually.
3. Downloads the artifact without forwarding the token to the storage redirect, checks GitHub's SHA-256 digest, extracts regular files only (no links or path escapes) and verifies every manifest hash with no extra files and no absolute, `..` or non-regular manifest paths. A permanently bad artifact (wrong digest, unreadable zip or tarball, duplicate or unsafe entries, missing or invalid manifest, hash mismatch) records `failed` so it is not re-downloaded every run; network and disk errors record nothing and are retried.
4. Records `unchanged` and stops if the application files equal the current release (for example a docs-only commit).
5. Compares the manifest's `migrations` inventory (version and sqlx SHA-384 checksum, written by `package-release.py`) with the production business (`public`), control and every ready managed-schema ledger (listed from `kawave_control.businesses`). Any new, changed or missing migration, any failed (`success = false`) ledger row, or a manifest without an inventory, records `held` (with the inventory) and stops. Held releases are re-checked against the live ledgers on later runs, so once the manual procedure has upgraded production the same release installs itself; `deployed`, `unchanged` and `failed` outcomes are never retried.
6. Outside the optional `KAWAVE_DEPLOY_WINDOW` it defers the download and the switch to the next run inside the window and records nothing.
7. Takes an encrypted backup with `khanect-kawave-backup`, installs a root-owned release directory (rebuilding an interrupted dated directory that has no outcome), writes the switch marker, switches `current`, restarts only `khanect-kawave-api.service`, and requires `/api/ready` within 120 seconds and a running binary matching the manifest.
8. On any failure — including SIGTERM, which runs the same rollback path — it switches back to the previous release, restarts, records `failed` and clears the marker only once the previous release is ready (see step 1 otherwise). Without migrations this rollback is safe.
9. Keeps the newest 5 release directories by install time plus the current and previous ones, and removes stale `.partial` staging directories.

Each commit's outcome (`deployed`, `unchanged`, `held`, `failed`) is stored in `/var/lib/khanect-kawave-autodeploy/outcomes/<sha>.json`; the latest is in `last.json`. Fix a failed release by pushing a new commit or deploying manually; fix a held release with the manual procedure and let the timer pick it up, or deploy that commit manually.

Optional settings live in `/etc/khanect/kawave-autodeploy.env` (read by the service when present; `KEY=value` lines):

| Setting | Default | Purpose |
| --- | --- | --- |
| `KAWAVE_DEPLOY_WINDOW` | off (empty) | Quiet window for automatic switches as `HH:MM-HH:MM` in Qatar local time (UTC+3, no daylight saving), for example `02:00-04:00`. Overnight ranges such as `22:00-04:00` are allowed. Outside the window the timer defers both the download and the switch. Rollbacks and held re-checks ignore the window. A malformed value fails the run without recording an outcome. |

| Task | Command (on the VPS) |
| --- | --- |
| Install or update (from the Mac repo root) | `scp -r scripts/vps khanect-vps:/tmp/kawave-autodeploy && ssh -t khanect-vps 'sudo bash /tmp/kawave-autodeploy/install-autodeploy.sh; sudo rm -rf /tmp/kawave-autodeploy'` |
| Watch | `sudo journalctl -u khanect-kawave-autodeploy.service -f` |
| Last outcome | `sudo cat /var/lib/khanect-kawave-autodeploy/last.json` |
| Check without changing anything | `sudo khanect-kawave-autodeploy --dry-run` (skips recovery too) |
| Pause / resume | `sudo touch /var/lib/khanect-kawave-autodeploy/paused` / `sudo rm` it |
| Replace the token | `sudo rm /etc/khanect/kawave-autodeploy.token`, then rerun the installer |

The installer asks for the token without echoing it, runs a dry run and enables the timer only after confirmation. Failure visibility is local, like backups: the journal and `last.json`; a failing command's last stderr line is included in the log. Without `KAWAVE_DEPLOY_WINDOW`, automatic deploys restart the API whenever a new release lands, including during shop hours.

Every automatic deploy takes a pre-release backup, and `khanect-kawave-backup` keeps the newest 14 snapshots by count, so each deploy pushes out one older daily snapshot. Batch changes into one push per release (see AGENTS.md "Before pushing or deploying").

### CI runner

CI jobs run on two self-hosted runners on the VPS, `khanect-vps-kawave` (`/home/kawave-runner/actions-runner`) and `khanect-vps-kawave-2` (`/home/kawave-runner/actions-runner-2`), both labelled `self-hosted`, `kawave-vps`, `kawave-docker`. Each takes one job at a time. GitHub-hosted runners are not used. Two is the useful limit on 2 CPUs: compiles use both CPUs, while integration lanes mostly wait on their databases and can run beside them. A third VPS runner would only split the same CPUs and risk memory pressure next to production.

The frontend lane (types, lint, the frontend suite, build) takes about 2.5 minutes on the owner's Mac and about 30 on the VPS, so it runs on the Mac whenever it can (see [Mac runners](#mac-runners)). While the Mac is online on the tailnet, the integration tests run on the owner's Mac runner, and the audit and the Python checks take any free runner that can run them, which leaves the two VPS CPUs to the backend checks and the release build. On a release run (a push to `main`) `release-build` compiles the optimized binaries once the backend checks are done (two from-scratch Rust compiles at once exhaust the VPS's 8 GB and swap and stop production answering) and stages them in `~/kawave-ci-handoff/<run id>-release`; the `release` job only packages them once `verify` has passed, then removes that folder. While it is offline they stay on the VPS, because a sleeping Mac can still look online to GitHub and would hold the job.

- The workflow's actions (`actions/checkout@v7`, `upload-artifact@v7`, `download-artifact@v8`, `pnpm/setup@v3`) run on Node 24, so every runner, VPS and Mac, needs actions/runner 2.327.1 or newer. Runners update themselves; a runner too old to update fails those steps.
- `pnpm/setup` installs pnpm (from `packageManager`) and Node (from `frontend/.node-version`) into the job's own temporary folder, together with that job's pnpm store, and empties it first. A per-job folder keeps the two VPS runners, which share one user, from clearing each other's pnpm and Node mid-job, and keeps the owner runner away from the owner's own pnpm.
- Both run as system user `kawave-runner`: no sudo, not in the `docker` group, no access to production secrets, releases or data. Services: `actions.runner.MohsinMMK-khanect-kawave.<runner name>.service`. They share the user's `cargo-audit` install (`~/.cargo/bin`).
- Integration tests from both runners use the user's one rootless Docker (`systemctl --user` unit `docker.service`, socket `/run/user/<uid>/docker.sock`, started at boot through linger). It cannot see the system Docker containers, and its containers cannot reach host loopback services.
- Chrome for renderer tests is the `google-chrome-stable` package at `/opt/google/chrome/chrome`.
- No CPU or memory cap on the runner services (owner choice): a full run competes with production for the 2 CPUs while it runs. Rust compiles keep their memory down instead: one rustc at a time (`CARGO_BUILD_JOBS=1`), no debug info in our own crates, and one machine-wide compile lock (`~/.cache/kawave-ci/vps-compile.lock`, taken by `scripts/ci-runner.py compile`) so the backend checks, the integration build and the release build never compile at once. A job waiting for it logs which job holds it. With these limits a backend run peaks at about 6 GB of the VPS's 7.9 GB in use, without growing swap; the mobitron runner (capped at 3 GB) can still push the box into swap when it builds at the same time. See [CI workflow](development.md#ci-workflow).
- Each runner has its own Rust install, `CARGO_HOME` and `RUSTUP_HOME` under `~/.cache/kawave-ci/rust-home-<runner>` (`scripts/ci-runner.py rust-home`, before every toolchain step), so one job's toolchain step never replaces the `cargo` another runner's job is running ("Text file busy"). The first job on a runner copies the user's `rustup` there without the network, then downloads the toolchain and crates once. The user's own `~/.cargo` and `~/.rustup` are no longer used by CI except for `cargo-audit`.
- Each runner keeps its Rust build in `~/.cache/kawave-ci/cargo-target-<runner>`, outside the checkout that `actions/checkout` cleans. It is rebuilt from scratch weekly or above 15 GiB. See [CI workflow](development.md#ci-workflow).
- Cleanup is automatic (`scripts/ci-runner.py sweep`, from the `verify` and `frontend` jobs): runner logs older than 14 days, Node versions other than `frontend/.node-version`, Rust build caches and installs unused for 14 days, the pnpm store, and in the rootless Docker stopped containers older than a day, unused volumes, untagged images and build cache older than a week. Release handoff folders older than two days are removed by the next `release-build` job. Cargo prunes its own download cache.
- CI still uploads artifacts to GitHub, and the autodeployer still downloads them from there.

| Task | Command (on the VPS) |
| --- | --- |
| Runner status | `sudo systemctl status 'actions.runner.MohsinMMK-khanect-kawave.*'` |
| Rootless Docker status | `sudo -u kawave-runner XDG_RUNTIME_DIR=/run/user/$(id -u kawave-runner) systemctl --user status docker` |
| Update `cargo-audit` (CI installs it only when missing) | `cd /tmp && sudo -u kawave-runner -H env PATH=/home/kawave-runner/.cargo/bin:/usr/bin:/bin /home/kawave-runner/.cargo/bin/cargo install cargo-audit --locked --force` |
| Free CI disk space now (cleanup is otherwise automatic) | `sudo -u kawave-runner DOCKER_HOST=unix:///run/user/$(id -u kawave-runner)/docker.sock docker system prune -af` |
| Reset a runner's Rust cache | `sudo rm -rf /home/kawave-runner/.cache/kawave-ci/cargo-target-<runner name>` |
| Reset a runner's Rust install (the next job rebuilds it) | `sudo rm -rf /home/kawave-runner/.cache/kawave-ci/rust-home-<runner name>` |

### Mac runners

Two optional runners on the owner's Apple silicon Mac, each taking one job at a time:

- `khanect-mac-kawave` (labels `self-hosted`, `macOS`, `ARM64`, `kawave-mac`) in a hidden account; it runs the frontend lane and the Python checks.
- `khanect-mac-kawave-2` (also `kawave-docker`) under the owner's own account, set up by `install-owner.sh`; it also runs the integration tests and the audit with the owner's Docker Desktop (see [Owner runner](#owner-runner)).

`plan`, `backend`, `verify`, `release-build` and `release` stay on the VPS. The first runner:

- The `plan` job reads `tailscale status` on the VPS. If the node named in the repository variable `KAWAVE_MAC_RUNNER_HOST` is online, `frontend` runs on `kawave-mac`, otherwise on `kawave-vps`. An empty or deleted variable keeps everything on the VPS.
- It runs as a hidden, non-admin macOS account `kawave-runner` with its own group and no password, so jobs cannot read the owner's home folder, keys or `gh` login. A LaunchDaemon (`com.khanect.kawave-runner`) starts it at boot. It runs with `TZ=UTC`, like the VPS. A job-started hook keeps the Mac from idle-sleeping during a job.
- `plan` sees only the Mac's tailnet status, not the runner itself. If the Mac goes to sleep after `plan` picked it, `frontend` (and so the release) waits until it wakes; the next push cancels the old run anyway. If the Mac is online but its runner is stopped, the job also waits: restart the runner, or delete the variable and rerun to use the VPS. Install sets the variable only after the runner is online.
- Root never writes inside the runner's folder, which jobs can change; the runner account writes its own settings. Its git does not use the Keychain (the account has none, and macOS would show a "Keychain Not Found" dialog); jobs use their own GitHub token.

| Task | Command (on the Mac, from the repository root) |
| --- | --- |
| Install or repair | `bash scripts/ci-mac-runner/install.sh` (asks for the owner's password once) |
| Remove completely | `bash scripts/ci-mac-runner/uninstall.sh` |
| Status | `sudo launchctl print system/com.khanect.kawave-runner`; GitHub shows it under Settings → Actions → Runners |
| Restart | `sudo launchctl kickstart -k system/com.khanect.kawave-runner` |
| Keep CI on the VPS for now | `gh variable delete KAWAVE_MAC_RUNNER_HOST` (install sets it again) |

#### Owner runner

`khanect-mac-kawave-2` runs as the owner, so its jobs can read the owner's home folder; the repository is private, so only its collaborators' workflows run there. It is a LaunchAgent (`com.khanect.kawave-runner-2`), so it runs only while the owner is logged in to the Mac, and GitHub sends it no jobs while it is offline.

- Rust and Cargo use their own folders inside `~/actions-runner-kawave` (`RUSTUP_HOME`, `CARGO_HOME`), so the CI toolchain step never changes the owner's default toolchain. `cargo-audit` and the Docker CLI come from the owner's path.
- Its job-started hook keeps the Mac awake and starts Docker Desktop if needed, and fails the job if Docker is not up within two minutes. Integration tests create and remove only their own named containers.
- `KAWAVE_CI_PERSONAL_ACCOUNT=1` makes cleanup skip the pnpm store and Docker pruning; only CI's own Rust caches, runner logs and Node versions are removed.
- The integration job compiles the test executable here and runs the tests in up to four lanes, each with its own PostgreSQL container (`ci-shards.py run-lanes`). Renderer tests use Chrome from `/Applications`.
- Cargo also reads `.cargo/config.toml` from the folders above the checkout, so a `~/.cargo/config.toml` in the owner's home would apply to CI builds here; keep CI-relevant settings out of it.
- If the Mac sleeps with a job assigned, that job waits until it wakes or GitHub gives up on the runner; rerun the failed jobs.

| Task | Command (on the Mac, from the repository root) |
| --- | --- |
| Install or repair | `bash scripts/ci-mac-runner/install-owner.sh` (no password) |
| Give a VPS runner the `kawave-docker` label (once per runner id) | `gh api -X POST repos/MohsinMMK/khanect-kawave/actions/runners/<id>/labels -f 'labels[]=kawave-docker'` |
| Remove | `bash scripts/ci-mac-runner/uninstall-owner.sh` |
| Status | `launchctl print gui/$(id -u)/com.khanect.kawave-runner-2` |
| Restart | `launchctl kickstart -k gui/$(id -u)/com.khanect.kawave-runner-2` |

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

- **Scanners:** any scanner in keyboard (HID) mode, over USB, a USB receiver or Bluetooth paired in the phone's or computer's own settings. Phones usually need the scanner's "Bluetooth HID" setup barcode from its manual first.
- **Camera:** the browser camera (https only), the same scanner Sell uses; Test camera checks permission and reading.
- **Receipt and document printers:** the system print dialog. iPhone and iPad print to AirPrint printers only; a Bluetooth-only receipt printer cannot print from them. Android uses the printer maker's print service app or Mopria. Windows and macOS need the printer driver; for 80 mm receipts choose 80 mm paper, no margins, and turn off browser headers and footers. Print test page checks both edges, Arabic and Latin text.
- The paper chosen there is a per-browser Print / PDF preference for that shop and person; it does not change the shop default.

Not supported: direct ESC/POS, Web Bluetooth, WebUSB or Web Serial printing (Safari on iPhone and iPad has none of them), cash drawer kick, card terminals and scales.

No printer, scanner, drawer, terminal, scale, carrier, SMS or email integration is certified, and no device model has been tested by the project.

## Readiness and clean-business rehearsal

### Readiness

Owner-only `GET /api/readiness` (Settings → Setup checklist and the Home checklist) reads existing facts and writes nothing. There is no automatic pilot certification.

| Step | Observed when |
| --- | --- |
| Catalog | An active variant exists: serialized for the electronics profile, quantity for general retail |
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
- [ ] Offsite backups, key-loss recovery, an offsite restore, and external alerting for backup failure and service health.
- [ ] Network and power-loss procedures for the shop; a clean-business rehearsal record accepted.

Notification previews do not send messages. See [status](status.md) for what has actually been verified.

## Local safety copies

Git-ignored `local-backups/` holds an existing database backup, saved pre-edit source copies, possibly business-relevant exports, and pre-consolidation archives. None is application code or seed data. Do not delete them or restore them into protected or populated databases.

#!/usr/bin/env python3
"""Pull-based production deployer for Khanect Kawave (runs on the VPS as root).

Each run (systemd timer, every minute):
1. finishes the previous run's work first: a leftover switch marker means a
   switch was interrupted, so the current release is re-checked for readiness
   and the running binary, and rolled back on failure (manual releases, which
   have no marker, are never touched); after a rollback whose previous
   release was not ready, the marker stays and every run re-checks it and
   deploys nothing until that release is ready again;
   then, unless an earlier GitHub or host error is still backing off or the
   newest runs on main are unchanged since a check that found nothing to do,
2. finds the newest successful "Verify and package main" push run on main with
   a kawave-linux-<sha> artifact that is strictly ahead of the current release,
   skipping runs that are current, diverged, behind or artifact-less and
   stopping after several consecutive runs behind the current release;
3. downloads it with a read-only GitHub token, checks the artifact digest and
   verifies every manifest hash with no extra files; permanent artifact
   failures record `failed` so the broken release is not re-downloaded;
4. holds the release for a manual deploy unless every migration it embeds is
   already applied (same version and sqlx checksum) in the public, control
   and every ready managed-schema ledger, so automatic releases never migrate
   the database and can always roll back; held releases are re-checked
   against the live ledgers on later runs;
5. outside KAWAVE_DEPLOY_WINDOW (Qatar hours, off by default) defers the
   download and switch to the next run inside the window;
6. takes an encrypted backup, installs an immutable release directory, writes
   a switch marker, switches `current`, restarts only the API, requires
   readiness and the running binary within a fixed deadline, then requires
   the same API process to stay ready through a short stability window;
7. switches back to the previous release if any of those checks fail,
   including on SIGTERM, and clears the marker only after recording
   the outcome and confirming the previous release is ready.

`--dry-run` changes nothing: it skips recovery, ignores backoff and the idle
check, and reports what a run would do.

No production secret leaves the VPS. Each commit's outcome is recorded
atomically under STATE_DIR/outcomes. Log lines carry `key=value` fields and,
under systemd, a syslog priority (`journalctl -p warning`). Pause with
`touch STATE_DIR/paused`.
See docs/operations.md#automatic-deploys.
"""

from __future__ import annotations

import argparse
import datetime
import fcntl
import hashlib
import http.client
import io
import json
import os
import re
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
import zipfile
import zlib
from pathlib import Path, PurePosixPath


def _seconds_setting(name: str, default: int, low: int, high: int) -> int:
    """An optional whole-seconds setting, clamped; a bad value keeps the default."""
    try:
        return max(low, min(high, int(os.environ.get(name, default))))
    except ValueError:
        return default


REPO = os.environ.get("KAWAVE_DEPLOY_REPO", "MohsinMMK/Khanect-Kawave")
WORKFLOW = os.environ.get("KAWAVE_DEPLOY_WORKFLOW", "verify.yml")
TOKEN_FILE = Path(os.environ.get("KAWAVE_DEPLOY_TOKEN_FILE", "/etc/khanect/kawave-autodeploy.token"))
APP_ROOT = Path(os.environ.get("KAWAVE_DEPLOY_APP_ROOT", "/opt/khanect-kawave"))
STATE_DIR = Path(os.environ.get("KAWAVE_DEPLOY_STATE_DIR", "/var/lib/khanect-kawave-autodeploy"))
SERVICE = os.environ.get("KAWAVE_DEPLOY_SERVICE", "khanect-kawave-api.service")
READY_URL = os.environ.get("KAWAVE_DEPLOY_READY_URL", "http://127.0.0.1:18110/api/ready")
PUBLIC_URL = os.environ.get("KAWAVE_DEPLOY_PUBLIC_URL", "https://kawave.khanect.com")
DB_CONTAINER = os.environ.get("KAWAVE_DEPLOY_DB_CONTAINER", "khanect-kawave-postgres-1")
DB_USER = os.environ.get("KAWAVE_DEPLOY_DB_USER", "kawave_admin")
DB_NAME = os.environ.get("KAWAVE_DEPLOY_DB_NAME", "kawave")
BACKUP_COMMAND = os.environ.get("KAWAVE_DEPLOY_BACKUP_COMMAND", "/usr/local/sbin/khanect-kawave-backup")
KEEP_RELEASES = int(os.environ.get("KAWAVE_DEPLOY_KEEP_RELEASES", "5"))
DEPLOY_WINDOW = os.environ.get("KAWAVE_DEPLOY_WINDOW", "")
# The forward switch must answer /api/ready within READY_SECONDS (a wall-clock
# deadline, probes included), then keep the same process ready for
# STABLE_SECONDS. One missed probe in the window is tolerated; the last must pass.
# A rollback after SIGTERM is one restart plus one readiness wait; both caps
# together keep it inside the unit's TimeoutStopSec (5 min).
RESTART_TIMEOUT_SECONDS = 90
READY_SECONDS = _seconds_setting("KAWAVE_DEPLOY_READY_SECONDS", 120, 10, 150)
STABLE_SECONDS = _seconds_setting("KAWAVE_DEPLOY_STABLE_SECONDS", 30, 0, 300)
STABLE_PROBE_SECONDS = 3
STABLE_MISSES_ALLOWED = 1
PROBE_TIMEOUT_SECONDS = 5
# Errors back off 1, 2, 4 ... minutes up to BACKOFF_MAX_SECONDS. An idle check
# (newest runs unchanged) is trusted for IDLE_RECHECK_SECONDS, a held release
# for HELD_RECHECK_SECONDS, then a full scan runs again.
BACKOFF_MAX_SECONDS = 30 * 60
IDLE_RECHECK_SECONDS = 60 * 60
HELD_RECHECK_SECONDS = 5 * 60
FINGERPRINT_RUNS = 5
POLL_NAME = "poll.json"
MAX_DOWNLOAD_BYTES = 300 * 1024 * 1024
RUNS_PER_PAGE = 100
MAX_RUN_PAGES = 10
# Main only moves forward, so a run of consecutive runs behind the current
# release means everything older is behind too. A few are tolerated so one
# odd run (a re-run of an old commit) never hides a newer release.
BEHIND_RUNS_BEFORE_STOP = 5
INFLIGHT_NAME = "inflight.json"
SHA_RE = re.compile(r"[0-9a-f]{40}")
RELEASE_NAME_RE = re.compile(r"\d{8}-main-[0-9a-f]{7}")
MANAGED_SCHEMA_RE = re.compile(r"biz_[0-9a-f]{32}")
WINDOW_RE = re.compile(r"(\d{2}):(\d{2})-(\d{2}):(\d{2})")
# Qatar keeps +3 year-round (no daylight saving), so a fixed offset is exact
# and needs no tzdata on the VPS.
QATAR = datetime.timezone(datetime.timedelta(hours=3), "Asia/Qatar")
LEDGERS = {
    "business": "public._sqlx_migrations",
    "control": "kawave_control.control_schema_migrations",
}


class DeployError(Exception):
    """A check failed; the release is not installed or is rolled back."""


class VerificationError(DeployError):
    """The artifact itself is bad (digest, manifest, paths). Never retried."""


class GitHubBusy(DeployError):
    """GitHub asked us to slow down; `retry_at` is its epoch hint, if any."""

    def __init__(self, message: str, retry_at: float | None = None) -> None:
        super().__init__(message)
        self.retry_at = retry_at


PRIORITIES = {"error": 3, "warning": 4, "info": 6}


def _field(value: object) -> str:
    text = str(value)
    return json.dumps(text) if (not text or any(c.isspace() or c in '"=' for c in text)) else text


def log(message: str, level: str = "info", **fields: object) -> None:
    """One journal line: the message, then `key=value` fields.

    Under systemd (JOURNAL_STREAM set) the line starts with a syslog priority
    prefix, so `journalctl -p warning -u khanect-kawave-autodeploy` shows only
    problems. Interactive runs (the installer's dry run) print plain lines.
    """
    line = message + "".join(f" {key}={_field(value)}" for key, value in fields.items()
                             if value is not None)
    if os.environ.get("JOURNAL_STREAM"):
        line = f"<{PRIORITIES.get(level, 6)}>{line}"
    print(line, flush=True)


def write_json_atomic(path: Path, data: dict) -> None:
    """Write JSON so readers see the old file or the new one, never a torn one."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        with open(temporary, "w") as handle:
            handle.write(json.dumps(data) + "\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise
    directory = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


# ---------------------------------------------------------------- GitHub API

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # noqa: ANN002, ANN003
        return None


def _read_limited(response) -> bytes:  # noqa: ANN001
    body = response.read(MAX_DOWNLOAD_BYTES + 1)
    if len(body) > MAX_DOWNLOAD_BYTES:
        raise DeployError("download exceeds the size limit")
    return body


def github(path: str, token: str, *, raw: bool = False):  # noqa: ANN201
    """A GitHub API call; a truncated or malformed response is a DeployError."""
    try:
        return _github(path, token, raw=raw)
    except http.client.HTTPException as error:
        raise DeployError(f"GitHub {path.split('?')[0]} answered badly"
                          f" ({error.__class__.__name__})") from None


def _github(path: str, token: str, *, raw: bool = False):  # noqa: ANN201
    request = urllib.request.Request(
        "https://api.github.com" + path,
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                 "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "kawave-autodeploy"},
    )
    try:
        with urllib.request.build_opener(_NoRedirect).open(request, timeout=60) as response:
            body = _read_limited(response)
    except urllib.error.HTTPError as error:
        if not (raw and error.code in (301, 302, 303, 307, 308)):
            message = f"GitHub {path.split('?')[0]} returned HTTP {error.code}"
            if error.code in (403, 429):
                retry_at = github_retry_at(error.headers)
                if retry_at is not None or error.code == 429:
                    raise GitHubBusy(message + " (rate limited)", retry_at) from None
            raise DeployError(message) from None
        # Artifact archives redirect to a pre-signed URL; never forward the token there.
        location = error.headers.get("Location", "")
        if not location.startswith("https://"):
            raise DeployError("artifact redirect is not HTTPS") from None
        with urllib.request.urlopen(location, timeout=300) as response:
            body = _read_limited(response)
    return body if raw else json.loads(body)


def github_retry_at(headers) -> float | None:  # noqa: ANN001
    """GitHub's own retry hint as an epoch time: Retry-After, or the rate-limit reset."""
    if headers is None:
        return None
    retry_after = (headers.get("Retry-After") or "").strip()
    if retry_after.isdigit():
        return time.time() + int(retry_after)
    reset = (headers.get("X-RateLimit-Reset") or "").strip()
    if (headers.get("X-RateLimit-Remaining") or "").strip() == "0" and reset.isdigit():
        return float(reset)
    return None


def runs_fingerprint(token: str, current_commit: str) -> str:
    """The current release plus the newest successful main runs (id and attempt).

    One API call. While it is unchanged, a scan would reach the same result.
    """
    runs = github(f"/repos/{REPO}/actions/workflows/{WORKFLOW}/runs"
                  f"?branch=main&event=push&status=success&per_page={FINGERPRINT_RUNS}",
                  token)["workflow_runs"]
    return current_commit + ":" + ",".join(
        f"{run['id']}.{run.get('run_attempt', 1)}" for run in runs)


def find_candidate(token: str, current_commit: str) -> dict | None:
    """Newest ahead run with a release artifact, skipping anything unusable.

    A re-run of the current commit, a run without the artifact, or a run that
    is behind or diverged never hides an older run that is strictly ahead.
    The ahead check comes before the artifact lookup, and the scan stops after
    BEHIND_RUNS_BEFORE_STOP consecutive behind runs, so an up-to-date run
    costs a handful of API calls however long the history is.
    """
    page = 1
    behind_in_a_row = 0
    while True:
        runs = github(f"/repos/{REPO}/actions/workflows/{WORKFLOW}/runs"
                      f"?branch=main&event=push&status=success&per_page={RUNS_PER_PAGE}&page={page}",
                      token)["workflow_runs"]
        if not runs:
            return None
        for run in sorted(runs, key=lambda r: r["created_at"], reverse=True):
            sha = run["head_sha"]
            if not SHA_RE.fullmatch(sha) or run.get("conclusion") != "success":
                continue
            if sha == current_commit:
                log(f"skipping run {run['id']}: already the current release")
                continue
            status = compare_status(token, current_commit, sha)
            behind_in_a_row = behind_in_a_row + 1 if status == "behind" else 0
            if behind_in_a_row >= BEHIND_RUNS_BEFORE_STOP:
                log(f"{behind_in_a_row} runs in a row are behind the current release; nothing newer")
                return None
            if status != "ahead":
                log(f"skipping run {run['id']} ({sha[:7]}): {status} of the current release")
                continue
            artifacts = github(f"/repos/{REPO}/actions/runs/{run['id']}/artifacts?per_page=100",
                               token)["artifacts"]
            artifact = next((a for a in artifacts
                             if a["name"] == f"kawave-linux-{sha}" and not a.get("expired")), None)
            if artifact is None:
                log(f"skipping run {run['id']} ({sha[:7]}): no release artifact")
                continue
            return {"sha": sha, "run_id": run["id"], "artifact": artifact}
        if len(runs) < RUNS_PER_PAGE or page >= MAX_RUN_PAGES:
            return None
        page += 1


def compare_status(token: str, current_commit: str, sha: str) -> str | None:
    try:
        return github(f"/repos/{REPO}/compare/{current_commit}...{sha}", token).get("status")
    except DeployError as error:
        if "HTTP 404" in str(error) or "HTTP 422" in str(error):
            raise DeployError(f"GitHub cannot compare against the current release {current_commit[:7]}"
                              " (not on GitHub?); deploy the next release manually") from None
        raise


def download_tarball(token: str, artifact: dict, sha: str) -> bytes:
    archive = github(f"/repos/{REPO}/actions/artifacts/{artifact['id']}/zip", token, raw=True)
    algorithm, _, expected = (artifact.get("digest") or "").partition(":")
    if algorithm != "sha256" or hashlib.sha256(archive).hexdigest() != expected:
        raise VerificationError("artifact archive digest does not match GitHub's record")
    try:
        with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
            names = bundle.namelist()
            if names != [f"kawave-linux-{sha}.tar.gz"]:
                raise VerificationError(f"unexpected artifact contents: {names}")
            return bundle.read(names[0])
    except (zipfile.BadZipFile, zlib.error, EOFError) as error:
        raise VerificationError(f"artifact archive is unreadable ({error.__class__.__name__})") from None


# ----------------------------------------------------------- release checks

def extract_release(tarball: bytes, destination: Path) -> None:
    """Extract regular files and directories only; reject links and path escapes."""
    destination.mkdir(mode=0o755)
    try:
        _extract_members(tarball, destination)
    except (tarfile.TarError, zlib.error, EOFError) as error:
        raise VerificationError(f"release tarball is unreadable ({error.__class__.__name__})") from None


def _extract_members(tarball: bytes, destination: Path) -> None:
    with tarfile.open(fileobj=io.BytesIO(tarball), mode="r:gz") as archive:
        for member in archive.getmembers():
            path = PurePosixPath(member.name)
            if member.name in (".", "./"):
                continue
            if path.is_absolute() or ".." in path.parts:
                raise VerificationError(f"unsafe path in release: {member.name}")
            target = destination.joinpath(*path.parts)
            if member.isdir():
                target.mkdir(mode=0o755, parents=True, exist_ok=True)
            elif member.isfile():
                target.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
                source = archive.extractfile(member)
                if source is None:
                    raise VerificationError(f"release entry is unreadable: {member.name}")
                try:
                    output = open(target, "xb")
                except FileExistsError:
                    raise VerificationError(f"duplicate entry in release: {member.name}") from None
                with output:
                    shutil.copyfileobj(source, output)
            else:
                raise VerificationError(f"release contains a non-regular entry: {member.name}")


def verify_manifest(root: Path, commit: str) -> dict:
    try:
        manifest = json.loads((root / "manifest.json").read_text())
    except FileNotFoundError:
        raise VerificationError("release has no manifest.json") from None
    except ValueError:
        raise VerificationError("release manifest.json is not valid JSON") from None
    if not isinstance(manifest, dict) or manifest.get("source_commit") != commit:
        raise VerificationError(
            f"manifest source {manifest.get('source_commit') if isinstance(manifest, dict) else '?'}"
            f" is not {commit}")
    files = manifest.get("files")
    if not isinstance(files, dict) or not files:
        raise VerificationError("release manifest lists no files")
    for name, expected in files.items():
        key = PurePosixPath(name)
        if not name or key.is_absolute() or ".." in key.parts:
            raise VerificationError(f"unsafe path in manifest: {name}")
        target = root.joinpath(*key.parts)
        try:
            mode = os.lstat(target).st_mode
        except OSError:
            raise VerificationError(f"release is missing file: {name}") from None
        if not stat.S_ISREG(mode):
            raise VerificationError(f"manifest entry is not a regular file: {name}")
        if hashlib.sha256(target.read_bytes()).hexdigest() != expected:
            raise VerificationError(f"hash mismatch: {name}")
    present = {p.relative_to(root).as_posix() for p in root.rglob("*") if not p.is_dir()}
    extra = present - set(files) - {"manifest.json"}
    if extra:
        raise VerificationError(f"files not in manifest: {sorted(extra)}")
    return manifest


def migration_blockers(manifest: dict, applied: dict) -> list[str]:
    """Reasons the release needs a person to deploy it (empty means safe to automate)."""
    reasons = list(applied.get("failed", []))
    inventory = manifest.get("migrations")
    if not isinstance(inventory, dict):
        reasons.append("release manifest has no migration inventory")
        return reasons
    for ledger in LEDGERS:
        shipped = {m["version"]: m for m in inventory.get(ledger) or []}
        if not shipped:
            reasons.append(f"{ledger}: manifest lists no migrations")
            continue
        for version, migration in sorted(shipped.items()):
            if version not in applied[ledger]:
                reasons.append(f"{ledger}: new migration {migration['name']}")
            elif applied[ledger][version] != migration["sha384"]:
                reasons.append(f"{ledger}: changed migration {migration['name']}")
        for version in sorted(set(applied[ledger]) - set(shipped)):
            reasons.append(f"{ledger}: production has migration {version} that this release lacks")
    shipped_business = {m["version"]: m for m in inventory.get("business") or []}
    if shipped_business:
        for schema in sorted(applied.get("managed", {})):
            rows = applied["managed"][schema]
            for version, migration in sorted(shipped_business.items()):
                if version not in rows:
                    reasons.append(f"managed {schema}: new migration {migration['name']}")
                elif rows[version] != migration["sha384"]:
                    reasons.append(f"managed {schema}: changed migration {migration['name']}")
            for version in sorted(set(rows) - set(shipped_business)):
                reasons.append(f"managed {schema}: production has migration {version}"
                               " that this release lacks")
    return reasons


def same_application(manifest: dict, current: dict) -> bool:
    return manifest["files"] == current["files"]


# ------------------------------------------------------------- host actions

def run(command: list[str], timeout: float | None = None) -> str:
    try:
        completed = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise DeployError(f"{' '.join(command[:2])} timed out after {timeout:.0f}s") from None
    if completed.returncode != 0:
        lines = [line.strip() for line in completed.stderr.splitlines() if line.strip()]
        reason = f": {lines[-1][:200]}" if lines else ""
        raise DeployError(f"{' '.join(command[:2])} failed (exit {completed.returncode}){reason}")
    return completed.stdout


def ledger_rows(table: str, label: str) -> tuple[dict[int, str], list[str]]:
    """Successful (version, checksum) rows plus hold reasons for failed rows."""
    output = run(["docker", "exec", DB_CONTAINER, "psql", "-U", DB_USER, "-d", DB_NAME,
                  "-v", "ON_ERROR_STOP=1", "-AtF", "|", "-c",
                  f"select version, encode(checksum, 'hex'), success from {table} order by 1"])
    applied: dict[int, str] = {}
    failed: list[str] = []
    for line in output.splitlines():
        if not line:
            continue
        fields = line.split("|")
        if len(fields) != 3:
            raise DeployError(f"unexpected ledger row from {label}")
        try:
            version = int(fields[0])
        except ValueError:
            raise DeployError(f"unexpected ledger row from {label}") from None
        if fields[2] in ("t", "true", "TRUE", "1"):
            applied[version] = fields[1]
        else:
            failed.append(f"{label}: failed migration {version}")
    return applied, failed


def managed_schemas() -> tuple[list[str], list[str]]:
    """Ready managed schemas from the control registry, plus registry problems."""
    output = run(["docker", "exec", DB_CONTAINER, "psql", "-U", DB_USER, "-d", DB_NAME,
                  "-v", "ON_ERROR_STOP=1", "-At", "-c",
                  "select schema_name from kawave_control.businesses"
                  " where status = 'ready' order by 1"])
    schemas: list[str] = []
    problems: list[str] = []
    for line in output.splitlines():
        name = line.strip()
        if not name:
            continue
        if MANAGED_SCHEMA_RE.fullmatch(name):
            schemas.append(name)
        else:
            problems.append("managed: unexpected schema name in the business registry")
    return schemas, problems


def applied_migrations() -> dict:
    """Production ledgers: public, control and every ready managed schema."""
    result: dict = {"managed": {}, "failed": []}
    for ledger, table in LEDGERS.items():
        applied, failed = ledger_rows(table, ledger)
        result[ledger] = applied
        result["failed"].extend(failed)
    schemas, problems = managed_schemas()
    result["failed"].extend(problems)
    for schema in schemas:
        # Validated ^biz_[0-9a-f]{32}$ above, so interpolation is safe.
        applied, failed = ledger_rows(f'"{schema}"._sqlx_migrations', f"managed {schema}")
        result["managed"][schema] = applied
        result["failed"].extend(failed)
    return result


def probe_ready(timeout: float) -> bool:
    """One /api/ready request."""
    try:
        with urllib.request.urlopen(READY_URL, timeout=max(timeout, 0.1)) as response:
            return response.status == 200
    except (OSError, http.client.HTTPException):
        return False


def wait_ready(seconds: float | None = None) -> bool:
    """True once /api/ready answers 200; False when the wall-clock deadline passes.

    Each probe's timeout is capped to the time left, so a hung API cannot
    stretch the wait past the deadline (the SIGTERM rollback must fit in
    the service's TimeoutStopSec).
    """
    deadline = time.monotonic() + (READY_SECONDS if seconds is None else seconds)
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return False
        if probe_ready(min(PROBE_TIMEOUT_SECONDS, remaining)):
            return True
        time.sleep(max(0.0, min(1.0, deadline - time.monotonic())))


def hold_steady() -> None:
    """Require the same API process to stay ready for STABLE_SECONDS.

    A restart (new MainPID) fails at once. One missed probe is tolerated as a
    slow answer; more, or a miss on the last probe, fails the window.
    """
    if STABLE_SECONDS <= 0:
        return
    pid = api_pid()
    deadline = time.monotonic() + STABLE_SECONDS
    misses = 0
    last_ready = True
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        time.sleep(min(STABLE_PROBE_SECONDS, remaining))
        if api_pid() != pid:
            raise DeployError(f"API restarted during the {STABLE_SECONDS}s stability window")
        last_ready = probe_ready(PROBE_TIMEOUT_SECONDS)
        if not last_ready:
            misses += 1
            if misses > STABLE_MISSES_ALLOWED:
                raise DeployError(f"API stopped answering /api/ready during the"
                                  f" {STABLE_SECONDS}s stability window")
    if not last_ready:
        raise DeployError(f"API was not ready at the end of the {STABLE_SECONDS}s stability window")


def verify_live_release(manifest: dict, steady: bool = False) -> None:
    """Require a ready API running this release's binary; raise DeployError if not.

    `steady` adds the stability window; a forward switch only counts as
    deployed after it.
    """
    if not wait_ready():
        raise DeployError(f"API not ready within {READY_SECONDS}s")
    try:
        expected = manifest["files"]["bin/khanect-api"]
    except (KeyError, TypeError):
        raise DeployError("release manifest has no API binary hash") from None
    if running_api_hash() != expected:
        raise DeployError("running API binary does not match the manifest")
    if steady:
        hold_steady()


def switch_to(release: Path) -> None:
    staged = APP_ROOT / "current.next"
    if staged.is_symlink() or staged.exists():
        staged.unlink()
    staged.symlink_to(release)
    os.replace(staged, APP_ROOT / "current")
    run(["systemctl", "restart", SERVICE], timeout=RESTART_TIMEOUT_SECONDS)


def api_pid() -> str:
    pid = run(["systemctl", "show", "-p", "MainPID", "--value", SERVICE]).strip()
    if not pid.isdigit() or pid == "0":
        raise DeployError("API service has no main process")
    return pid


def running_api_hash() -> str:
    return hashlib.sha256(Path(f"/proc/{api_pid()}/exe").read_bytes()).hexdigest()


def public_check(manifest: dict) -> None:
    """Warn-only: the VPS may not reach its own public name."""
    try:
        with urllib.request.urlopen(PUBLIC_URL + "/", timeout=15) as response:
            served = hashlib.sha256(response.read()).hexdigest()
        matches = served == manifest["files"].get("frontend/index.html")
        log(f"public index {'matches' if matches else 'DIFFERS from'} the release",
            "info" if matches else "warning")
    except (OSError, http.client.HTTPException) as error:
        log(f"warning: public check skipped ({error.__class__.__name__})", "warning")


def installed_at(release: Path) -> tuple[float, str]:
    """Sort key: when the release was installed (its manifest's mtime), then its name.

    Names only order releases by day; several releases a day sort by SHA.
    """
    try:
        return ((release / "manifest.json").stat().st_mtime, release.name)
    except OSError:
        return (0.0, release.name)


def prune(keep: set[Path]) -> None:
    releases = sorted((p for p in (APP_ROOT / "releases").iterdir()
                       if p.is_dir() and not p.is_symlink() and RELEASE_NAME_RE.fullmatch(p.name)),
                      key=installed_at, reverse=True)
    for old in releases[KEEP_RELEASES:]:
        if old.resolve() not in keep:
            shutil.rmtree(old)
            log(f"removed old release {old.name}")


def prune_partials() -> None:
    """Remove every leftover `.partial` staging directory (killed runs leave them)."""
    releases = APP_ROOT / "releases"
    if not releases.is_dir():
        return
    for child in sorted(releases.iterdir()):
        if child.is_symlink() or not child.is_dir():
            continue
        if child.name.startswith(".") and child.name.endswith(".partial"):
            shutil.rmtree(child)
            log(f"removed stale staging directory {child.name}")


def record(sha: str, outcome: str, detail: str, extra: dict | None = None) -> None:
    """Store a commit's outcome, then `last.json`, each replaced atomically."""
    entry = {"sha": sha, "outcome": outcome, "detail": detail,
             "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")}
    if extra:
        entry.update(extra)
    write_json_atomic(STATE_DIR / "outcomes" / f"{sha}.json", entry)
    write_json_atomic(STATE_DIR / "last.json", entry)
    fields = {key: entry.get(key) for key in ("release", "previous", "run_id", "seconds")}
    log(f"{outcome}: {sha[:7]} {detail}", "error" if outcome == "failed" else "info",
        event="outcome", outcome=outcome, sha=sha, **fields)


def read_outcome(sha: str) -> dict | None:
    """A recorded outcome, or None when missing, corrupt or unreadable."""
    try:
        data = json.loads((STATE_DIR / "outcomes" / f"{sha}.json").read_text())
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


# ------------------------------------------------- interrupted switches

def inflight_path() -> Path:
    return STATE_DIR / INFLIGHT_NAME


def write_inflight(sha: str, target_name: str, previous_name: str,
                   restoring: bool = False) -> None:
    """Durable marker for a switch in progress; cleared only after record().

    `restoring` marks a rollback whose release was not ready: later runs keep
    re-checking the current release and deploy nothing until it is ready.
    """
    marker = {"sha": sha, "target": target_name, "previous": previous_name,
              "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")}
    if restoring:
        marker["restoring"] = True
    write_json_atomic(inflight_path(), marker)


def read_inflight() -> dict | None:
    try:
        data = json.loads(inflight_path().read_text())
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        return {"corrupt": True}
    return data if isinstance(data, dict) else {"corrupt": True}


def clear_inflight() -> None:
    try:
        inflight_path().unlink()
    except FileNotFoundError:
        pass


def newest_release(except_path: Path) -> Path | None:
    """Newest dated release directory other than the given one, if any."""
    try:
        entries = [p for p in (APP_ROOT / "releases").iterdir()
                   if p.is_dir() and not p.is_symlink()
                   and RELEASE_NAME_RE.fullmatch(p.name)
                   and (p / "manifest.json").is_file()
                   and p.resolve() != except_path]
    except OSError:
        return None
    if not entries:
        return None
    return sorted(entries, key=installed_at, reverse=True)[0]


def roll_back_interrupted(current: Path, current_manifest: dict, marker: dict | None,
                          error: str) -> int:
    """Restore the previous release after a failed recovery check. Stops the run."""
    sha = current_manifest.get("source_commit", "")
    target = None
    previous_name = (marker or {}).get("previous")
    if isinstance(previous_name, str) and previous_name:
        candidate = APP_ROOT / "releases" / previous_name
        if candidate.is_dir() and not candidate.is_symlink() \
                and (candidate / "manifest.json").is_file():
            target = candidate
    if target is None or target.resolve() == current:
        target = newest_release(current)
    if target is None or target.resolve() == current:
        record(sha, "failed", f"{error}; no previous release to restore")
        write_inflight(sha, current.name, current.name, restoring=True)
        return 1
    log(f"rolling back to {target.name}: {error}", "warning")
    try:
        switch_to(target)
        recovered = wait_ready()
    except (DeployError, OSError) as rollback_error:
        log(f"rollback switch failed: {rollback_error}", "error")
        recovered = False
    record(sha, "failed", f"{error}; rolled back to {target.name}"
           + ("" if recovered else "; PREVIOUS RELEASE IS NOT READY"))
    settle_rollback(sha, target.name, recovered)
    return 1


def settle_rollback(sha: str, restored_name: str, recovered: bool) -> None:
    """Clear the marker after a good rollback; otherwise keep re-checking every run."""
    if recovered:
        clear_inflight()
    else:
        write_inflight(sha, restored_name, restored_name, restoring=True)


def recheck_restoring(current: Path, current_manifest: dict, marker: dict) -> int | None:
    """A rollback left a release that was not ready: re-check it, deploy nothing until it is."""
    sha = marker.get("sha") if isinstance(marker.get("sha"), str) else ""
    try:
        verify_live_release(current_manifest)
    except (DeployError, OSError) as error:
        log(f"release {current.name} is still not ready after a rollback: {error};"
            " no deploys until it is (see docs/operations.md#automatic-deploys)", "error")
        return 1
    log(f"release {current.name} is ready again after the rollback")
    if sha:
        record(sha, "failed", f"rolled back to {current.name}, which is ready again")
    clear_inflight()
    return None


def recover_interrupted(current: Path, current_manifest: dict) -> int | None:
    """Finish or roll back an interrupted switch. None means continue normally."""
    marker = read_inflight()
    # Only a switch this script started can be finished or undone here. A
    # release with no marker was installed by hand (or already settled), and a
    # brief readiness blip must never roll back a deliberate manual release.
    if marker is None:
        return None
    if marker.get("restoring") is True:
        return recheck_restoring(current, current_manifest, marker)
    try:
        # Finishing our own switch needs the full check, stability window included.
        verify_live_release(current_manifest, steady=marker.get("target") == current.name)
    except (DeployError, OSError) as error:
        return roll_back_interrupted(current, current_manifest, marker, str(error))
    if marker.get("target") == current.name:
        sha = marker.get("sha")
        if not isinstance(sha, str) or not sha:
            sha = current_manifest.get("source_commit", "")
        record(sha, "deployed",
               f"{current.name} verified after an interrupted switch;"
               f" previous {marker.get('previous')}")
    else:
        log(f"clearing stale switch marker for {marker.get('target')}")
    clear_inflight()
    return None


def ensure_clean_target(target: Path, sha: str, current: Path) -> None:
    """Remove an interrupted leftover at the install path.

    Refuses to touch the live release or a directory whose commit already
    has a `deployed` outcome; anything else at this dated path is rubble
    from a killed run and is rebuilt from the artifact.
    """
    if not target.exists() and not target.is_symlink():
        return
    if target.resolve() == current:
        raise DeployError(f"release directory already exists: {target.name}")
    if target.is_symlink() or not target.is_dir():
        raise DeployError(f"release path is blocked: {target.name}")
    if not RELEASE_NAME_RE.fullmatch(target.name):
        raise DeployError(f"release path is blocked: {target.name}")
    existing_commit = None
    try:
        data = json.loads((target / "manifest.json").read_text())
        if isinstance(data, dict):
            existing_commit = data.get("source_commit")
    except (OSError, ValueError):
        existing_commit = None
    if isinstance(existing_commit, str):
        existing = read_outcome(existing_commit)
        if existing is not None and existing.get("outcome") == "deployed":
            raise DeployError(f"release directory already exists: {target.name}")
    log(f"removing interrupted release directory {target.name} (rebuilding from the artifact)")
    shutil.rmtree(target)


def reevaluate_held(sha: str, outcome: dict) -> bool:
    """True when a held release may now be installed; False when still held."""
    stored = outcome.get("migrations")
    if not isinstance(stored, dict) or not stored:
        log(f"{sha[:7]} was held without an inventory; checking the release again")
        return True
    blockers = migration_blockers({"migrations": stored}, applied_migrations())
    if blockers:
        log(f"{sha[:7]} still held: " + "; ".join(blockers))
        return False
    log(f"{sha[:7]} is releasable now; the earlier hold has cleared")
    return True


# ------------------------------------------------------------- deploy window

def parse_window(value: str) -> tuple[int, int] | None:
    """A `HH:MM-HH:MM` window as (start, end) minutes, or None when off."""
    text = value.strip()
    if not text:
        return None
    match = WINDOW_RE.fullmatch(text)
    if match is None:
        raise DeployError("KAWAVE_DEPLOY_WINDOW must look like 02:00-04:00")
    start_hour, start_minute, end_hour, end_minute = (int(part) for part in match.groups())
    if start_hour > 23 or end_hour > 23 or start_minute > 59 or end_minute > 59:
        raise DeployError("KAWAVE_DEPLOY_WINDOW must look like 02:00-04:00")
    return (start_hour * 60 + start_minute, end_hour * 60 + end_minute)


def inside_window(now: datetime.datetime | None = None) -> bool:
    """True when automatic switches are allowed. No window means always."""
    window = parse_window(DEPLOY_WINDOW)
    if window is None:
        return True
    start, end = window
    moment = now if now is not None else datetime.datetime.now(QATAR)
    minutes = moment.hour * 60 + moment.minute
    if start <= end:
        return start <= minutes < end
    return minutes >= start or minutes < end


# ---------------------------------------------------------------- poll state

def read_poll() -> dict:
    """Backoff and idle state; missing or corrupt state means neither."""
    try:
        data = json.loads((STATE_DIR / POLL_NAME).read_text())
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def write_poll(state: dict) -> None:
    write_json_atomic(STATE_DIR / POLL_NAME, state)


def _number(value: object) -> float:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else 0.0


def note_error(error: Exception, now: float | None = None) -> float:
    """Back off after a failed run: 1, 2, 4 ... minutes, or GitHub's own hint if later."""
    now = time.time() if now is None else now
    errors = int(_number(read_poll().get("errors"))) + 1
    retry_at = now + min(60 * 2 ** min(errors - 1, 16), BACKOFF_MAX_SECONDS)
    hint = getattr(error, "retry_at", None)
    if isinstance(hint, (int, float)) and hint > retry_at:
        retry_at = min(float(hint), now + 2 * BACKOFF_MAX_SECONDS)
    write_poll({"errors": errors, "retry_at": retry_at})
    moment = datetime.datetime.fromtimestamp(retry_at, datetime.timezone.utc)
    log(f"backing off: next check after {moment:%H:%M:%S} UTC", "warning",
        event="backoff", errors=errors, seconds=int(retry_at - now))
    return retry_at


def remember_idle(fingerprint: str | None, seconds: int) -> None:
    """Skip scans while the newest runs stay `fingerprint`, for at most `seconds`."""
    if fingerprint is None:
        return
    write_poll({"idle": fingerprint, "idle_until": time.time() + seconds})


def _on_sigterm(signum, frame) -> None:  # noqa: ANN001
    raise DeployError("deploy interrupted; rolling back")


# ------------------------------------------------------------------- deploy

def prepare(token: str, candidate: dict, current_manifest: dict, staging: Path,
            dry_run: bool) -> dict | None:
    """Download and check the candidate into staging; None when it must not be installed."""
    sha = candidate["sha"]
    extract_release(download_tarball(token, candidate["artifact"], sha), staging)
    manifest = verify_manifest(staging, sha)
    log(f"verified {len(manifest['files'])} files; no extras")
    if same_application(manifest, current_manifest):
        if not dry_run:
            record(sha, "unchanged", "application files identical to the current release")
        return None
    blockers = migration_blockers(manifest, applied_migrations())
    if blockers:
        detail = "needs a manual deploy: " + "; ".join(blockers)
        if dry_run:
            log("would hold: " + detail)
        else:
            record(sha, "held", detail,
                   {"migrations": manifest.get("migrations"), "blockers": blockers})
        return None
    return manifest


def deploy(dry_run: bool) -> int:
    current = (APP_ROOT / "current").resolve()
    current_manifest = json.loads((current / "manifest.json").read_text())
    if not isinstance(current_manifest, dict):
        raise DeployError("current release manifest is unreadable")
    current_commit = current_manifest.get("source_commit")
    if not isinstance(current_commit, str) or not SHA_RE.fullmatch(current_commit):
        raise DeployError("current release manifest has no source commit")
    if dry_run:
        log(f"current release {current.name} ({current_commit[:7]})")
        if read_inflight() is not None:
            log("dry run: a switch marker is present; the next real run checks it first")
    else:
        recovered = recover_interrupted(current, current_manifest)
        if recovered is not None:
            return recovered
    # Recovery above runs every tick; backoff and the idle check only gate GitHub.
    poll = {} if dry_run else read_poll()
    now = time.time()
    if _number(poll.get("retry_at")) > now:
        return 0
    token = TOKEN_FILE.read_text().strip()
    fingerprint = None if dry_run else runs_fingerprint(token, current_commit)
    if fingerprint is not None and poll.get("idle") == fingerprint \
            and _number(poll.get("idle_until")) > now:
        return 0
    if not dry_run:
        log(f"current release {current.name} ({current_commit[:7]})")
    if poll.get("errors"):
        log("GitHub checks work again", event="recovered", errors=poll.get("errors"))
    candidate = find_candidate(token, current_commit)
    if candidate is None:
        log("up to date")
        remember_idle(fingerprint, IDLE_RECHECK_SECONDS)
        return 0
    sha = candidate["sha"]
    outcome_file = STATE_DIR / "outcomes" / f"{sha}.json"
    if outcome_file.exists() and not dry_run:
        outcome = read_outcome(sha)
        if outcome is None:
            log(f"outcome record for {sha[:7]} is unreadable; checking the release again")
        elif outcome.get("outcome") == "held":
            if not reevaluate_held(sha, outcome):
                remember_idle(fingerprint, HELD_RECHECK_SECONDS)
                return 0
        else:
            log(f"already handled {sha[:7]}: {outcome.get('outcome')}")
            remember_idle(fingerprint, IDLE_RECHECK_SECONDS)
            return 0
    # Poll state stays until a later scan settles (idle) or fails (backoff grows).
    log(f"candidate {sha[:7]} from run {candidate['run_id']}")
    if not dry_run and not inside_window():
        now = datetime.datetime.now(QATAR).strftime("%H:%M")
        log(f"outside deploy window {DEPLOY_WINDOW} (Qatar {now}); download and switch deferred")
        return 0

    name = f"{datetime.datetime.now(datetime.timezone.utc):%Y%m%d}-main-{sha[:7]}"
    target = APP_ROOT / "releases" / name
    staging = APP_ROOT / "releases" / f".{name}.partial"
    prune_partials()
    try:
        manifest = prepare(token, candidate, current_manifest, staging, dry_run)
        if manifest is None:
            return 0
        if dry_run:
            if inside_window():
                log(f"dry run: would back up, install {name} and switch from {current.name}")
            else:
                log(f"dry run: {name} is releasable"
                    " but outside the deploy window; the switch would be deferred")
            return 0
        ensure_clean_target(target, sha, current)
        for path in [staging, *staging.rglob("*")]:
            os.chown(path, 0, 0)
            executable = path.is_dir() or path.parent == staging / "bin"
            os.chmod(path, 0o755 if executable else 0o644)
        log("taking pre-release backup")
        run([BACKUP_COMMAND])
        os.rename(staging, target)
    except VerificationError as error:
        if not dry_run:
            record(sha, "failed", str(error), {"run_id": candidate["run_id"]})
        log(f"error: {error}", "error")
        return 1
    finally:
        if staging.exists():
            shutil.rmtree(staging)

    write_inflight(sha, target.name, current.name)
    log(f"switching {current.name} -> {name}", event="switch", release=name,
        previous=current.name, ready_seconds=READY_SECONDS, stable_seconds=STABLE_SECONDS)
    started = time.monotonic()
    facts = {"release": name, "previous": current.name, "run_id": candidate["run_id"]}
    try:
        switch_to(target)
        verify_live_release(manifest, steady=True)
    except (DeployError, OSError) as error:
        log(f"rolling back to {current.name}: {error}", "warning")
        try:
            switch_to(current)
            recovered = wait_ready()
        except (DeployError, OSError):
            recovered = False
        record(sha, "failed", f"{error}; rolled back to {current.name}"
               + ("" if recovered else "; PREVIOUS RELEASE IS NOT READY"),
               {**facts, "seconds": round(time.monotonic() - started, 1)})
        settle_rollback(sha, current.name, recovered)
        return 1
    public_check(manifest)
    record(sha, "deployed", f"{name} from run {candidate['run_id']}; previous {current.name}",
           {**facts, "seconds": round(time.monotonic() - started, 1)})
    clear_inflight()
    prune({target.resolve(), current})
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dry-run", action="store_true",
                        help="download and check the newest release; changes nothing")
    arguments = parser.parse_args()
    signal.signal(signal.SIGTERM, _on_sigterm)
    if os.geteuid() != 0:
        log("must run as root")
        return 2
    STATE_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    if (STATE_DIR / "paused").exists() and not arguments.dry_run:
        log(f"paused: remove {STATE_DIR / 'paused'} to resume")
        return 0
    with open(STATE_DIR / "lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            log("another deploy is running")
            return 0
        return run_once(arguments.dry_run)


def run_once(dry_run: bool) -> int:
    """One deploy pass; an unexpected error is logged and starts the backoff."""
    try:
        return deploy(dry_run)
    except (DeployError, OSError, KeyError, ValueError) as error:
        log(f"error: {error}", "error")
        if not dry_run:
            try:
                note_error(error)
            except OSError as state_error:
                log(f"warning: backoff not recorded ({state_error})", "warning")
        return 1
    except Exception as error:  # noqa: BLE001 - last resort: back off instead of crashing
        log(f"error: unexpected {error.__class__.__name__}: {error}", "error")
        if not dry_run:
            try:
                note_error(error)
            except OSError as state_error:
                log(f"warning: backoff not recorded ({state_error})", "warning")
        return 1


if __name__ == "__main__":
    sys.exit(main())

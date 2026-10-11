#!/usr/bin/env python3
"""Pull-based production deployer for Khanect Kawave (runs on the VPS as root).

Each run (systemd timer):
1. finds the newest successful "Verify and package main" push run on main with
   a kawave-linux-<sha> artifact that is strictly ahead of the current release;
2. downloads it with a read-only GitHub token, checks the artifact digest and
   verifies every manifest hash with no extra files;
3. holds the release for a manual deploy unless every migration it embeds is
   already applied (same version and sqlx checksum) in both production ledgers,
   so automatic releases never migrate the database and can always roll back;
4. takes an encrypted backup, installs an immutable release directory, switches
   `current`, restarts only the API and checks readiness and the running binary;
5. switches back to the previous release if any of those checks fail.

No production secret leaves the VPS. Each commit's outcome is recorded under
STATE_DIR/outcomes, so a held, failed or unchanged release is not retried.
Pause with `touch STATE_DIR/paused`. See docs/operations.md#automatic-deploys.
"""

from __future__ import annotations

import argparse
import datetime
import fcntl
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

REPO = os.environ.get("KAWAVE_DEPLOY_REPO", "MohsinMMK/khanect-kawave")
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
READY_SECONDS = 120
MAX_DOWNLOAD_BYTES = 300 * 1024 * 1024
SHA_RE = re.compile(r"[0-9a-f]{40}")
RELEASE_NAME_RE = re.compile(r"\d{8}-main-[0-9a-f]{7}")
LEDGERS = {
    "business": "public._sqlx_migrations",
    "control": "kawave_control.control_schema_migrations",
}


class DeployError(Exception):
    """A check failed; the release is not installed or is rolled back."""


def log(message: str) -> None:
    print(message, flush=True)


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
            raise DeployError(f"GitHub {path.split('?')[0]} returned HTTP {error.code}") from None
        # Artifact archives redirect to a pre-signed URL; never forward the token there.
        location = error.headers.get("Location", "")
        if not location.startswith("https://"):
            raise DeployError("artifact redirect is not HTTPS") from None
        with urllib.request.urlopen(location, timeout=300) as response:
            body = _read_limited(response)
    return body if raw else json.loads(body)


def find_candidate(token: str, current_commit: str) -> dict | None:
    """Newest successful main push run with a release artifact, if ahead of current."""
    runs = github(f"/repos/{REPO}/actions/workflows/{WORKFLOW}/runs"
                  "?branch=main&event=push&status=success&per_page=20", token)["workflow_runs"]
    for run in sorted(runs, key=lambda r: r["created_at"], reverse=True):
        sha = run["head_sha"]
        if not SHA_RE.fullmatch(sha) or run.get("conclusion") != "success":
            continue
        if sha == current_commit:
            return None
        artifacts = github(f"/repos/{REPO}/actions/runs/{run['id']}/artifacts?per_page=100",
                           token)["artifacts"]
        artifact = next((a for a in artifacts
                         if a["name"] == f"kawave-linux-{sha}" and not a.get("expired")), None)
        if artifact is None:
            continue
        status = github(f"/repos/{REPO}/compare/{current_commit}...{sha}", token).get("status")
        if status != "ahead":
            log(f"newest release {sha[:7]} is {status} of the current release; nothing to do")
            return None
        return {"sha": sha, "run_id": run["id"], "artifact": artifact}
    return None


def download_tarball(token: str, artifact: dict, sha: str) -> bytes:
    archive = github(f"/repos/{REPO}/actions/artifacts/{artifact['id']}/zip", token, raw=True)
    algorithm, _, expected = (artifact.get("digest") or "").partition(":")
    if algorithm != "sha256" or hashlib.sha256(archive).hexdigest() != expected:
        raise DeployError("artifact archive digest does not match GitHub's record")
    with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
        names = bundle.namelist()
        if names != [f"kawave-linux-{sha}.tar.gz"]:
            raise DeployError(f"unexpected artifact contents: {names}")
        return bundle.read(names[0])


# ----------------------------------------------------------- release checks

def extract_release(tarball: bytes, destination: Path) -> None:
    """Extract regular files and directories only; reject links and path escapes."""
    destination.mkdir(mode=0o755)
    with tarfile.open(fileobj=io.BytesIO(tarball), mode="r:gz") as archive:
        for member in archive.getmembers():
            path = PurePosixPath(member.name)
            if member.name in (".", "./"):
                continue
            if path.is_absolute() or ".." in path.parts:
                raise DeployError(f"unsafe path in release: {member.name}")
            target = destination.joinpath(*path.parts)
            if member.isdir():
                target.mkdir(mode=0o755, parents=True, exist_ok=True)
            elif member.isfile():
                target.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
                source = archive.extractfile(member)
                assert source is not None
                with open(target, "xb") as output:
                    shutil.copyfileobj(source, output)
            else:
                raise DeployError(f"release contains a non-regular entry: {member.name}")


def verify_manifest(root: Path, commit: str) -> dict:
    manifest = json.loads((root / "manifest.json").read_text())
    if manifest.get("source_commit") != commit:
        raise DeployError(f"manifest source {manifest.get('source_commit')} is not {commit}")
    files = manifest["files"]
    for name, expected in files.items():
        if hashlib.sha256((root / name).read_bytes()).hexdigest() != expected:
            raise DeployError(f"hash mismatch: {name}")
    present = {p.relative_to(root).as_posix() for p in root.rglob("*") if not p.is_dir()}
    extra = present - set(files) - {"manifest.json"}
    if extra:
        raise DeployError(f"files not in manifest: {sorted(extra)}")
    return manifest


def migration_blockers(manifest: dict, applied: dict[str, dict[int, str]]) -> list[str]:
    """Reasons the release needs a person to deploy it (empty means safe to automate)."""
    inventory = manifest.get("migrations")
    if not isinstance(inventory, dict):
        return ["release manifest has no migration inventory"]
    reasons = []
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
    return reasons


def same_application(manifest: dict, current: dict) -> bool:
    return manifest["files"] == current["files"]


# ------------------------------------------------------------- host actions

def run(command: list[str]) -> str:
    completed = subprocess.run(command, capture_output=True, text=True)
    if completed.returncode != 0:
        raise DeployError(f"{' '.join(command[:2])} failed (exit {completed.returncode})")
    return completed.stdout


def applied_migrations() -> dict[str, dict[int, str]]:
    result = {}
    for ledger, table in LEDGERS.items():
        output = run(["docker", "exec", DB_CONTAINER, "psql", "-U", DB_USER, "-d", DB_NAME,
                      "-v", "ON_ERROR_STOP=1", "-AtF", "|", "-c",
                      f"select version, encode(checksum, 'hex') from {table} where success"])
        rows = (line.split("|") for line in output.splitlines() if line)
        result[ledger] = {int(version): checksum for version, checksum in rows}
    return result


def wait_ready() -> bool:
    for _ in range(READY_SECONDS):
        try:
            with urllib.request.urlopen(READY_URL, timeout=5) as response:
                if response.status == 200:
                    return True
        except OSError:
            pass
        time.sleep(1)
    return False


def switch_to(release: Path) -> None:
    staged = APP_ROOT / "current.next"
    if staged.is_symlink() or staged.exists():
        staged.unlink()
    staged.symlink_to(release)
    os.replace(staged, APP_ROOT / "current")
    run(["systemctl", "restart", SERVICE])


def running_api_hash() -> str:
    pid = run(["systemctl", "show", "-p", "MainPID", "--value", SERVICE]).strip()
    if not pid.isdigit() or pid == "0":
        raise DeployError("API service has no main process")
    return hashlib.sha256(Path(f"/proc/{pid}/exe").read_bytes()).hexdigest()


def public_check(manifest: dict) -> None:
    """Warn-only: the VPS may not reach its own public name."""
    try:
        with urllib.request.urlopen(PUBLIC_URL + "/", timeout=15) as response:
            served = hashlib.sha256(response.read()).hexdigest()
        state = "matches" if served == manifest["files"].get("frontend/index.html") else "DIFFERS from"
        log(f"public index {state} the release")
    except OSError as error:
        log(f"warning: public check skipped ({error.__class__.__name__})")


def prune(keep: set[Path]) -> None:
    releases = sorted((p for p in (APP_ROOT / "releases").iterdir()
                       if p.is_dir() and not p.is_symlink() and RELEASE_NAME_RE.fullmatch(p.name)),
                      key=lambda p: p.name, reverse=True)
    for old in releases[KEEP_RELEASES:]:
        if old.resolve() not in keep:
            shutil.rmtree(old)
            log(f"removed old release {old.name}")


def record(sha: str, outcome: str, detail: str) -> None:
    entry = json.dumps({"sha": sha, "outcome": outcome, "detail": detail,
                        "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")})
    (STATE_DIR / "outcomes").mkdir(mode=0o700, exist_ok=True)
    (STATE_DIR / "outcomes" / f"{sha}.json").write_text(entry + "\n")
    (STATE_DIR / "last.json").write_text(entry + "\n")
    log(f"{outcome}: {sha[:7]} {detail}")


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
            record(sha, "held", detail)
        return None
    return manifest


def deploy(dry_run: bool) -> int:
    current = (APP_ROOT / "current").resolve()
    current_manifest = json.loads((current / "manifest.json").read_text())
    log(f"current release {current.name} ({current_manifest['source_commit'][:7]})")
    token = TOKEN_FILE.read_text().strip()
    candidate = find_candidate(token, current_manifest["source_commit"])
    if candidate is None:
        log("up to date")
        return 0
    sha = candidate["sha"]
    outcome_file = STATE_DIR / "outcomes" / f"{sha}.json"
    if outcome_file.exists() and not dry_run:
        log(f"already handled {sha[:7]}: {json.loads(outcome_file.read_text())['outcome']}")
        return 0
    log(f"candidate {sha[:7]} from run {candidate['run_id']}")

    name = f"{datetime.datetime.now(datetime.timezone.utc):%Y%m%d}-main-{sha[:7]}"
    target = APP_ROOT / "releases" / name
    staging = APP_ROOT / "releases" / f".{name}.partial"
    if staging.exists():
        shutil.rmtree(staging)
    try:
        manifest = prepare(token, candidate, current_manifest, staging, dry_run)
        if manifest is None:
            return 0
        if dry_run:
            log(f"dry run: would back up, install {name} and switch from {current.name}")
            return 0
        if target.exists():
            raise DeployError(f"release directory already exists: {name}")
        for path in [staging, *staging.rglob("*")]:
            os.chown(path, 0, 0)
            executable = path.is_dir() or path.parent == staging / "bin"
            os.chmod(path, 0o755 if executable else 0o644)
        log("taking pre-release backup")
        run([BACKUP_COMMAND])
        os.rename(staging, target)
    finally:
        if staging.exists():
            shutil.rmtree(staging)

    log(f"switching {current.name} -> {name}")
    try:
        switch_to(target)
        if not wait_ready():
            raise DeployError(f"API not ready within {READY_SECONDS}s")
        if running_api_hash() != manifest["files"]["bin/khanect-api"]:
            raise DeployError("running API binary does not match the manifest")
    except (DeployError, OSError) as error:
        log(f"rolling back to {current.name}: {error}")
        try:
            switch_to(current)
            recovered = wait_ready()
        except (DeployError, OSError):
            recovered = False
        record(sha, "failed", f"{error}; rolled back to {current.name}"
               + ("" if recovered else "; PREVIOUS RELEASE IS NOT READY"))
        return 1
    public_check(manifest)
    record(sha, "deployed", f"{name} from run {candidate['run_id']}; previous {current.name}")
    prune({target.resolve(), current})
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dry-run", action="store_true",
                        help="download and check the newest release without installing it")
    arguments = parser.parse_args()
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
        try:
            return deploy(arguments.dry_run)
        except (DeployError, OSError, KeyError, ValueError) as error:
            log(f"error: {error}")
            return 1


if __name__ == "__main__":
    sys.exit(main())

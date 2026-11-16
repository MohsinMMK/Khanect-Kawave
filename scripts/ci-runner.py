#!/usr/bin/env python3
"""Self-hosted runner choice, per-runner Rust install and build cache, VPS compile limits, and
automatic cleanup.

The same commands run on the two VPS runners and on the optional Mac runners. Runner
choice and cleanup never fail a job: anything unclear picks the VPS or skips cleanup.
"""

import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
HOUR = 3_600
DAY = 24 * HOUR
MAC_LABELS = ["self-hosted", "kawave-mac"]
VPS_LABELS = ["self-hosted", "kawave-vps"]
# While the Mac is awake, jobs that need no Linux take any free runner, and the audit
# any runner with Docker and Rust (the VPS runners and the owner's Mac runner).
ANY_LABELS = ["self-hosted"]
DOCKER_LABELS = ["self-hosted", "kawave-docker"]
# The Mac runner with Docker and Rust is faster than the VPS for the integration lanes and keeps
# the VPS free for the backend checks and the release build.
MAC_DOCKER_LABELS = ["self-hosted", "kawave-mac", "kawave-docker"]
# A Rust cache is rebuilt from scratch weekly, or sooner when it outgrows its share of disk.
TARGET_MAX_AGE = 7 * DAY
TARGET_MAX_BYTES = 15 * 2**30
# Cache of a runner that stopped taking Rust jobs (renamed or removed runner).
TARGET_UNUSED_AGE = 14 * DAY
# The Linux runners are the VPS, which shares 2 CPUs and 8 GB with production and the mobitron runner.
# One rustc of the khanect_api crate needs up to about 5 GB; on 15 Nov 2026 two at once, then a third
# beside them, filled RAM and swap until production stopped answering. On the VPS cargo runs one
# rustc at a time, our own crates carry no debug info (panics still print file:line), and every
# compile step takes one machine-wide lock, so the backend checks, the integration build and the
# release build never compile at the same time.
VPS_CARGO_ENV = {"CARGO_BUILD_JOBS": "1", "CARGO_PROFILE_DEV_DEBUG": "none"}
COMPILE_LOCK = "vps-compile.lock"
SWEEP_INTERVAL = 20 * HOUR
DIAG_MAX_AGE = 14 * DAY
DOCKER_UNUSED_FOR = "168h"


def log(message):
    print(f"ci-runner: {message}", flush=True)


def cache_root(environ):
    return Path(environ.get("KAWAVE_CI_CACHE") or Path.home() / ".cache" / "kawave-ci")


def runner_slug(environ):
    slug = re.sub(r"[^A-Za-z0-9_.-]", "-", environ.get("RUNNER_NAME", "")).strip("-.")
    if not slug:
        raise ValueError("RUNNER_NAME is required")
    return slug


def read_stamp(path):
    try:
        return float(path.read_text().strip())
    except (OSError, ValueError):
        return None


def write_stamp(path, now):
    path.write_text(f"{now:.0f}\n")


def shares_machine_with_production(platform=None):
    return (sys.platform if platform is None else platform).startswith("linux")


def append_github_file(environ, key, line):
    target = environ.get(key)
    if target:
        with open(target, "a", encoding="utf-8") as output:
            output.write(line + "\n")


# Frontend runner -------------------------------------------------------------------------

def choose_frontend_runner(mac_host, status):
    """Mac labels only when the Mac's tailnet node is online right now."""
    if not mac_host:
        return VPS_LABELS, "Mac runner is not configured"
    wanted = mac_host.strip().lower()
    for peer in (status.get("Peer") or {}).values():
        names = {str(peer.get("HostName", "")).lower(), str(peer.get("DNSName", "")).split(".")[0].lower()}
        if wanted in names:
            if peer.get("Online") is True:
                return MAC_LABELS, f"{mac_host} is online"
            return VPS_LABELS, f"{mac_host} is offline"
    return VPS_LABELS, f"{mac_host} is not on the tailnet"


def tailscale_status():
    try:
        result = subprocess.run(["tailscale", "status", "--json"], capture_output=True, text=True,
                                timeout=15, check=True)
        status = json.loads(result.stdout)
        return status if isinstance(status, dict) else {}
    except (OSError, subprocess.SubprocessError, ValueError):
        return {}


def runner_outputs(frontend_labels):
    """A sleeping Mac can still look online to GitHub, so shared jobs reach it only while awake."""
    awake = frontend_labels == MAC_LABELS
    return {
        "frontend_runs_on": frontend_labels,
        "any_runs_on": ANY_LABELS if awake else VPS_LABELS,
        "docker_runs_on": DOCKER_LABELS if awake else VPS_LABELS,
        "integration_runs_on": MAC_DOCKER_LABELS if awake else VPS_LABELS,
    }


def write_runner_outputs(environ, frontend_labels):
    for key, labels in runner_outputs(frontend_labels).items():
        append_github_file(environ, "GITHUB_OUTPUT", f"{key}=" + json.dumps(labels, separators=(",", ":")))


def frontend_runner(environ):
    mac_host = environ.get("KAWAVE_MAC_RUNNER_HOST", "")
    labels, reason = choose_frontend_runner(mac_host, tailscale_status() if mac_host else {})
    log(f"frontend runs on {labels} ({reason})")
    write_runner_outputs(environ, labels)
    return labels


# Rust build cache ------------------------------------------------------------------------

def directory_bytes(path):
    total = 0
    for directory, _, files in os.walk(path):
        for name in files:
            try:
                total += os.lstat(os.path.join(directory, name)).st_blocks * 512
            except OSError:
                pass
    return total


def remove_tree(path, root):
    # Rename first so an interrupted delete never leaves a half cache that cargo would reuse.
    trash = root / f".trash-{path.name}-{time.time_ns()}"
    path.rename(trash)
    shutil.rmtree(trash, ignore_errors=True)


def prepare_rust_target(environ, now=None, platform=None):
    """Per-runner CARGO_TARGET_DIR outside the checkout, which actions/checkout cleans, and on the
    VPS the cargo limits that keep a compile's memory beside production."""
    now = time.time() if now is None else now
    root = cache_root(environ)
    root.mkdir(parents=True, exist_ok=True)
    target = root / f"cargo-target-{runner_slug(environ)}"
    created = target / ".kawave-created"
    reason = None
    if target.exists():
        age = None if read_stamp(created) is None else now - read_stamp(created)
        if age is None:
            reason = "it has no creation stamp"
        elif age > TARGET_MAX_AGE:
            reason = "it is over 7 days old"
        else:
            size = directory_bytes(target)
            if size > TARGET_MAX_BYTES:
                reason = f"it holds {size / 2**30:.1f} GiB"
        if reason:
            remove_tree(target, root)
    target.mkdir(parents=True, exist_ok=True)
    if read_stamp(created) is None:
        write_stamp(created, now)
    write_stamp(target / ".kawave-last-used", now)
    log(f"Rust build cache {target}" + (f" (started fresh: {reason})" if reason else ""))
    append_github_file(environ, "GITHUB_ENV", f"CARGO_TARGET_DIR={target}")
    if shares_machine_with_production(platform):
        log("VPS limits: " + ", ".join(f"{key}={value}" for key, value in VPS_CARGO_ENV.items()))
        for key, value in VPS_CARGO_ENV.items():
            append_github_file(environ, "GITHUB_ENV", f"{key}={value}")
    return target, reason


# Compile lock ----------------------------------------------------------------------------

def run_compile(environ, command, platform=None):
    """Run a compile step; on the VPS only once no other job there is compiling."""
    if not shares_machine_with_production(platform):
        return subprocess.run(command, check=False).returncode
    root = cache_root(environ)
    root.mkdir(parents=True, exist_ok=True)
    holder = f"{environ.get('RUNNER_NAME', '?')} {environ.get('GITHUB_JOB', '?')} run {environ.get('GITHUB_RUN_ID', '?')}"
    with open(root / COMPILE_LOCK, "a+", encoding="utf-8") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            lock.seek(0)
            log(f"waiting for the compile on this machine to finish ({lock.read().strip() or 'unknown job'})")
            started = time.monotonic()
            fcntl.flock(lock, fcntl.LOCK_EX)
            log(f"compile lock taken after {time.monotonic() - started:.0f}s")
        lock.truncate(0)
        lock.write(holder + "\n")
        lock.flush()
        # The lock is released when this process exits, including when the job is cancelled.
        return subprocess.run(command, check=False).returncode


# Rust install ----------------------------------------------------------------------------

def prepare_rust_home(environ, now=None):
    """Per-runner CARGO_HOME and RUSTUP_HOME. Runners on one machine used to share ~/.cargo, so one
    job's toolchain step could replace the cargo another job was running ("Text file busy")."""
    now = time.time() if now is None else now
    root = cache_root(environ)
    home = root / f"rust-home-{runner_slug(environ)}"
    cargo_home, rustup_home = home / "cargo", home / "rustup"
    bin_dir = cargo_home / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    rustup_home.mkdir(parents=True, exist_ok=True)
    source = None
    if not (bin_dir / "rustup").is_file():
        # Bootstrap from the machine's rustup without the network: a private copy run as rustup-init
        # installs rustup and its proxies here. Without one, dtolnay/rust-toolchain installs it.
        source = shutil.which("rustup", path=environ.get("PATH"))
        if source:
            init = bin_dir / "rustup-init"
            shutil.copy2(os.path.realpath(source), init)
            try:
                subprocess.run([str(init), "-y", "--no-modify-path", "--default-toolchain", "none"],
                               env=dict(environ, CARGO_HOME=str(cargo_home), RUSTUP_HOME=str(rustup_home),
                                        RUSTUP_INIT_SKIP_PATH_CHECK="yes"),
                               capture_output=True, text=True, timeout=300, check=True)
            except (OSError, subprocess.SubprocessError):
                shutil.rmtree(bin_dir, ignore_errors=True)  # retried by the next job
                raise
            finally:
                init.unlink(missing_ok=True)
    write_stamp(home / ".kawave-last-used", now)
    log(f"Rust install {home}" + (f" (rustup copied from {source})" if source else ""))
    append_github_file(environ, "GITHUB_ENV", f"CARGO_HOME={cargo_home}")
    append_github_file(environ, "GITHUB_ENV", f"RUSTUP_HOME={rustup_home}")
    append_github_file(environ, "GITHUB_PATH", str(bin_dir))
    return home


# Cleanup ---------------------------------------------------------------------------------

def running_jobs():
    """Runner.Worker processes of this user: one per job running on this machine."""
    try:
        output = subprocess.run(["ps", "-A", "-o", "uid=,command="], capture_output=True, text=True,
                                timeout=15, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    uid = str(os.getuid())
    return sum(1 for line in output.splitlines()
               if line.split(None, 1)[0:1] == [uid] and "Runner.Worker" in line)


def remove_old_files(directory, max_age, now):
    removed = 0
    if directory.is_dir():
        for path in directory.iterdir():
            try:
                if path.is_file() and now - path.stat().st_mtime > max_age:
                    path.unlink()
                    removed += 1
            except OSError:
                pass
    return removed


def prune_node_versions(tool_cache, keep):
    removed = []
    node = tool_cache / "node"
    if keep and node.is_dir():
        for version in node.iterdir():
            if version.is_dir() and re.fullmatch(r"\d+\.\d+\.\d+", version.name) and version.name != keep:
                shutil.rmtree(version, ignore_errors=True)
                removed.append(version.name)
    return removed


def remove_unused_caches(root, slug, now):
    """Build caches and Rust installs of runners that stopped taking Rust jobs."""
    current = {root / f"cargo-target-{slug}", root / f"rust-home-{slug}"}
    removed = []
    if root.is_dir():
        for path in root.iterdir():
            if path.name.startswith(".trash-"):
                shutil.rmtree(path, ignore_errors=True)
                removed.append(path.name)
            elif path.name.startswith(("cargo-target-", "rust-home-")) and path not in current:
                last_used = read_stamp(path / ".kawave-last-used")
                if last_used is None or now - last_used > TARGET_UNUSED_AGE:
                    remove_tree(path, root)
                    removed.append(path.name)
    return removed


def run_quietly(command, timeout=600):
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
        lines = (result.stdout + result.stderr).strip().splitlines()
        return f"exit {result.returncode}" + (f", {lines[-1]}" if lines else "")
    except (OSError, subprocess.SubprocessError) as error:
        return f"skipped ({error.__class__.__name__})"


def sweep(environ, now=None):
    """At most once per runner per SWEEP_INTERVAL. Machine-wide items only when no other job runs."""
    now = time.time() if now is None else now
    root = cache_root(environ)
    root.mkdir(parents=True, exist_ok=True)
    slug = runner_slug(environ)
    stamp = root / f"sweep-{slug}"
    last = read_stamp(stamp)
    if last is not None and now - last < SWEEP_INTERVAL:
        log("cleanup ran within the last 20 hours")
        return False
    # Runner-owned items: only this runner uses them.
    temp = environ.get("RUNNER_TEMP")
    if temp:
        removed = remove_old_files(Path(temp).parents[1] / "_diag", DIAG_MAX_AGE, now)
        log(f"removed {removed} runner diagnostic logs older than 14 days")
    tool_cache = environ.get("RUNNER_TOOL_CACHE")
    if tool_cache:
        try:
            keep = (ROOT / "frontend/.node-version").read_text().strip()
        except OSError:
            keep = ""
        log(f"removed Node versions other than {keep or 'none'}: {prune_node_versions(Path(tool_cache), keep) or 'none'}")
    jobs = running_jobs()
    if jobs != 1:
        log(f"machine-wide cleanup postponed: {jobs if jobs is not None else 'unknown'} jobs running here")
        return False
    log(f"removed Rust caches unused for 14 days: {remove_unused_caches(root, slug, now) or 'none'}")
    if environ.get("KAWAVE_CI_PERSONAL_ACCOUNT") == "1":
        # A runner under the owner's own account shares their pnpm store and Docker Desktop.
        log("pnpm store and Docker left alone on a personal account")
        write_stamp(stamp, now)
        return True
    if shutil.which("pnpm"):
        log(f"pnpm store prune: {run_quietly(['pnpm', 'store', 'prune'])}")
    if environ.get("DOCKER_HOST") and shutil.which("docker"):
        for command in (["docker", "container", "prune", "-f", "--filter", "until=24h"],
                        ["docker", "image", "prune", "-f"],  # untagged only; tagged images stay pulled
                        ["docker", "volume", "prune", "-f"],
                        ["docker", "builder", "prune", "-af", "--filter", f"until={DOCKER_UNUSED_FOR}"]):
            log(f"{' '.join(command[:3])}: {run_quietly(command)}")
    write_stamp(stamp, now)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["frontend-runner", "rust-home", "rust-target", "compile", "sweep"])
    parser.add_argument("compile_command", nargs=argparse.REMAINDER,
                        help="compile: the command to run under the VPS compile lock, after --")
    args = parser.parse_args()
    environ = dict(os.environ)
    compile_command = args.compile_command[1:] if args.compile_command[:1] == ["--"] else args.compile_command
    if (args.command == "compile") != bool(compile_command):
        parser.error("compile takes a command after --, and only compile does")
    if args.command == "compile":
        return run_compile(environ, compile_command)
    if args.command == "frontend-runner":
        try:
            frontend_runner(environ)
        except Exception as error:  # An unclear Mac state always falls back to the VPS.
            log(f"frontend stays on the VPS after {error.__class__.__name__}: {error}")
            write_runner_outputs(environ, VPS_LABELS)
    elif args.command == "rust-home":
        try:
            prepare_rust_home(environ)
        except (OSError, ValueError, subprocess.SubprocessError) as error:  # Falls back to ~/.cargo.
            log(f"own Rust install unavailable ({error.__class__.__name__}: {error}); using the shared one")
    elif args.command == "rust-target":
        try:
            prepare_rust_target(environ)
        except (OSError, ValueError) as error:  # Without the cache cargo builds in the checkout.
            log(f"Rust build cache unavailable ({error.__class__.__name__}: {error}); building from scratch")
    else:
        try:
            sweep(environ)
        except Exception as error:  # Cleanup must never fail a job.
            log(f"cleanup skipped after {error.__class__.__name__}: {error}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

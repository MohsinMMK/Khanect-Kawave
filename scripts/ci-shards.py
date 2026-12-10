#!/usr/bin/env python3
"""Validate exhaustive ignored-test partitions and run exact tests in parallel lanes.

Each lane owns one PostgreSQL container and runs one exact test process at a time; the test
fixture gives every test its own database cloned from a migrated template in that container.
"""

import argparse
from collections import deque
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import struct
import subprocess
import sys
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "scripts/ci-integration-shards.json"
POSTGRES_IMAGE = "postgres:18.6"
# Must match OWNED_TEST_POSTGRES_PREFIX in backend/src/test_support.rs.
OWNED_PREFIX = "khanect-live-test-pg-"
# Ports the developer database, isolated runtimes and services use; never hand them to a lane.
RESERVED_PORTS = {5173, 5432, 5433, 8080, 55200, 55201, 55220, 55432}
SSL_REQUEST = struct.pack("!ii", 8, 80877103)
LANE_READY_SECONDS = 60
PASSED = re.compile(r"test result: ok\. 1 passed; 0 failed; 0 ignored;")


def inventory(binary, require_nonempty=True):
    output = subprocess.check_output([str(binary), "--ignored", "--list"], text=True)
    names = [line[:-6] for line in output.splitlines() if line.endswith(": test")]
    if (require_nonempty and not names) or len(names) != len(set(names)):
        raise ValueError("empty or duplicate compiled ignored-test inventory")
    return sorted(names)


def validate_manifest(manifest, names):
    if manifest.get("version") != 1 or not manifest.get("shards"):
        raise ValueError("invalid shard manifest")
    indices = [shard["index"] for shard in manifest["shards"]]
    if indices != list(range(len(indices))):
        raise ValueError("shard indices must be consecutive and unique")
    tests = [test["name"] for shard in manifest["shards"] for test in shard["tests"]]
    if len(tests) != len(set(tests)):
        raise ValueError("an integration test is assigned more than once")
    if set(tests) != set(names):
        raise ValueError(f"manifest coverage differs: missing={sorted(set(names)-set(tests))}, "
                         f"obsolete={sorted(set(tests)-set(names))}")
    for shard in manifest["shards"]:
        if not shard["tests"] or any(type(test["estimated_seconds"]) not in (int, float)
                                    or test["estimated_seconds"] <= 0 for test in shard["tests"]):
            raise ValueError("each shard needs tests with positive timing estimates")
    return tests


def validate_selection(plan, manifest, names):
    validate_manifest(manifest, names)
    if plan.get("version") != 1 or not plan.get("integration"):
        raise ValueError("integration runner requires an integration plan")
    selected = plan["integration_tests"]
    if not selected or len(selected) != len(set(selected)) or not set(selected) <= set(names):
        raise ValueError("invalid selected integration inventory")
    if plan.get("full") and set(selected) != set(names):
        raise ValueError("full gate must select every integration test")


def check_target_inventory(binaries):
    libraries = [binary for kinds, binary in binaries if "lib" in kinds]
    if len(libraries) != 1:
        raise ValueError("expected exactly one compiled library test executable")
    primary = libraries[0]
    names = inventory(primary)
    for kinds, binary in binaries:
        if binary != primary and inventory(binary, require_nonempty=False):
            raise ValueError("ignored tests outside the library require explicit shard support: " + str(binary))
    return primary, names


def compiled_test_binaries(library_only=False):
    """Compile the tests; every target's, or with library_only just the library's own test executable."""
    result = subprocess.run(
        ["cargo", "test", "--locked", "--manifest-path", str(ROOT / "backend/Cargo.toml"),
         *(["--lib"] if library_only else []), "--no-run", "--message-format=json"],
        check=True, stdout=subprocess.PIPE, text=True,
    )
    binaries = []
    for line in result.stdout.splitlines():
        message = json.loads(line)
        if message.get("reason") == "compiler-artifact" and message.get("profile", {}).get("test"):
            if message.get("executable"):
                binaries.append((message["target"]["kind"], Path(message["executable"])))
    return binaries


def validated_library(library_only=False):
    """The library's test executable and its ignored tests, all of them assigned to one shard."""
    primary, names = check_target_inventory(compiled_test_binaries(library_only))
    if not library_only:
        check_doctests()
    manifest = json.loads(MANIFEST.read_text())
    validate_manifest(manifest, names)
    print(f"Validated {len(names)} ignored tests, assigned exactly once across {len(manifest['shards'])} shards.")
    return primary, names


def check_doctests():
    """Preserve fail-closed coverage for ignored doctests as well as bin/test targets."""
    docs = subprocess.check_output(
        ["cargo", "test", "--locked", "--manifest-path", str(ROOT / "backend/Cargo.toml"),
         "--doc", "--", "--ignored", "--list"], text=True,
    )
    if any(line.endswith(": test") for line in docs.splitlines()):
        raise ValueError("ignored doctests require explicit shard support")


def prepare(destination, library_only=False):
    """Compile, validate and copy the library's test executable. library_only skips the bin, test and
    doctest targets: CI's shards use it because the backend job checks those with `check-inventory`."""
    primary, names = validated_library(library_only)
    destination.mkdir(parents=True, exist_ok=False)
    binary = destination / "khanect-api-tests"
    shutil.copy2(primary, binary)
    metadata = {
        "source_commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
        "binary_sha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
        "inventory": names,
    }
    (destination / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n")


def load_artifact(directory):
    metadata = json.loads((directory / "metadata.json").read_text())
    binary = directory / "khanect-api-tests"
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if metadata["source_commit"] != commit:
        raise ValueError("compiled tests are from a different source commit")
    if hashlib.sha256(binary.read_bytes()).hexdigest() != metadata["binary_sha256"]:
        raise ValueError("compiled test checksum differs")
    binary.chmod(0o700)  # upload/download artifacts do not preserve executable permissions.
    names = inventory(binary)
    if names != metadata["inventory"]:
        raise ValueError("compiled inventory differs from artifact metadata")
    return binary, names


def selected_tests(plan, manifest, shard=None):
    """Every selected test once, longest first, so the slowest never start last. With `shard`, only
    that shard's; a narrow plan can leave a shard empty, a full plan never can."""
    shards = manifest["shards"]
    if shard is not None:
        if not 0 <= shard < len(shards):
            raise ValueError(f"shard {shard} is not one of the manifest's {len(shards)}")
        shards = [shards[shard]]
    selected = set(plan["integration_tests"])
    tests = [test for entry in shards for test in entry["tests"] if test["name"] in selected]
    if not tests and (shard is None or plan.get("full")):
        raise ValueError("the plan selects no integration tests")
    return [test["name"] for test in sorted(tests, key=lambda test: (-test["estimated_seconds"], test["name"]))]


def default_lanes():
    """About one lane per three CPUs, two to four: tests also use CPU outside PostgreSQL, but
    mostly wait on it, so even the 2-CPU VPS keeps two lanes busy (as its two shards did)."""
    return max(2, min(4, (os.cpu_count() or 1) // 3))


def append_step_summary(text, environ=os.environ):
    """Add markdown to the GitHub job summary. Best effort: a missing or unwritable summary file
    never changes the outcome of the run."""
    path = environ.get("GITHUB_STEP_SUMMARY")
    if not path:
        return
    try:
        with open(path, "a", encoding="utf-8") as summary:
            summary.write(text)
    except OSError as error:
        print(f"Could not write the job summary: {error}", file=sys.stderr, flush=True)


def lane_summary(lanes, tests, failed, seconds, timings):
    """Markdown: lane count, total time, result and the ten slowest tests."""
    slowest = sorted(timings.items(), key=lambda item: (-item[1], item[0]))[:10]
    lines = ["### Integration lanes", "",
             f"- Lanes: {lanes}", f"- Tests run: {len(timings)} of {len(tests)}",
             f"- Failed: {len(failed)}", f"- Total time: {seconds:.0f}s", "",
             "| Slowest tests | Seconds |", "| --- | ---: |"]
    lines += [f"| `{name}` | {value} |" for name, value in slowest]
    return "\n".join(lines) + "\n"


def docker(arguments, timeout=60):
    return subprocess.run(["docker", *arguments], text=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=timeout)


def remove_container(name):
    if not name.startswith(OWNED_PREFIX):
        raise ValueError(f"refusing to remove a container this run does not own: {name}")
    for _ in range(3):
        try:
            if docker(["rm", "-f", "-v", name], timeout=30).returncode == 0:
                return
        except subprocess.TimeoutExpired:
            pass
    print(f"Could not remove lane container {name}", file=sys.stderr, flush=True)


LANE_CONTAINER = re.compile(rf"^{re.escape(OWNED_PREFIX)}lane\d+-(\d+)-\d+$")


def process_alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def remove_orphaned_lane_containers():
    """A cancelled job can kill run-lanes before its cleanup runs. Lane names carry the owning
    process ID, so remove only lanes whose owner is gone; a concurrent run's lanes stay."""
    try:
        listed = docker(["ps", "-a", "--filter", f"name={OWNED_PREFIX}lane",
                         "--format", "{{.Names}}"], timeout=30)
    except subprocess.TimeoutExpired:
        return
    if listed.returncode != 0:
        return
    for name in listed.stdout.split():
        match = LANE_CONTAINER.match(name)
        if match and not process_alive(int(match.group(1))):
            print(f"Removing lane container {name} left by an ended run", flush=True)
            remove_container(name)


def published_port(output):
    ports = {int(match) for match in re.findall(r"127\.0\.0\.1:(\d+)", output)}
    if len(ports) != 1:
        raise ValueError(f"unexpected published port: {output!r}")
    return ports.pop()


def postgres_answers(port, timeout=0.5):
    """PostgreSQL answers an SSLRequest with one byte, through Docker's port proxy too."""
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=timeout) as connection:
            connection.settimeout(timeout)
            connection.sendall(SSL_REQUEST)
            return connection.recv(1) in (b"N", b"S")
    except OSError:
        return False


def wait_until_ready(name, port):
    deadline = time.monotonic() + LANE_READY_SECONDS
    while time.monotonic() < deadline:
        # Over TCP inside the container: the image's first-start server listens on a socket only.
        try:
            inside = docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "khanect",
                             "-d", "khanect"], timeout=10).returncode == 0
        except subprocess.TimeoutExpired:
            inside = False
        if inside and postgres_answers(port):
            return True
        time.sleep(0.25)
    return False


def start_lane_postgres(index, owned):
    """One disposable PostgreSQL per lane on a free loopback port. Durability is off: it is thrown away."""
    last_error = "no attempt"
    for attempt in range(1, 6):
        name = f"{OWNED_PREFIX}lane{index}-{os.getpid()}-{time.time_ns()}"
        owned.add(name)
        started = docker(["run", "-d", "--name", name, "--shm-size=128m",
                          "-e", "POSTGRES_USER=khanect", "-e", "POSTGRES_PASSWORD=khanect",
                          "-e", "POSTGRES_DB=khanect", "-p", "127.0.0.1::5432", POSTGRES_IMAGE,
                          "-c", "fsync=off", "-c", "synchronous_commit=off",
                          "-c", "full_page_writes=off"], timeout=120)
        if started.returncode == 0:
            port_output = docker(["port", name, "5432/tcp"], timeout=30)
            try:
                port = published_port(port_output.stdout)
            except ValueError as error:
                last_error = str(error)
            else:
                if port in RESERVED_PORTS:
                    last_error = f"Docker published reserved port {port}"
                elif wait_until_ready(name, port):
                    return name, port
                else:
                    last_error = f"{name} never accepted connections on port {port}"
        else:
            last_error = started.stderr.strip()
        remove_container(name)
        owned.discard(name)
        print(f"Lane {index} PostgreSQL attempt {attempt} failed: {last_error}", flush=True)
    raise ValueError(f"lane {index} PostgreSQL did not start: {last_error}")


class LaneRun:
    """Shared queue, output and cancellation for the lane threads."""

    def __init__(self, binary, tests, lanes):
        self.binary = binary
        self.queue = deque(tests)
        self.total = len(tests)
        self.lanes = lanes
        self.lock = threading.Lock()
        self.cancelled = threading.Event()
        self.processes = set()
        self.owned = set()
        self.failures = []
        self.timings = {}
        self.grouped = os.environ.get("GITHUB_ACTIONS") == "true"

    def next_test(self):
        with self.lock:
            return None if self.cancelled.is_set() or not self.queue else self.queue.popleft()

    def report(self, lane, name, seconds, passed, output):
        with self.lock:
            self.timings[name] = round(seconds, 1)
            if not passed:
                self.failures.append(name)
            status = "ok" if passed else "FAILED"
            heading = f"[{len(self.timings)}/{self.total}] lane {lane}: {name} {status} in {seconds:.1f}s"
            if self.grouped:
                print(f"::group::{heading}\n{output}::endgroup::", flush=True)
                if not passed:
                    print(f"::error title=Integration test failed::{name}", flush=True)
            elif passed:
                # Locally, one line per passing test; a failure keeps its whole output.
                print(heading, flush=True)
            else:
                print(f"{heading}\n{output}", end="" if output.endswith("\n") else "\n", flush=True)

    def run_lane(self, lane):
        name, port = start_lane_postgres(lane, self.owned)
        environment = dict(os.environ, KHANECT_TEST_POSTGRES_CONTAINER=name,
                           KHANECT_TEST_POSTGRES_PORT=str(port))
        while (test := self.next_test()) is not None:
            started = time.monotonic()
            process = subprocess.Popen(
                [str(self.binary), "--ignored", "--exact", test, "--test-threads=1"],
                cwd=ROOT / "backend", env=environment, text=True,
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            )
            with self.lock:
                self.processes.add(process)
            output, _ = process.communicate()
            with self.lock:
                self.processes.discard(process)
            if self.cancelled.is_set():
                return
            passed = process.returncode == 0 and PASSED.search(output) is not None
            self.report(lane, test, time.monotonic() - started, passed, output)

    def cancel(self):
        self.cancelled.set()
        with self.lock:
            for process in self.processes:
                process.kill()

    def remove_containers(self):
        for name in sorted(self.owned):
            remove_container(name)


def run_lanes(directory, plan, lanes=None, timings_path=None, shard=None):
    binary, names = load_artifact(directory)
    manifest = json.loads(MANIFEST.read_text())
    validate_selection(plan, manifest, names)
    tests = selected_tests(plan, manifest, shard)
    if not tests:
        print(f"The plan selects no tests in shard {shard}; nothing to run.", flush=True)
        append_step_summary(f"### Integration lanes\n\n- Shard {shard}: the plan selects none of its tests\n")
        return
    lanes = max(1, min(lanes or default_lanes(), len(tests)))
    remove_orphaned_lane_containers()
    run = LaneRun(binary, tests, lanes)
    print(f"{len(tests)} exact tests in {lanes} lanes, one PostgreSQL container per lane.", flush=True)

    def interrupted(signum, _frame):
        raise KeyboardInterrupt(f"signal {signum}")

    previous = signal.signal(signal.SIGTERM, interrupted)
    started = time.monotonic()
    try:
        with ThreadPoolExecutor(max_workers=lanes, thread_name_prefix="lane") as pool:
            futures = [pool.submit(run.run_lane, lane) for lane in range(lanes)]
            try:
                for future in futures:
                    while True:
                        try:
                            future.result(timeout=1)
                            break
                        except FutureTimeout:
                            continue
            except BaseException:
                run.cancel()
                raise
    finally:
        run.cancel()
        run.remove_containers()
        signal.signal(signal.SIGTERM, previous)
    if timings_path:
        Path(timings_path).write_text(json.dumps(run.timings, indent=2, sort_keys=True) + "\n")
    elapsed = time.monotonic() - started
    slowest = sorted(run.timings.items(), key=lambda item: -item[1])[:5]
    print(f"Ran {len(run.timings)} tests in {elapsed:.0f}s; slowest: "
          + ", ".join(f"{name} {seconds}s" for name, seconds in slowest), flush=True)
    append_step_summary(lane_summary(lanes, tests, run.failures, elapsed, run.timings))
    if run.failures:
        raise ValueError("exact tests did not pass once: " + ", ".join(sorted(run.failures)))
    if len(run.timings) != len(tests):
        raise ValueError(f"only {len(run.timings)} of {len(tests)} selected tests ran")
    print(f"All {len(tests)} selected integration tests passed.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser("prepare")
    build.add_argument("--artifact-dir", type=Path, required=True)
    build.add_argument("--library-only", action="store_true",
                       help="compile only the library's tests (check-inventory covers the other targets)")
    commands.add_parser("check-inventory", help="validate every target's ignored tests without running any")
    run = commands.add_parser("run-lanes")
    run.add_argument("--artifact-dir", type=Path, required=True)
    run.add_argument("--plan-json", default=os.environ.get("CI_PLAN_JSON"))
    run.add_argument("--lanes", type=int, default=int(os.environ.get("KAWAVE_INTEGRATION_LANES") or 0),
                     help="parallel lanes (default: a third of the CPUs, two to four)")
    run.add_argument("--shard", type=int, help="run only this manifest shard (default: every shard)")
    run.add_argument("--timings", type=Path, help="write each test's seconds as JSON")
    args = parser.parse_args()
    try:
        if args.command == "prepare":
            prepare(args.artifact_dir, args.library_only)
        elif args.command == "check-inventory":
            validated_library()
        else:
            run_lanes(args.artifact_dir, json.loads(args.plan_json), args.lanes, args.timings, args.shard)
    except (ValueError, KeyError, TypeError, subprocess.CalledProcessError) as error:
        print(f"Integration validation rejected: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

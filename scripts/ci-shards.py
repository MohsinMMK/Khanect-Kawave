#!/usr/bin/env python3
"""Validate exhaustive ignored-test partitions and run exact tests serially."""

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "scripts/ci-integration-shards.json"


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
    expected = [{"shard": shard["index"]} for shard in manifest["shards"]
                if any(test["name"] in selected for test in shard["tests"])]
    if plan["matrix"] != {"include": expected}:
        raise ValueError("matrix must include every selected shard exactly once")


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


def prepare(destination):
    result = subprocess.run(
        ["cargo", "test", "--locked", "--manifest-path", str(ROOT / "backend/Cargo.toml"),
         "--no-run", "--message-format=json"],
        check=True, stdout=subprocess.PIPE, text=True,
    )
    binaries = []
    for line in result.stdout.splitlines():
        message = json.loads(line)
        if message.get("reason") == "compiler-artifact" and message.get("profile", {}).get("test"):
            if message.get("executable"):
                binaries.append((message["target"]["kind"], Path(message["executable"])))
    primary, names = check_target_inventory(binaries)
    # Preserve fail-closed coverage for ignored doctests as well as bin/test targets.
    docs = subprocess.check_output(
        ["cargo", "test", "--locked", "--manifest-path", str(ROOT / "backend/Cargo.toml"),
         "--doc", "--", "--ignored", "--list"], text=True,
    )
    if any(line.endswith(": test") for line in docs.splitlines()):
        raise ValueError("ignored doctests require explicit shard support")
    manifest = json.loads(MANIFEST.read_text())
    validate_manifest(manifest, names)
    destination.mkdir(parents=True, exist_ok=False)
    binary = destination / "khanect-api-tests"
    shutil.copy2(primary, binary)
    metadata = {
        "source_commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
        "binary_sha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
        "inventory": names,
    }
    (destination / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n")
    print(f"Validated {len(names)} ignored tests, assigned exactly once across {len(manifest['shards'])} shards.")


def prepare_once(destination):
    """Prepare under a lock: shards on one machine compile once, never into each other's folder."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    with open(destination.parent / f"{destination.name}.lock", "w", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if (destination / "metadata.json").is_file():
            print("Another shard on this machine already compiled the tests; reusing them.")
            return
        shutil.rmtree(destination, ignore_errors=True)
        prepare(destination)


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


def run_shard(directory, shard_index, plan):
    binary, names = load_artifact(directory)
    manifest = json.loads(MANIFEST.read_text())
    validate_selection(plan, manifest, names)
    shards = manifest["shards"]
    if shard_index < 0 or shard_index >= len(shards):
        raise ValueError("invalid shard index")
    selected = set(plan["integration_tests"])
    tests = [test["name"] for test in shards[shard_index]["tests"] if test["name"] in selected]
    if not tests:
        raise ValueError("selected shard has no tests")
    print(f"Shard {shard_index}: {len(tests)} exact tests, serial execution.", flush=True)
    for name in tests:
        result = subprocess.run(
            [str(binary), "--ignored", "--exact", name, "--test-threads=1"],
            cwd=ROOT / "backend", text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        )
        print(result.stdout, end="", flush=True)
        if result.returncode or not re.search(r"test result: ok\. 1 passed; 0 failed; 0 ignored;", result.stdout):
            raise ValueError(f"exact test did not pass once: {name}")
    print(f"Shard {shard_index} passed all {len(tests)} assigned tests.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser("prepare")
    build.add_argument("--artifact-dir", type=Path, required=True)
    build_once = commands.add_parser("prepare-once")
    build_once.add_argument("--artifact-dir", type=Path, required=True)
    run = commands.add_parser("run")
    run.add_argument("--artifact-dir", type=Path, required=True)
    run.add_argument("--shard", type=int, required=True)
    run.add_argument("--plan-json", default=os.environ.get("CI_PLAN_JSON"))
    args = parser.parse_args()
    try:
        if args.command == "prepare":
            prepare(args.artifact_dir)
        elif args.command == "prepare-once":
            prepare_once(args.artifact_dir)
        else:
            run_shard(args.artifact_dir, args.shard, json.loads(args.plan_json))
    except (ValueError, KeyError, TypeError, subprocess.CalledProcessError) as error:
        print(f"Integration validation rejected: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

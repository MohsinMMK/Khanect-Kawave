#!/usr/bin/env python3
"""Package only compiled application assets, with their source and file hashes."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile


def migration_inventory(repository: Path) -> dict[str, list[dict[str, object]]]:
    """List embedded migrations with their sqlx checksums (SHA-384 of the file).

    The VPS auto-deployer compares these with the production ledgers and only
    installs releases whose migrations are all already applied.
    """
    inventory: dict[str, list[dict[str, object]]] = {}
    for ledger, folder in (("business", "migrations"), ("control", "control_migrations")):
        files = sorted((repository / "backend" / folder).glob("*.sql"))
        if not files:
            raise FileNotFoundError(f"No migrations found in backend/{folder}")
        inventory[ledger] = [
            {"version": int(path.name.split("_", 1)[0]), "name": path.name,
             "sha384": hashlib.sha384(path.read_bytes()).hexdigest()}
            for path in files
        ]
    return inventory


def release_binaries(repository: Path) -> Path:
    """Cargo's release folder; CI keeps its build cache outside the checkout."""
    target = os.environ.get("CARGO_TARGET_DIR")
    return (Path(target) if target else repository / "backend" / "target") / "release"


BINARIES = ["khanect-api", "khanect-bootstrap", "khanect-migrate-business",
            "khanect-shop-access", "khanect-console"]


def head_commit(repository: Path) -> str:
    return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=repository, text=True).strip()


def checked_binaries(compiled: Path) -> None:
    for binary in BINARIES:
        if not (compiled / binary).is_file():
            raise FileNotFoundError(f"Build the release binary first: {binary}")
        if (compiled / binary).is_symlink():
            raise ValueError(f"Release binary must not be a symlink: {binary}")


def stage_binaries(repository: Path, handoff: Path) -> None:
    """Copy the compiled release binaries out of the build cache for a later packaging job.

    The compile job runs alongside the checks; packaging waits for them. CI moves the staged
    folder between the two runners as a GitHub artifact, with the commit and checksums that
    packaging verifies.
    """
    compiled = release_binaries(repository)
    checked_binaries(compiled)
    if handoff.exists():
        raise FileExistsError(f"Release handoff already exists: {handoff}")
    (handoff / "release").mkdir(parents=True)
    checksums = {}
    for binary in BINARIES:
        shutil.copy2(compiled / binary, handoff / "release" / binary)
        checksums[binary] = hashlib.sha256((handoff / "release" / binary).read_bytes()).hexdigest()
    (handoff / "metadata.json").write_text(json.dumps(
        {"source_commit": head_commit(repository), "binaries": checksums}, indent=2) + "\n",
        encoding="utf-8")
    print(f"Staged {len(BINARIES)} release binaries in {handoff}")


def staged_binaries(repository: Path, handoff: Path) -> Path:
    """The handed-over release folder, only when it matches this commit byte for byte."""
    metadata = json.loads((handoff / "metadata.json").read_text(encoding="utf-8"))
    if metadata.get("source_commit") != head_commit(repository):
        raise ValueError("Staged release binaries are from a different source commit")
    compiled = handoff / "release"
    checked_binaries(compiled)
    if sorted(metadata.get("binaries", {})) != sorted(BINARIES):
        raise ValueError("Staged release binaries do not match the release inventory")
    for binary, expected in metadata["binaries"].items():
        if hashlib.sha256((compiled / binary).read_bytes()).hexdigest() != expected:
            raise ValueError(f"Staged release binary checksum differs: {binary}")
    return compiled


def package_release(repository: Path, destination: Path, compiled: "Path | None" = None) -> None:
    source_commit = head_commit(repository)
    if destination.exists():
        raise FileExistsError(f"Release destination already exists: {destination}")
    frontend = repository / "frontend" / "dist"
    if not (frontend / "index.html").is_file():
        raise FileNotFoundError("Build the frontend before packaging a release")
    if frontend.is_symlink() or any(path.is_symlink() for path in frontend.rglob("*")):
        raise ValueError("Frontend release assets must not be symlinks")
    migrations = migration_inventory(repository)
    compiled = compiled or release_binaries(repository)
    checked_binaries(compiled)
    with tempfile.TemporaryDirectory(prefix="kawave-release-") as temporary:
        staging = Path(temporary)
        shutil.copytree(frontend, staging / "frontend")
        (staging / "bin").mkdir()
        for binary in BINARIES:
            shutil.copy2(compiled / binary, staging / "bin" / binary)
        files: dict[str, str] = {}
        for path in sorted(staging.rglob("*")):
            if path.is_symlink():
                raise ValueError(f"Release assets must not be symlinks: {path.name}")
            if path.is_file():
                files[path.relative_to(staging).as_posix()] = hashlib.sha256(
                    path.read_bytes()
                ).hexdigest()
        (staging / "manifest.json").write_text(
            json.dumps({"source_commit": source_commit, "files": files,
                        "migrations": migrations}, indent=2)
            + "\n", encoding="utf-8"
        )
        # Modes are set here, not inherited: a GitHub artifact round trip drops them.
        for path in [staging, *staging.rglob("*")]:
            executable = path.is_dir() or path.parent == staging / "bin"
            path.chmod(0o755 if executable else 0o644)
        destination.parent.mkdir(parents=True, exist_ok=True)
        with destination.open("xb") as output:
            with tarfile.open(fileobj=output, mode="w:gz") as archive:
                for child in sorted(staging.iterdir()):
                    archive.add(child, arcname=child.name)
    print(f"Packaged {len(files)} application files from {source_commit}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, nargs="?",
                        help="archive to write")
    parser.add_argument("--stage-binaries", type=Path, metavar="HANDOFF",
                        help="copy the compiled binaries to HANDOFF instead of packaging")
    parser.add_argument("--staged-binaries", type=Path, metavar="HANDOFF",
                        help="package the binaries a compile job staged in HANDOFF")
    arguments = parser.parse_args()
    repository = Path(__file__).resolve().parents[1]
    if arguments.stage_binaries:
        if arguments.destination or arguments.staged_binaries:
            parser.error("--stage-binaries takes no archive destination")
        stage_binaries(repository, arguments.stage_binaries)
    elif not arguments.destination:
        parser.error("an archive destination is required")
    else:
        package_release(repository, arguments.destination,
                        staged_binaries(repository, arguments.staged_binaries)
                        if arguments.staged_binaries else None)

import datetime
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import signal
import tarfile
import time
import tempfile
import unittest
from unittest.mock import patch
import zipfile


SPEC = importlib.util.spec_from_file_location(
    "kawave_autodeploy", Path(__file__).resolve().parents[1] / "vps" / "kawave-autodeploy.py"
)
assert SPEC is not None and SPEC.loader is not None
DEPLOY = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(DEPLOY)

# Fixtures default to no stability window and no idle fingerprint (both would
# reach systemctl or GitHub); the tests for those features turn them back on.
DEPLOY.STABLE_SECONDS = 0
REAL_RUNS_FINGERPRINT = DEPLOY.runs_fingerprint
DEPLOY.runs_fingerprint = lambda token, current_commit: None

SHA = "b" * 40
CURRENT = "a" * 40


def tarball(entries: dict[str, bytes], links: dict[str, str] | None = None) -> bytes:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        for name, data in entries.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
        for name, target in (links or {}).items():
            info = tarfile.TarInfo(name)
            info.type = tarfile.SYMTYPE
            info.linkname = target
            archive.addfile(info)
    return buffer.getvalue()


def release(commit: str = SHA, **overrides: bytes) -> dict[str, bytes]:
    files = {"frontend/index.html": b"<html>", "bin/khanect-api": b"api", **overrides}
    manifest = {
        "source_commit": commit,
        "files": {name: hashlib.sha256(data).hexdigest() for name, data in files.items()},
        "migrations": {
            "business": [{"version": 82, "name": "0082_pos_held_carts.sql", "sha384": "c82"}],
            "control": [{"version": 6, "name": "0006_business_access.sql", "sha384": "c6"}],
        },
    }
    return {**files, "manifest.json": json.dumps(manifest).encode()}


APPLIED = {"business": {82: "c82"}, "control": {6: "c6"}}


class ExtractAndVerifyTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="kawave-deploy-test-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / "release"

    def test_verified_release_returns_manifest(self) -> None:
        DEPLOY.extract_release(tarball(release()), self.root)
        manifest = DEPLOY.verify_manifest(self.root, SHA)
        self.assertEqual(set(manifest["files"]), {"frontend/index.html", "bin/khanect-api"})

    def test_path_escape_and_links_are_rejected(self) -> None:
        with self.assertRaisesRegex(DEPLOY.DeployError, "unsafe path"):
            DEPLOY.extract_release(tarball({"../evil": b"x"}), self.root)
        with self.assertRaisesRegex(DEPLOY.DeployError, "non-regular"):
            DEPLOY.extract_release(tarball({}, {"bin/env": "/etc/khanect/kawave.env"}),
                                   Path(str(self.root) + "2"))

    def test_duplicate_entries_and_missing_manifest_are_verification_errors(self) -> None:
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
            for data in (b"one", b"two"):
                info = tarfile.TarInfo("bin/khanect-api")
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
        with self.assertRaisesRegex(DEPLOY.VerificationError, "duplicate entry"):
            DEPLOY.extract_release(buffer.getvalue(), self.root)
        bare = Path(str(self.root) + "-bare")
        DEPLOY.extract_release(tarball({"bin/khanect-api": b"api"}), bare)
        with self.assertRaisesRegex(DEPLOY.VerificationError, "no manifest.json"):
            DEPLOY.verify_manifest(bare, SHA)

    def test_tampered_extra_or_wrong_commit_fail(self) -> None:
        entries = release()
        entries["bin/khanect-api"] = b"tampered"
        DEPLOY.extract_release(tarball(entries), self.root)
        with self.assertRaisesRegex(DEPLOY.DeployError, "hash mismatch"):
            DEPLOY.verify_manifest(self.root, SHA)
        other = Path(str(self.root) + "-extra")
        DEPLOY.extract_release(tarball({**release(), "notes.txt": b"x"}), other)
        with self.assertRaisesRegex(DEPLOY.DeployError, "not in manifest"):
            DEPLOY.verify_manifest(other, SHA)
        with self.assertRaisesRegex(DEPLOY.DeployError, "manifest source"):
            DEPLOY.verify_manifest(other, CURRENT)


class MigrationGateTests(unittest.TestCase):
    def manifest(self) -> dict:
        return json.loads(release()["manifest.json"])

    def test_all_applied_with_same_checksums_is_safe(self) -> None:
        self.assertEqual(DEPLOY.migration_blockers(self.manifest(), APPLIED), [])

    def test_new_changed_missing_or_absent_inventory_hold(self) -> None:
        manifest = self.manifest()
        manifest["migrations"]["business"].append(
            {"version": 83, "name": "0083_next.sql", "sha384": "c83"})
        self.assertEqual(DEPLOY.migration_blockers(manifest, APPLIED),
                         ["business: new migration 0083_next.sql"])
        changed = {"business": {82: "edited"}, "control": {6: "c6"}}
        self.assertIn("business: changed migration 0082_pos_held_carts.sql",
                      DEPLOY.migration_blockers(self.manifest(), changed))
        newer_db = {"business": {82: "c82", 83: "c83"}, "control": {6: "c6"}}
        self.assertIn("business: production has migration 83 that this release lacks",
                      DEPLOY.migration_blockers(self.manifest(), newer_db))
        legacy = self.manifest()
        del legacy["migrations"]
        self.assertEqual(DEPLOY.migration_blockers(legacy, APPLIED),
                         ["release manifest has no migration inventory"])


class GitHubSelectionTests(unittest.TestCase):
    def fake_github(self, compare_status: str = "ahead", with_artifact: bool = True):
        def respond(path: str, token: str, raw: bool = False):
            if "/workflows/" in path:
                return {"workflow_runs": [
                    {"id": 1, "head_sha": CURRENT, "conclusion": "success", "created_at": "2026-10-10T00:00:00Z"},
                    {"id": 3, "head_sha": "d" * 40, "conclusion": "success", "created_at": "2026-10-11T02:00:00Z"},
                    {"id": 2, "head_sha": SHA, "conclusion": "success", "created_at": "2026-10-11T01:00:00Z"},
                ]}
            if "/runs/3/" in path:
                return {"artifacts": []}
            if "/runs/2/" in path:
                return {"artifacts": [{"id": 9, "name": f"kawave-linux-{SHA}", "expired": False}]
                        if with_artifact else []}
            if "/compare/" in path:
                return {"status": compare_status}
            raise AssertionError(path)
        return respond

    def test_newest_run_with_artifact_ahead_of_current_is_chosen(self) -> None:
        with patch.object(DEPLOY, "github", self.fake_github()):
            candidate = DEPLOY.find_candidate("token", CURRENT)
        self.assertEqual((candidate["sha"], candidate["run_id"]), (SHA, 2))

    def test_behind_or_current_release_is_not_deployed(self) -> None:
        with patch.object(DEPLOY, "github", self.fake_github(compare_status="behind")):
            self.assertIsNone(DEPLOY.find_candidate("token", CURRENT))
        with patch.object(DEPLOY, "github", self.fake_github(with_artifact=False)):
            self.assertIsNone(DEPLOY.find_candidate("token", CURRENT))

    def test_download_checks_digest_and_single_tarball(self) -> None:
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as bundle:
            bundle.writestr(f"kawave-linux-{SHA}.tar.gz", b"tar")
        archive = buffer.getvalue()
        good = {"id": 9, "digest": "sha256:" + hashlib.sha256(archive).hexdigest()}
        with patch.object(DEPLOY, "github", return_value=archive):
            self.assertEqual(DEPLOY.download_tarball("token", good, SHA), b"tar")
            with self.assertRaisesRegex(DEPLOY.DeployError, "digest"):
                DEPLOY.download_tarball("token", {"id": 9, "digest": "sha256:" + "0" * 64}, SHA)
            with self.assertRaisesRegex(DEPLOY.DeployError, "digest"):
                DEPLOY.download_tarball("token", {"id": 9}, SHA)


class PruneTests(unittest.TestCase):
    def test_keeps_newest_current_and_previous(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            releases = root / "releases"
            names = [f"2026100{day}-main-{day}{'0' * 6}" for day in range(1, 9)]
            for name in names:
                (releases / name).mkdir(parents=True)
            (releases / "manual-backup").mkdir()
            with patch.object(DEPLOY, "APP_ROOT", root), patch.object(DEPLOY, "KEEP_RELEASES", 3):
                DEPLOY.prune({(releases / names[0]).resolve()})
            left = sorted(p.name for p in releases.iterdir())
        self.assertEqual(left, sorted([names[0], *names[-3:], "manual-backup"]))


def file_hashes(entries: dict[str, bytes]) -> dict[str, str]:
    return {name: hashlib.sha256(data).hexdigest() for name, data in entries.items()}


def make_app_root(base: Path, commit: str = CURRENT,
                  name: str = "20261011-main-aaaaaaa") -> tuple[Path, str]:
    """Create an app root whose current release holds one binary and one page."""
    current_dir = base / "app" / "releases" / name
    (current_dir / "bin").mkdir(parents=True)
    (current_dir / "frontend").mkdir(parents=True)
    api_bytes, index_bytes = b"api", b"<html>"
    (current_dir / "bin" / "khanect-api").write_bytes(api_bytes)
    (current_dir / "frontend" / "index.html").write_bytes(index_bytes)
    api_hash = hashlib.sha256(api_bytes).hexdigest()
    (current_dir / "manifest.json").write_text(json.dumps({
        "source_commit": commit,
        "files": {"bin/khanect-api": api_hash,
                  "frontend/index.html": hashlib.sha256(index_bytes).hexdigest()}}))
    (base / "app" / "current").symlink_to(current_dir)
    (base / "token").write_text("token\n")
    return base / "app", api_hash


class ManifestConfinementTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="kawave-deploy-test-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / "release"

    def extract(self, files: dict[str, bytes], manifest: dict) -> Path:
        DEPLOY.extract_release(
            tarball({**files, "manifest.json": json.dumps(manifest).encode()}), self.root)
        return self.root

    def test_verification_errors_are_deploy_errors(self) -> None:
        self.assertTrue(issubclass(DEPLOY.VerificationError, DEPLOY.DeployError))

    def test_absolute_parent_and_empty_keys_are_rejected(self) -> None:
        for index, key in enumerate(("/etc/hostname", "a/../../evil", "")):
            root = Path(f"{self.root}-unsafe-{index}")
            DEPLOY.extract_release(
                tarball({"bin/khanect-api": b"api",
                         "manifest.json": json.dumps(
                             {"source_commit": SHA, "files": {key: "0" * 64}}).encode()}),
                root)
            with self.assertRaisesRegex(DEPLOY.VerificationError, "unsafe path"):
                DEPLOY.verify_manifest(root, SHA)

    def test_directory_symlink_missing_and_shapeless_keys_are_rejected(self) -> None:
        entries = {"frontend/index.html": b"<html>"}
        root = self.extract(entries, {"source_commit": SHA,
                                      "files": {"frontend": "0" * 64, **file_hashes(entries)}})
        with self.assertRaisesRegex(DEPLOY.VerificationError, "not a regular file"):
            DEPLOY.verify_manifest(root, SHA)
        missing = Path(str(self.root) + "-missing")
        DEPLOY.extract_release(
            tarball({"manifest.json": json.dumps(
                {"source_commit": SHA, "files": {"bin/khanect-api": "0" * 64}}).encode()}),
            missing)
        with self.assertRaisesRegex(DEPLOY.VerificationError, "missing file"):
            DEPLOY.verify_manifest(missing, SHA)
        linked = Path(str(self.root) + "-link")
        linked.mkdir(parents=True)
        (linked / "real.bin").write_bytes(b"x")
        os.symlink("real.bin", linked / "link")
        (linked / "manifest.json").write_text(json.dumps(
            {"source_commit": SHA, "files": file_hashes({"link": b"x"})}))
        with self.assertRaisesRegex(DEPLOY.VerificationError, "not a regular file"):
            DEPLOY.verify_manifest(linked, SHA)
        shapeless = Path(str(self.root) + "-shapeless")
        DEPLOY.extract_release(tarball(release()), shapeless)
        (shapeless / "manifest.json").write_text(json.dumps(
            {"source_commit": SHA, "files": ["nope"]}))
        with self.assertRaisesRegex(DEPLOY.VerificationError, "lists no files"):
            DEPLOY.verify_manifest(shapeless, SHA)


class CandidateScanTests(unittest.TestCase):
    def respond(self, pages: list, artifacts: dict, compare: dict):
        def handler(path: str, token: str, raw: bool = False):
            if "/workflows/" in path:
                match = re.search(r"[?&]page=(\d+)", path)
                page = int(match.group(1)) if match else 1
                runs = pages[page - 1] if page - 1 < len(pages) else []
                return {"workflow_runs": runs}
            if "/artifacts" in path:
                run_id = int(re.search(r"/runs/(\d+)/", path).group(1))  # type: ignore[union-attr]
                return {"artifacts": artifacts.get(run_id, [])}
            if "/compare/" in path:
                return {"status": compare.get(path.rsplit("...", 1)[1], "ahead")}
            raise AssertionError(path)
        return handler

    def row(self, run_id: int, sha: str, created: str) -> dict:
        return {"id": run_id, "head_sha": sha, "conclusion": "success", "created_at": created}

    def artifact(self, sha: str) -> dict:
        return {"id": 9, "name": f"kawave-linux-{sha}", "expired": False}

    def test_current_rerun_does_not_hide_an_older_ahead_run(self) -> None:
        pages = [[self.row(2, CURRENT, "2026-10-11T02:00:00Z"),
                  self.row(1, SHA, "2026-10-11T01:00:00Z")]]
        github = self.respond(pages, {1: [self.artifact(SHA)]}, {SHA: "ahead"})
        with patch.object(DEPLOY, "github", github), patch.object(DEPLOY, "log"):
            candidate = DEPLOY.find_candidate("token", CURRENT)
        assert candidate is not None
        self.assertEqual((candidate["sha"], candidate["run_id"]), (SHA, 1))

    def test_diverged_and_behind_runs_do_not_hide_an_older_ahead_run(self) -> None:
        newer, middle = "c" * 40, "d" * 40
        pages = [[self.row(3, newer, "2026-10-11T03:00:00Z"),
                  self.row(2, middle, "2026-10-11T02:00:00Z"),
                  self.row(1, SHA, "2026-10-11T01:00:00Z")]]
        github = self.respond(pages, {3: [self.artifact(newer)], 2: [self.artifact(middle)],
                                       1: [self.artifact(SHA)]},
                              {newer: "diverged", middle: "behind", SHA: "ahead"})
        with patch.object(DEPLOY, "github", github), patch.object(DEPLOY, "log"):
            candidate = DEPLOY.find_candidate("token", CURRENT)
        assert candidate is not None
        self.assertEqual((candidate["sha"], candidate["run_id"]), (SHA, 1))

    def test_scan_continues_to_later_pages(self) -> None:
        fillers = [self.row(100 + i, f"{i:040d}", f"2026-10-11T03:{i:02d}:00Z")
                   for i in range(DEPLOY.RUNS_PER_PAGE)]
        pages = [fillers, [self.row(1, SHA, "2026-10-11T01:00:00Z")]]
        github = self.respond(pages, {1: [self.artifact(SHA)]}, {SHA: "ahead"})
        with patch.object(DEPLOY, "github", github), patch.object(DEPLOY, "log"):
            candidate = DEPLOY.find_candidate("token", CURRENT)
        assert candidate is not None
        self.assertEqual((candidate["sha"], candidate["run_id"]), (SHA, 1))

    def test_consecutive_behind_runs_end_the_scan_without_artifact_lookups(self) -> None:
        behind = [self.row(100 + i, f"{i:040d}", f"2026-10-11T03:{i:02d}:00Z")
                  for i in range(DEPLOY.BEHIND_RUNS_BEFORE_STOP)]
        pages = [[*behind, self.row(1, SHA, "2026-10-11T01:00:00Z")]]
        calls: list[str] = []
        github = self.respond(pages, {1: [self.artifact(SHA)]},
                              {row["head_sha"]: "behind" for row in behind})
        def counting(path: str, token: str, raw: bool = False):
            calls.append(path)
            return github(path, token, raw)
        with patch.object(DEPLOY, "github", counting), patch.object(DEPLOY, "log"):
            self.assertIsNone(DEPLOY.find_candidate("token", CURRENT))
        self.assertFalse(any("/artifacts" in path for path in calls))
        self.assertEqual(sum("/compare/" in path for path in calls),
                         DEPLOY.BEHIND_RUNS_BEFORE_STOP)

    def test_unknown_current_commit_explains_itself(self) -> None:
        pages = [[self.row(1, SHA, "2026-10-11T01:00:00Z")]]
        def github(path: str, token: str, raw: bool = False):
            if "/compare/" in path:
                raise DEPLOY.DeployError("GitHub /repos/x/compare returned HTTP 404")
            return self.respond(pages, {}, {})(path, token, raw)
        with patch.object(DEPLOY, "github", github), patch.object(DEPLOY, "log"), \
                self.assertRaisesRegex(DEPLOY.DeployError, "deploy the next release manually"):
            DEPLOY.find_candidate("token", CURRENT)

    def test_no_usable_run_returns_none(self) -> None:
        pages = [[self.row(1, CURRENT, "2026-10-11T01:00:00Z")]]
        with patch.object(DEPLOY, "github", self.respond(pages, {}, {})), \
                patch.object(DEPLOY, "log"):
            self.assertIsNone(DEPLOY.find_candidate("token", CURRENT))
        with patch.object(DEPLOY, "github", self.respond([[]], {}, {})), \
                patch.object(DEPLOY, "log"):
            self.assertIsNone(DEPLOY.find_candidate("token", CURRENT))


class HeldReevaluationTests(unittest.TestCase):
    def inventory(self) -> dict:
        return json.loads(release()["manifest.json"])["migrations"]

    def test_cleared_hold_may_install(self) -> None:
        outcome = {"outcome": "held", "migrations": self.inventory()}
        applied = {"business": {82: "c82"}, "control": {6: "c6"}, "managed": {}, "failed": []}
        with patch.object(DEPLOY, "applied_migrations", return_value=applied), \
                patch.object(DEPLOY, "log"):
            self.assertTrue(DEPLOY.reevaluate_held(SHA, outcome))

    def test_live_blockers_keep_the_hold(self) -> None:
        outcome = {"outcome": "held", "migrations": self.inventory()}
        applied = {"business": {}, "control": {6: "c6"}, "managed": {}, "failed": []}
        with patch.object(DEPLOY, "applied_migrations", return_value=applied), \
                patch.object(DEPLOY, "log"):
            self.assertFalse(DEPLOY.reevaluate_held(SHA, outcome))

    def test_hold_without_an_inventory_rechecks_the_release(self) -> None:
        with patch.object(DEPLOY, "applied_migrations") as ledgers, \
                patch.object(DEPLOY, "log"):
            self.assertTrue(DEPLOY.reevaluate_held(SHA, {"outcome": "held"}))
        ledgers.assert_not_called()

    def test_prepare_stores_the_inventory_in_the_held_record(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            state = base / "state"
            staging = base / "staging"
            current_manifest = {"source_commit": CURRENT, "files": {"other": "x"}}
            applied = {"business": {}, "control": {6: "c6"}, "managed": {}, "failed": []}
            with patch.object(DEPLOY, "STATE_DIR", state), \
                    patch.object(DEPLOY, "download_tarball", return_value=tarball(release())), \
                    patch.object(DEPLOY, "applied_migrations", return_value=applied), \
                    patch.object(DEPLOY, "log"):
                manifest = DEPLOY.prepare("token", {"sha": SHA, "run_id": 2,
                                                    "artifact": {"id": 9}},
                                          current_manifest, staging, False)
            self.assertIsNone(manifest)
            held = json.loads((state / "outcomes" / f"{SHA}.json").read_text())
        self.assertEqual(held["outcome"], "held")
        self.assertEqual(held["migrations"]["business"][0]["version"], 82)


class PreSwitchFailureTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="kawave-deploy-test-")
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name)
        app_root, self.api_hash = make_app_root(base)
        for name, value in (("APP_ROOT", app_root), ("STATE_DIR", base / "state"),
                            ("TOKEN_FILE", base / "token")):
            patcher = patch.object(DEPLOY, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.state = base / "state"
        self.candidate = {"sha": SHA, "run_id": 2, "artifact": {"id": 9}}

    def healthy(self):
        return (patch.object(DEPLOY, "wait_ready", return_value=True),
                patch.object(DEPLOY, "running_api_hash", return_value=self.api_hash),
                patch.object(DEPLOY, "log"))

    def test_verification_error_records_failed(self) -> None:
        waiting, hashing, logging = self.healthy()
        with patch.object(DEPLOY, "find_candidate", return_value=self.candidate), \
                patch.object(DEPLOY, "download_tarball",
                             side_effect=DEPLOY.VerificationError("hash mismatch: bin/x")), \
                waiting, hashing, logging:
            result = DEPLOY.deploy(False)
        self.assertEqual(result, 1)
        outcome = json.loads((self.state / "outcomes" / f"{SHA}.json").read_text())
        self.assertEqual(outcome["outcome"], "failed")
        self.assertIn("hash mismatch", outcome["detail"])

    def test_transient_error_records_nothing(self) -> None:
        waiting, hashing, logging = self.healthy()
        with patch.object(DEPLOY, "find_candidate", return_value=self.candidate), \
                patch.object(DEPLOY, "download_tarball",
                             side_effect=DEPLOY.DeployError("GitHub returned HTTP 500")), \
                waiting, hashing, logging, \
                self.assertRaises(DEPLOY.DeployError):
            DEPLOY.deploy(False)
        self.assertFalse((self.state / "outcomes" / f"{SHA}.json").exists())

    def test_deferred_switch_records_nothing_and_downloads_nothing(self) -> None:
        waiting, hashing, logging = self.healthy()
        with patch.object(DEPLOY, "find_candidate", return_value=self.candidate), \
                patch.object(DEPLOY, "prepare") as preparing, \
                patch.object(DEPLOY, "inside_window", return_value=False), \
                waiting, hashing, logging:
            result = DEPLOY.deploy(False)
        self.assertEqual(result, 0)
        preparing.assert_not_called()
        self.assertFalse((self.state / "outcomes" / f"{SHA}.json").exists())

    def test_unreadable_archives_are_permanent_failures(self) -> None:
        cases = {
            "not a zip": b"not a zip",
            "not a tarball": None,
        }
        for label, archive in cases.items():
            with self.subTest(label):
                if archive is None:
                    buffer = io.BytesIO()
                    with zipfile.ZipFile(buffer, "w") as bundle:
                        bundle.writestr(f"kawave-linux-{SHA}.tar.gz", b"not gzip")
                    archive = buffer.getvalue()
                digest = "sha256:" + hashlib.sha256(archive).hexdigest()
                waiting, hashing, logging = self.healthy()
                with patch.object(DEPLOY, "find_candidate",
                                  return_value={**self.candidate,
                                                "artifact": {"id": 9, "digest": digest}}), \
                        patch.object(DEPLOY, "github", return_value=archive), \
                        waiting, hashing, logging:
                    self.assertEqual(DEPLOY.deploy(False), 1)
                outcome = json.loads((self.state / "outcomes" / f"{SHA}.json").read_text())
                self.assertEqual(outcome["outcome"], "failed")
                self.assertIn("unreadable", outcome["detail"])
                (self.state / "outcomes" / f"{SHA}.json").unlink()

    def test_failed_switch_with_a_ready_rollback_clears_the_marker(self) -> None:
        manifest = {"source_commit": SHA, "files": {"bin/khanect-api": "other"}}
        with patch.object(DEPLOY, "find_candidate", return_value=self.candidate), \
                patch.object(DEPLOY, "prepare", side_effect=self.stage(manifest)), \
                patch.object(DEPLOY, "run"), patch.object(DEPLOY.os, "chown"), \
                patch.object(DEPLOY, "switch_to") as switching, \
                patch.object(DEPLOY, "wait_ready", return_value=True), \
                patch.object(DEPLOY, "running_api_hash", return_value=self.api_hash), \
                patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.deploy(False), 1)
        self.assertEqual(switching.call_count, 2)
        outcome = json.loads((self.state / "outcomes" / f"{SHA}.json").read_text())
        self.assertEqual(outcome["outcome"], "failed")
        self.assertNotIn("NOT READY", outcome["detail"])
        self.assertFalse((self.state / DEPLOY.INFLIGHT_NAME).exists())

    def test_failed_rollback_keeps_rechecking_and_blocks_deploys(self) -> None:
        manifest = {"source_commit": SHA, "files": {"bin/khanect-api": "other"}}
        with patch.object(DEPLOY, "find_candidate", return_value=self.candidate), \
                patch.object(DEPLOY, "prepare", side_effect=self.stage(manifest)), \
                patch.object(DEPLOY, "run"), patch.object(DEPLOY.os, "chown"), \
                patch.object(DEPLOY, "switch_to"), \
                patch.object(DEPLOY, "wait_ready", return_value=False), \
                patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.deploy(False), 1)
        marker = json.loads((self.state / DEPLOY.INFLIGHT_NAME).read_text())
        self.assertTrue(marker["restoring"])
        current = (DEPLOY.APP_ROOT / "current").resolve()
        self.assertEqual(marker["target"], current.name)
        # Still not ready: the next run re-checks, deploys nothing and keeps the marker.
        with patch.object(DEPLOY, "find_candidate") as finding, \
                patch.object(DEPLOY, "wait_ready", return_value=False), \
                patch.object(DEPLOY, "switch_to") as switching, \
                patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.deploy(False), 1)
        finding.assert_not_called()
        switching.assert_not_called()
        self.assertTrue((self.state / DEPLOY.INFLIGHT_NAME).exists())
        # Ready again: the marker clears and the run carries on.
        with patch.object(DEPLOY, "find_candidate", return_value=None), \
                patch.object(DEPLOY, "wait_ready", return_value=True), \
                patch.object(DEPLOY, "running_api_hash", return_value=self.api_hash), \
                patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.deploy(False), 0)
        self.assertFalse((self.state / DEPLOY.INFLIGHT_NAME).exists())
        outcome = json.loads((self.state / "outcomes" / f"{SHA}.json").read_text())
        self.assertIn("ready again", outcome["detail"])

    def test_dry_run_never_recovers_or_rolls_back(self) -> None:
        DEPLOY.write_inflight(CURRENT, "20261011-main-aaaaaaa", "20261010-main-0000000")
        with patch.object(DEPLOY, "find_candidate", return_value=None), \
                patch.object(DEPLOY, "recover_interrupted") as recovering, \
                patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.deploy(True), 0)
        recovering.assert_not_called()
        self.assertTrue((self.state / DEPLOY.INFLIGHT_NAME).exists())

    def stage(self, manifest: dict):
        """A prepare() stand-in that leaves a staged release behind."""
        def prepare(token, candidate, current_manifest, staging, dry_run):  # noqa: ANN001
            (staging / "bin").mkdir(parents=True)
            (staging / "bin" / "khanect-api").write_bytes(b"new")
            (staging / "manifest.json").write_text(json.dumps(manifest))
            return manifest
        return prepare

    def test_dry_run_reports_a_deferred_switch(self) -> None:
        manifest = {"source_commit": SHA, "files": {"bin/khanect-api": "x"}}
        waiting, hashing = self.healthy()[:2]
        with patch.object(DEPLOY, "find_candidate", return_value=self.candidate), \
                patch.object(DEPLOY, "prepare", return_value=manifest), \
                patch.object(DEPLOY, "inside_window", return_value=False), \
                waiting, hashing, patch.object(DEPLOY, "log") as log:
            result = DEPLOY.deploy(True)
        self.assertEqual(result, 0)
        self.assertTrue(any("deferred" in str(call.args[0]) for call in log.call_args_list))


class DeployWindowTests(unittest.TestCase):
    def qatar(self, hour: int, minute: int) -> datetime.datetime:
        return datetime.datetime(2026, 10, 11, hour, minute, tzinfo=DEPLOY.QATAR)

    def test_no_window_means_always(self) -> None:
        with patch.object(DEPLOY, "DEPLOY_WINDOW", ""):
            self.assertTrue(DEPLOY.inside_window(self.qatar(15, 0)))
        with patch.object(DEPLOY, "DEPLOY_WINDOW", "   "):
            self.assertTrue(DEPLOY.inside_window(self.qatar(15, 0)))

    def test_day_window(self) -> None:
        with patch.object(DEPLOY, "DEPLOY_WINDOW", "02:00-04:00"):
            self.assertFalse(DEPLOY.inside_window(self.qatar(1, 59)))
            self.assertTrue(DEPLOY.inside_window(self.qatar(2, 0)))
            self.assertTrue(DEPLOY.inside_window(self.qatar(3, 59)))
            self.assertFalse(DEPLOY.inside_window(self.qatar(4, 0)))

    def test_overnight_window(self) -> None:
        with patch.object(DEPLOY, "DEPLOY_WINDOW", "22:00-04:00"):
            self.assertFalse(DEPLOY.inside_window(self.qatar(21, 59)))
            self.assertTrue(DEPLOY.inside_window(self.qatar(22, 0)))
            self.assertTrue(DEPLOY.inside_window(self.qatar(0, 30)))
            self.assertFalse(DEPLOY.inside_window(self.qatar(4, 0)))

    def test_malformed_window_fails(self) -> None:
        for value in ("2:00-04:00", "02:00", "02:00-25:00", "02:00-04:60",
                      "off", "02:00 - 04:00"):
            with self.assertRaises(DEPLOY.DeployError, msg=value):
                DEPLOY.parse_window(value)


class InflightRecoveryTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="kawave-deploy-test-")
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        app_root, self.api_hash = make_app_root(self.base)
        for name, value in (("APP_ROOT", app_root), ("STATE_DIR", self.base / "state"),
                            ("TOKEN_FILE", self.base / "token")):
            patcher = patch.object(DEPLOY, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.app_root = app_root
        self.state = self.base / "state"
        self.current = (app_root / "current").resolve()
        self.manifest = json.loads((self.current / "manifest.json").read_text())

    def test_verified_current_release_skips_recovery(self) -> None:
        DEPLOY.record(CURRENT, "deployed", "earlier run")
        with patch.object(DEPLOY, "wait_ready") as waiting, \
                patch.object(DEPLOY, "running_api_hash") as hashing, \
                patch.object(DEPLOY, "log"):
            self.assertIsNone(DEPLOY.recover_interrupted(self.current, self.manifest))
        waiting.assert_not_called()
        hashing.assert_not_called()

    def test_interrupted_switch_is_recorded_once_verified(self) -> None:
        DEPLOY.write_inflight(CURRENT, self.current.name, "20261010-main-0000000")
        with patch.object(DEPLOY, "wait_ready", return_value=True), \
                patch.object(DEPLOY, "running_api_hash", return_value=self.api_hash), \
                patch.object(DEPLOY, "log"):
            self.assertIsNone(DEPLOY.recover_interrupted(self.current, self.manifest))
        outcome = json.loads((self.state / "outcomes" / f"{CURRENT}.json").read_text())
        self.assertEqual(outcome["outcome"], "deployed")
        self.assertFalse((self.state / DEPLOY.INFLIGHT_NAME).exists())

    def test_stale_marker_is_cleared_without_a_record(self) -> None:
        DEPLOY.write_inflight(SHA, "20261011-main-bbbbbbb", self.current.name)
        with patch.object(DEPLOY, "wait_ready", return_value=True), \
                patch.object(DEPLOY, "running_api_hash", return_value=self.api_hash), \
                patch.object(DEPLOY, "log"):
            self.assertIsNone(DEPLOY.recover_interrupted(self.current, self.manifest))
        self.assertFalse((self.state / DEPLOY.INFLIGHT_NAME).exists())
        self.assertFalse((self.state / "outcomes" / f"{SHA}.json").exists())

    def test_unhealthy_current_release_rolls_back(self) -> None:
        previous = self.app_root / "releases" / "20261010-main-aaaaaaa"
        previous.mkdir(parents=True)
        (previous / "manifest.json").write_text(json.dumps({"source_commit": "c" * 40}))
        DEPLOY.write_inflight(CURRENT, self.current.name, previous.name)
        with patch.object(DEPLOY, "wait_ready", side_effect=[False, True]) as waiting, \
                patch.object(DEPLOY, "switch_to") as switching, \
                patch.object(DEPLOY, "log"):
            result = DEPLOY.recover_interrupted(self.current, self.manifest)
        self.assertEqual(result, 1)
        switching.assert_called_once_with(previous)
        self.assertEqual(waiting.call_count, 2)
        outcome = json.loads((self.state / "outcomes" / f"{CURRENT}.json").read_text())
        self.assertEqual(outcome["outcome"], "failed")
        self.assertIn(previous.name, outcome["detail"])
        self.assertFalse((self.state / DEPLOY.INFLIGHT_NAME).exists())

    def test_manual_release_without_marker_is_left_alone(self) -> None:
        with patch.object(DEPLOY, "wait_ready", return_value=False) as waiting, \
                patch.object(DEPLOY, "switch_to") as switching, \
                patch.object(DEPLOY, "log"):
            self.assertIsNone(DEPLOY.recover_interrupted(self.current, self.manifest))
        waiting.assert_not_called()
        switching.assert_not_called()
        self.assertFalse((self.state / "outcomes" / f"{CURRENT}.json").exists())

    def test_failed_restore_marker_is_kept_until_ready(self) -> None:
        DEPLOY.write_inflight(CURRENT, self.current.name, "20261001-main-missing")
        with patch.object(DEPLOY, "wait_ready", return_value=False), \
                patch.object(DEPLOY, "switch_to"), \
                patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.recover_interrupted(self.current, self.manifest), 1)
        marker = json.loads((self.state / DEPLOY.INFLIGHT_NAME).read_text())
        self.assertTrue(marker["restoring"])

    def test_newest_release_follows_install_time_not_sha(self) -> None:
        releases = self.app_root / "releases"
        older, newer = releases / "20261011-main-fffffff", releases / "20261011-main-1111111"
        for path, stamp in ((older, 1_000), (newer, 2_000)):
            path.mkdir()
            (path / "manifest.json").write_text("{}")
            os.utime(path / "manifest.json", (stamp, stamp))
        self.assertEqual(DEPLOY.newest_release(self.current), newer)

    def test_unhealthy_release_without_a_previous_records_failed(self) -> None:
        DEPLOY.write_inflight(CURRENT, self.current.name, "20261001-main-missing")
        with patch.object(DEPLOY, "wait_ready", return_value=False), \
                patch.object(DEPLOY, "switch_to") as switching, \
                patch.object(DEPLOY, "log"):
            result = DEPLOY.recover_interrupted(self.current, self.manifest)
        self.assertEqual(result, 1)
        switching.assert_not_called()
        outcome = json.loads((self.state / "outcomes" / f"{CURRENT}.json").read_text())
        self.assertIn("no previous release", outcome["detail"])

    def test_corrupt_marker_is_treated_as_stale(self) -> None:
        (self.state).mkdir(parents=True, exist_ok=True)
        (self.state / DEPLOY.INFLIGHT_NAME).write_text("not json")
        with patch.object(DEPLOY, "wait_ready", return_value=True), \
                patch.object(DEPLOY, "running_api_hash", return_value=self.api_hash), \
                patch.object(DEPLOY, "log"):
            self.assertIsNone(DEPLOY.recover_interrupted(self.current, self.manifest))
        self.assertFalse((self.state / DEPLOY.INFLIGHT_NAME).exists())

    def test_sigterm_raises_deploy_error(self) -> None:
        with self.assertRaisesRegex(DEPLOY.DeployError, "rolling back"):
            DEPLOY._on_sigterm(signal.SIGTERM, None)


class TargetAndPartialTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="kawave-deploy-test-")
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        app_root, _ = make_app_root(self.base)
        for name, value in (("APP_ROOT", app_root), ("STATE_DIR", self.base / "state")):
            patcher = patch.object(DEPLOY, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.app_root = app_root
        self.state = self.base / "state"
        self.current = (app_root / "current").resolve()

    def test_interrupted_target_is_rebuilt(self) -> None:
        target = self.app_root / "releases" / "20261011-main-bbbbbbb"
        target.mkdir(parents=True)
        (target / "manifest.json").write_text(json.dumps({"source_commit": SHA}))
        with patch.object(DEPLOY, "log"):
            DEPLOY.ensure_clean_target(target, SHA, self.current)
        self.assertFalse(target.exists())

    def test_deployed_and_live_targets_are_kept(self) -> None:
        target = self.app_root / "releases" / "20261011-main-bbbbbbb"
        target.mkdir(parents=True)
        (target / "manifest.json").write_text(json.dumps({"source_commit": SHA}))
        DEPLOY.record(SHA, "deployed", "earlier run")
        with patch.object(DEPLOY, "log"):
            with self.assertRaisesRegex(DEPLOY.DeployError, "already exists"):
                DEPLOY.ensure_clean_target(target, SHA, self.current)
        self.assertTrue(target.is_dir())
        with patch.object(DEPLOY, "log"):
            with self.assertRaisesRegex(DEPLOY.DeployError, "already exists"):
                DEPLOY.ensure_clean_target(self.current, CURRENT, self.current)

    def test_blocked_target_is_refused(self) -> None:
        target = self.app_root / "releases" / "20261011-main-bbbbbbb"
        target.write_text("not a directory")
        with patch.object(DEPLOY, "log"):
            with self.assertRaisesRegex(DEPLOY.DeployError, "blocked"):
                DEPLOY.ensure_clean_target(target, SHA, self.current)

    def test_prune_partials_removes_only_staging_dirs(self) -> None:
        releases = self.app_root / "releases"
        stale = releases / ".20261010-main-aaaaaaa.partial"
        (stale / "bin").mkdir(parents=True)
        (releases / "manual-backup").mkdir()
        with patch.object(DEPLOY, "log"):
            DEPLOY.prune_partials()
        left = sorted(p.name for p in releases.iterdir())
        self.assertEqual(left, ["20261011-main-aaaaaaa", "manual-backup"])


class ManagedGateTests(unittest.TestCase):
    def manifest(self) -> dict:
        return json.loads(release()["manifest.json"])

    def schema(self, char: str) -> str:
        return "biz_" + char * 32

    def test_current_and_complete_managed_schemas_pass(self) -> None:
        applied = {"business": {82: "c82"}, "control": {6: "c6"},
                   "managed": {self.schema("0"): {82: "c82"}}, "failed": []}
        self.assertEqual(DEPLOY.migration_blockers(self.manifest(), applied), [])

    def test_managed_new_changed_and_extra_migrations_hold(self) -> None:
        applied = {"business": {82: "c82"}, "control": {6: "c6"},
                   "managed": {self.schema("1"): {},
                               self.schema("2"): {82: "edited"},
                               self.schema("3"): {82: "c82", 83: "c83"}},
                   "failed": []}
        blockers = DEPLOY.migration_blockers(self.manifest(), applied)
        self.assertIn(f"managed {self.schema('1')}: new migration 0082_pos_held_carts.sql",
                      blockers)
        self.assertIn(f"managed {self.schema('2')}: changed migration 0082_pos_held_carts.sql",
                      blockers)
        self.assertIn(f"managed {self.schema('3')}: production has migration 83"
                      " that this release lacks", blockers)

    def test_failed_ledger_rows_hold(self) -> None:
        applied = {"business": {82: "c82"}, "control": {6: "c6"},
                   "managed": {}, "failed": ["business: failed migration 83"]}
        self.assertEqual(DEPLOY.migration_blockers(self.manifest(), applied),
                         ["business: failed migration 83"])

    def test_ledger_rows_split_success_and_failure(self) -> None:
        with patch.object(DEPLOY, "run", return_value="82|abc|t\n83|def|f\n\n"):
            applied, failed = DEPLOY.ledger_rows("public._sqlx_migrations", "business")
        self.assertEqual(applied, {82: "abc"})
        self.assertEqual(failed, ["business: failed migration 83"])
        with patch.object(DEPLOY, "run", return_value="bogus"), \
                self.assertRaises(DEPLOY.DeployError):
            DEPLOY.ledger_rows("public._sqlx_migrations", "business")

    def test_managed_schemas_validates_registry_names(self) -> None:
        good = self.schema("0")
        output = f"{good}\npublic\nbiz_{'z' * 32}\n\n"
        with patch.object(DEPLOY, "run", return_value=output):
            schemas, problems = DEPLOY.managed_schemas()
        self.assertEqual(schemas, [good])
        self.assertEqual(len(problems), 2)

    def test_applied_migrations_folds_in_managed_ledgers(self) -> None:
        schema = self.schema("0")
        with patch.object(DEPLOY, "ledger_rows",
                          side_effect=[({82: "c82"}, []), ({6: "c6"}, ["control: failed"]),
                                        ({82: "c82"}, [])]) as rows, \
                patch.object(DEPLOY, "managed_schemas", return_value=([schema], ["registry"])) :
            result = DEPLOY.applied_migrations()
        self.assertEqual(result["business"], {82: "c82"})
        self.assertEqual(result["managed"], {schema: {82: "c82"}})
        self.assertEqual(result["failed"], ["control: failed", "registry"])
        self.assertEqual(rows.call_args_list[2].args[0], f'"{schema}"._sqlx_migrations')


if __name__ == "__main__":
    unittest.main()


class FakeClock:
    """monotonic()/time()/sleep() stand-ins that only move when told to."""

    def __init__(self) -> None:
        self.now = 1000.0

    def monotonic(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.now += seconds


class ReadinessDeadlineTests(unittest.TestCase):
    def setUp(self) -> None:
        self.clock = FakeClock()
        for name in ("monotonic", "sleep"):
            patcher = patch.object(DEPLOY.time, name, getattr(self.clock, name))
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_hung_probes_cannot_stretch_the_deadline(self) -> None:
        timeouts: list[float] = []

        def hung(timeout: float) -> bool:
            timeouts.append(timeout)
            self.clock.now += timeout
            return False

        start = self.clock.now
        with patch.object(DEPLOY, "probe_ready", side_effect=hung):
            self.assertFalse(DEPLOY.wait_ready(20))
        self.assertLessEqual(self.clock.now - start, 20.0001)
        self.assertTrue(all(t <= DEPLOY.PROBE_TIMEOUT_SECONDS for t in timeouts))

    def test_ready_returns_as_soon_as_it_answers(self) -> None:
        with patch.object(DEPLOY, "probe_ready", side_effect=[False, False, True]):
            self.assertTrue(DEPLOY.wait_ready(20))

    def steady(self, pids: list[str], probes: list[bool]) -> None:
        with patch.object(DEPLOY, "STABLE_SECONDS", 9), \
                patch.object(DEPLOY, "STABLE_PROBE_SECONDS", 3), \
                patch.object(DEPLOY, "api_pid", side_effect=pids), \
                patch.object(DEPLOY, "probe_ready", side_effect=probes):
            DEPLOY.hold_steady()

    def test_same_process_ready_throughout_passes(self) -> None:
        self.steady(["7"] * 4, [True] * 3)

    def test_one_slow_probe_is_tolerated(self) -> None:
        self.steady(["7"] * 4, [True, False, True])

    def test_restart_two_misses_or_a_last_miss_fail(self) -> None:
        cases = {
            "restarted": (["7", "7", "8"], [True]),
            "stopped answering": (["7"] * 4, [False, False]),
            "end of the": (["7"] * 4, [True, True, False]),
        }
        for message, (pids, probes) in cases.items():
            with self.subTest(message), self.assertRaisesRegex(DEPLOY.DeployError, message):
                self.steady(pids, probes)

    def test_zero_window_skips_the_check(self) -> None:
        with patch.object(DEPLOY, "STABLE_SECONDS", 0), \
                patch.object(DEPLOY, "api_pid") as pid:
            DEPLOY.hold_steady()
        pid.assert_not_called()


class StabilityDeployTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="kawave-deploy-test-")
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name)
        app_root, self.api_hash = make_app_root(base)
        for name, value in (("APP_ROOT", app_root), ("STATE_DIR", base / "state"),
                            ("TOKEN_FILE", base / "token")):
            patcher = patch.object(DEPLOY, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.state = base / "state"
        self.candidate = {"sha": SHA, "run_id": 2, "artifact": {"id": 9}}
        self.manifest = {"source_commit": SHA, "files": {"bin/khanect-api": self.api_hash}}

    def prepare(self, token, candidate, current_manifest, staging, dry_run):  # noqa: ANN001
        (staging / "bin").mkdir(parents=True)
        (staging / "bin" / "khanect-api").write_bytes(b"api")
        (staging / "manifest.json").write_text(json.dumps(self.manifest))
        return self.manifest

    def deploy(self, steady_effect=None):  # noqa: ANN001, ANN201
        with patch.object(DEPLOY, "find_candidate", return_value=self.candidate), \
                patch.object(DEPLOY, "prepare", side_effect=self.prepare), \
                patch.object(DEPLOY, "run"), patch.object(DEPLOY.os, "chown"), \
                patch.object(DEPLOY, "switch_to") as switching, \
                patch.object(DEPLOY, "wait_ready", return_value=True), \
                patch.object(DEPLOY, "running_api_hash", return_value=self.api_hash), \
                patch.object(DEPLOY, "hold_steady", side_effect=steady_effect) as steadying, \
                patch.object(DEPLOY, "public_check"), patch.object(DEPLOY, "log"):
            result = DEPLOY.deploy(False)
        return result, switching, steadying

    def test_deployed_only_after_the_window_with_structured_facts(self) -> None:
        result, switching, steadying = self.deploy()
        self.assertEqual(result, 0)
        steadying.assert_called_once()
        self.assertEqual(switching.call_count, 1)
        outcome = json.loads((self.state / "last.json").read_text())
        self.assertEqual(outcome["outcome"], "deployed")
        self.assertEqual(outcome["run_id"], 2)
        self.assertTrue(outcome["release"].endswith(f"-main-{SHA[:7]}"))
        self.assertEqual(outcome["previous"], "20261011-main-aaaaaaa")
        self.assertIn("seconds", outcome)
        self.assertFalse((self.state / DEPLOY.INFLIGHT_NAME).exists())

    def test_unsteady_api_or_sigterm_in_the_window_rolls_back(self) -> None:
        for error in (DEPLOY.DeployError("API restarted during the 30s stability window"),
                      DEPLOY.DeployError("deploy interrupted; rolling back")):
            with self.subTest(str(error)):
                result, switching, _ = self.deploy(error)
                self.assertEqual(result, 1)
                self.assertEqual(switching.call_count, 2)
                outcome = json.loads((self.state / "outcomes" / f"{SHA}.json").read_text())
                self.assertEqual(outcome["outcome"], "failed")
                self.assertIn(str(error), outcome["detail"])
                self.assertFalse((self.state / DEPLOY.INFLIGHT_NAME).exists())
                (self.state / "outcomes" / f"{SHA}.json").unlink()


class AtomicRecordTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="kawave-deploy-test-")
        self.addCleanup(temporary.cleanup)
        self.state = Path(temporary.name) / "state"
        patcher = patch.object(DEPLOY, "STATE_DIR", self.state)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_failed_replace_keeps_the_old_record_and_no_temporary(self) -> None:
        with patch.object(DEPLOY, "log"):
            DEPLOY.record(SHA, "held", "first")
            with patch.object(DEPLOY.os, "replace", side_effect=OSError("disk full")), \
                    self.assertRaises(OSError):
                DEPLOY.record(SHA, "deployed", "second")
        self.assertEqual(json.loads((self.state / "last.json").read_text())["detail"], "first")
        leftovers = [p.name for p in self.state.rglob("*.tmp")]
        self.assertEqual(leftovers, [])


class PollStateTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="kawave-deploy-test-")
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name)
        app_root, self.api_hash = make_app_root(base)
        for name, value in (("APP_ROOT", app_root), ("STATE_DIR", base / "state"),
                            ("TOKEN_FILE", base / "token")):
            patcher = patch.object(DEPLOY, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.state = base / "state"

    def poll(self) -> dict:
        return json.loads((self.state / DEPLOY.POLL_NAME).read_text())

    def test_backoff_doubles_and_honours_githubs_hint(self) -> None:
        with patch.object(DEPLOY, "log"):
            delays = [DEPLOY.note_error(DEPLOY.DeployError("x"), now=0) for _ in range(7)]
            hinted = DEPLOY.note_error(DEPLOY.GitHubBusy("busy", retry_at=3000), now=0)
        self.assertEqual(delays, [60, 120, 240, 480, 960, 1800, 1800])
        self.assertEqual(hinted, 3000)

    def test_backoff_skips_github_but_never_recovery(self) -> None:
        busy = DEPLOY.GitHubBusy("GitHub returned HTTP 429 (rate limited)", time.time() + 600)
        with patch.object(DEPLOY, "find_candidate", side_effect=busy), patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.run_once(False), 1)
        self.assertEqual(self.poll()["errors"], 1)
        with patch.object(DEPLOY, "recover_interrupted", return_value=None) as recovering, \
                patch.object(DEPLOY, "find_candidate") as finding, patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.run_once(False), 0)
        recovering.assert_called_once()
        finding.assert_not_called()

    def test_success_after_errors_clears_the_backoff(self) -> None:
        DEPLOY.write_poll({"errors": 3, "retry_at": 0})
        with patch.object(DEPLOY, "find_candidate", return_value=None), \
                patch.object(DEPLOY, "runs_fingerprint", return_value="k"), \
                patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.run_once(False), 0)
        self.assertNotIn("errors", self.poll())

    def test_idle_fingerprint_skips_the_scan_until_runs_change_or_it_expires(self) -> None:
        fingerprints = iter(["k", "k", "k2"])
        with patch.object(DEPLOY, "runs_fingerprint", side_effect=lambda *_: next(fingerprints)), \
                patch.object(DEPLOY, "find_candidate", return_value=None) as finding, \
                patch.object(DEPLOY, "log") as log:
            DEPLOY.deploy(False)
            log.reset_mock()
            DEPLOY.deploy(False)
            self.assertEqual(finding.call_count, 1)
            log.assert_not_called()
            DEPLOY.deploy(False)
            self.assertEqual(finding.call_count, 2)
        DEPLOY.write_poll({**self.poll(), "idle_until": time.time() - 1})
        with patch.object(DEPLOY, "runs_fingerprint", return_value="k2"), \
                patch.object(DEPLOY, "find_candidate", return_value=None) as finding, \
                patch.object(DEPLOY, "log"):
            DEPLOY.deploy(False)
        finding.assert_called_once()

    def test_dry_run_ignores_and_keeps_poll_state(self) -> None:
        DEPLOY.write_poll({"errors": 1, "retry_at": time.time() + 600})
        with patch.object(DEPLOY, "find_candidate", return_value=None) as finding, \
                patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.run_once(True), 0)
        finding.assert_called_once()
        self.assertEqual(self.poll()["errors"], 1)

    def test_corrupt_poll_state_means_no_backoff(self) -> None:
        self.state.mkdir(parents=True, exist_ok=True)
        (self.state / DEPLOY.POLL_NAME).write_text("{not json")
        with patch.object(DEPLOY, "find_candidate", return_value=None) as finding, \
                patch.object(DEPLOY, "log"):
            DEPLOY.deploy(False)
        finding.assert_called_once()

    def test_fingerprint_is_current_commit_plus_newest_run_attempts(self) -> None:
        runs = {"workflow_runs": [{"id": 5, "run_attempt": 2}, {"id": 4}]}
        with patch.object(DEPLOY, "github", return_value=runs) as calling:
            self.assertEqual(REAL_RUNS_FINGERPRINT("t", CURRENT), f"{CURRENT}:5.2,4.1")
        self.assertIn(f"per_page={DEPLOY.FINGERPRINT_RUNS}", calling.call_args.args[0])


class GitHubHintAndLogTests(unittest.TestCase):
    def test_retry_hints(self) -> None:
        with patch.object(DEPLOY.time, "time", return_value=100.0):
            self.assertEqual(DEPLOY.github_retry_at({"Retry-After": "30"}), 130.0)
        self.assertEqual(DEPLOY.github_retry_at(
            {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "5000"}), 5000.0)
        self.assertIsNone(DEPLOY.github_retry_at(
            {"X-RateLimit-Remaining": "12", "X-RateLimit-Reset": "5000"}))
        self.assertIsNone(DEPLOY.github_retry_at(None))

    def test_journal_lines_carry_priority_and_fields(self) -> None:
        with patch.dict(os.environ, {"JOURNAL_STREAM": "8:1"}), \
                patch("builtins.print") as printing:
            DEPLOY.log("rolled back", "error", sha="abc", detail="two words", skipped=None)
        self.assertEqual(printing.call_args.args[0],
                         '<3>rolled back sha=abc detail="two words"')
        with patch.dict(os.environ, {}, clear=True), patch("builtins.print") as printing:
            DEPLOY.log("up to date")
        self.assertEqual(printing.call_args.args[0], "up to date")


class ReviewFixTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="kawave-deploy-test-")
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name)
        app_root, _ = make_app_root(base)
        for name, value in (("APP_ROOT", app_root), ("STATE_DIR", base / "state"),
                            ("TOKEN_FILE", base / "token")):
            patcher = patch.object(DEPLOY, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.state = base / "state"

    def test_backoff_keeps_growing_when_a_found_candidate_keeps_failing(self) -> None:
        DEPLOY.write_poll({"errors": 3, "retry_at": 0})
        candidate = {"sha": SHA, "run_id": 2, "artifact": {"id": 9}}
        with patch.object(DEPLOY, "find_candidate", return_value=candidate), \
                patch.object(DEPLOY, "prepare", side_effect=DeployErrorAlias("backup failed")), \
                patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.run_once(False), 1)
        self.assertEqual(json.loads((self.state / DEPLOY.POLL_NAME).read_text())["errors"], 4)

    def test_unexpected_errors_back_off_instead_of_crashing(self) -> None:
        with patch.object(DEPLOY, "find_candidate", side_effect=RuntimeError("surprise")), \
                patch.object(DEPLOY, "log"):
            self.assertEqual(DEPLOY.run_once(False), 1)
        self.assertEqual(json.loads((self.state / DEPLOY.POLL_NAME).read_text())["errors"], 1)

    def test_truncated_github_answer_is_a_deploy_error(self) -> None:
        import http.client
        with patch.object(DEPLOY, "_github", side_effect=http.client.IncompleteRead(b"")), \
                self.assertRaisesRegex(DEPLOY.DeployError, "IncompleteRead"):
            DEPLOY.github("/repos/x/y?per_page=1", "t")

    def test_a_hung_command_times_out(self) -> None:
        import subprocess
        with patch.object(DEPLOY.subprocess, "run",
                          side_effect=subprocess.TimeoutExpired(["systemctl"], 90)), \
                self.assertRaisesRegex(DEPLOY.DeployError, "timed out after 90s"):
            DEPLOY.run(["systemctl", "restart", "x"], timeout=90)


DeployErrorAlias = DEPLOY.DeployError

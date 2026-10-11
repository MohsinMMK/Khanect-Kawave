import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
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


if __name__ == "__main__":
    unittest.main()

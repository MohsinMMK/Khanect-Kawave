import hashlib
import importlib.util
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch


SPEC = importlib.util.spec_from_file_location(
    "package_release", Path(__file__).resolve().parents[1] / "package-release.py"
)
assert SPEC is not None and SPEC.loader is not None
PACKAGE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PACKAGE)


class PackageReleaseTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory(prefix="kawave-package-test-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        (self.root / "frontend" / "dist").mkdir(parents=True)
        (self.root / "frontend" / "dist" / "index.html").write_text("<html>build</html>")
        binaries = self.root / "backend" / "target" / "release"
        binaries.mkdir(parents=True)
        for binary in ["khanect-api", "khanect-bootstrap", "khanect-migrate-business"]:
            (binaries / binary).write_bytes(b"compiled test fixture")
        (self.root / "backend" / ".env").write_text("private fixture configuration")
        (self.root / "local-backups").mkdir()
        (self.root / "local-backups" / "business.sql").write_text("private fixture data")
        self.destination = self.root / "release.tar.gz"

    def package(self) -> None:
        with patch.object(PACKAGE.subprocess, "check_output", return_value="a" * 40):
            PACKAGE.package_release(self.root, self.destination)

    def test_archive_contains_only_build_outputs_with_correct_hashes(self) -> None:
        self.package()
        with tarfile.open(self.destination) as archive:
            names = {member.name for member in archive if member.isfile()}
            self.assertEqual(names, {"manifest.json", "frontend/index.html",
                                     "bin/khanect-api", "bin/khanect-bootstrap",
                                     "bin/khanect-migrate-business"})
            manifest_file = archive.extractfile("manifest.json")
            assert manifest_file is not None
            manifest = json.load(manifest_file)
            self.assertEqual(manifest["source_commit"], "a" * 40)
            for name, expected_hash in manifest["files"].items():
                asset = archive.extractfile(name)
                assert asset is not None
                self.assertEqual(hashlib.sha256(asset.read()).hexdigest(), expected_hash)

    def test_symlink_cannot_copy_private_configuration_into_release(self) -> None:
        (self.root / "frontend" / "dist" / "leaked.txt").symlink_to(
            self.root / "backend" / ".env"
        )
        with self.assertRaisesRegex(ValueError, "must not be symlinks"):
            self.package()
        self.assertFalse(self.destination.exists())

    def test_existing_release_is_never_overwritten(self) -> None:
        self.destination.write_bytes(b"preserved")
        with self.assertRaises(FileExistsError):
            self.package()
        self.assertEqual(self.destination.read_bytes(), b"preserved")

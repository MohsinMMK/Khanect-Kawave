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
        for binary in ["khanect-api", "khanect-bootstrap", "khanect-migrate-business",
                       "khanect-shop-access", "khanect-console"]:
            (binaries / binary).write_bytes(b"compiled test fixture")
        for folder, name in (("migrations", "0082_pos_held_carts.sql"),
                             ("control_migrations", "0006_business_access.sql")):
            (self.root / "backend" / folder).mkdir()
            (self.root / "backend" / folder / name).write_text(f"-- {name}\n")
        (self.root / "backend" / ".env").write_text("private fixture configuration")
        (self.root / "local-backups").mkdir()
        (self.root / "local-backups" / "business.sql").write_text("private fixture data")
        self.destination = self.root / "release.tar.gz"

    def package(self) -> None:
        with patch.object(PACKAGE.subprocess, "check_output", return_value="a" * 40):
            PACKAGE.package_release(self.root, self.destination)

    def test_binaries_come_from_the_ci_build_cache_when_set(self) -> None:
        cache = self.root / "ci-cache"
        (self.root / "backend" / "target").rename(cache)
        with patch.dict(PACKAGE.os.environ, {"CARGO_TARGET_DIR": str(cache)}):
            self.package()
        with tarfile.open(self.destination) as archive:
            self.assertIn("bin/khanect-api", archive.getnames())

    def test_archive_contains_only_build_outputs_with_correct_hashes(self) -> None:
        self.package()
        with tarfile.open(self.destination) as archive:
            names = {member.name for member in archive if member.isfile()}
            self.assertEqual(names, {"manifest.json", "frontend/index.html",
                                     "bin/khanect-api", "bin/khanect-bootstrap",
                                     "bin/khanect-migrate-business",
                                     "bin/khanect-shop-access",
                                     "bin/khanect-console"})
            manifest_file = archive.extractfile("manifest.json")
            assert manifest_file is not None
            manifest = json.load(manifest_file)
            self.assertEqual(manifest["source_commit"], "a" * 40)
            for name, expected_hash in manifest["files"].items():
                asset = archive.extractfile(name)
                assert asset is not None
                self.assertEqual(hashlib.sha256(asset.read()).hexdigest(), expected_hash)

    def test_manifest_lists_migrations_with_sqlx_checksums(self) -> None:
        self.package()
        with tarfile.open(self.destination) as archive:
            manifest_file = archive.extractfile("manifest.json")
            assert manifest_file is not None
            migrations = json.load(manifest_file)["migrations"]
        self.assertEqual(migrations["business"], [{
            "version": 82, "name": "0082_pos_held_carts.sql",
            "sha384": hashlib.sha384(b"-- 0082_pos_held_carts.sql\n").hexdigest(),
        }])
        self.assertEqual([m["version"] for m in migrations["control"]], [6])

    def test_missing_migrations_refuse_packaging(self) -> None:
        for path in (self.root / "backend" / "control_migrations").iterdir():
            path.unlink()
        with self.assertRaisesRegex(FileNotFoundError, "control_migrations"):
            self.package()
        self.assertFalse(self.destination.exists())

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

    def stage(self) -> Path:
        handoff = self.root / "handoff" / "123-release"
        with patch.object(PACKAGE.subprocess, "check_output", return_value="a" * 40):
            PACKAGE.stage_binaries(self.root, handoff)
        return handoff

    def package_staged(self, handoff: Path, commit: str = "a" * 40) -> None:
        with patch.object(PACKAGE.subprocess, "check_output", return_value=commit):
            PACKAGE.package_release(self.root, self.destination,
                                    PACKAGE.staged_binaries(self.root, handoff))

    def test_staged_binaries_package_without_the_build_cache(self) -> None:
        handoff = self.stage()
        for binary in (self.root / "backend" / "target" / "release").iterdir():
            binary.write_bytes(b"a later build in the cache")
        self.package_staged(handoff)
        with tarfile.open(self.destination) as archive:
            asset = archive.extractfile("bin/khanect-api")
            assert asset is not None
            self.assertEqual(asset.read(), b"compiled test fixture")

    def test_archive_modes_do_not_depend_on_the_staged_files(self) -> None:
        handoff = self.stage()
        # A GitHub artifact download leaves the binaries without their executable bit.
        for binary in (handoff / "release").iterdir():
            binary.chmod(0o600)
        (self.root / "frontend" / "dist" / "index.html").chmod(0o600)
        self.package_staged(handoff)
        with tarfile.open(self.destination) as archive:
            modes = {member.name: member.mode for member in archive if member.isfile()}
            directories = {member.mode for member in archive if member.isdir()}
        self.assertEqual({modes[name] for name in modes if name.startswith("bin/")}, {0o755})
        self.assertEqual(modes["frontend/index.html"], 0o644)
        self.assertEqual(modes["manifest.json"], 0o644)
        self.assertEqual(directories, {0o755})

    def test_staged_binaries_from_another_commit_are_refused(self) -> None:
        handoff = self.stage()
        with self.assertRaisesRegex(ValueError, "different source commit"):
            self.package_staged(handoff, commit="b" * 40)
        self.assertFalse(self.destination.exists())

    def test_changed_staged_binary_is_refused(self) -> None:
        handoff = self.stage()
        (handoff / "release" / "khanect-console").write_bytes(b"tampered")
        with self.assertRaisesRegex(ValueError, "checksum differs: khanect-console"):
            self.package_staged(handoff)
        self.assertFalse(self.destination.exists())

    def test_staging_never_overwrites_a_handoff(self) -> None:
        handoff = self.stage()
        with self.assertRaises(FileExistsError):
            with patch.object(PACKAGE.subprocess, "check_output", return_value="a" * 40):
                PACKAGE.stage_binaries(self.root, handoff)

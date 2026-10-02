from __future__ import annotations

import os
import stat
import subprocess
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "seed-brand-logos.sh"


def run_preview(fixture: Path) -> subprocess.CompletedProcess[str]:
    env = dict(os.environ, MOBITRON_LOGOS=str(fixture))
    return subprocess.run(
        ["bash", str(SCRIPT)],
        capture_output=True,
        text=True,
        env=env,
        timeout=60,
    )


class SeedBrandLogosTest(unittest.TestCase):
    def setUp(self) -> None:
        self.fixture = Path(self._tmp_dir()) / "logos"
        self.fixture.mkdir(parents=True)
        files = {
            "apple.png": b"\x89PNG-fake",
            "logos-apple.svg": b"<svg/>",
            "apple.tmp": b"residue",
            "boat.webp": b"RIFF-fake",
            "notes.txt": b"not a logo",
        }
        for name, data in files.items():
            (self.fixture / name).write_bytes(data)
        try:
            os.symlink(
                str(self.fixture / "apple.png"), str(self.fixture / "evil.png")
            )
        except OSError:
            pass

    def _tmp_dir(self) -> str:
        import tempfile

        self.addCleanup(
            lambda: __import__("shutil").rmtree(self._dir, ignore_errors=True)
        )
        self._dir = tempfile.mkdtemp(prefix="seed-logos-")
        return self._dir

    def test_prefix_dedupe_format_priority_and_tmp_exclusion(self) -> None:
        result = run_preview(self.fixture)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Apple -> logos-apple.svg (rasterize to PNG)", result.stdout)
        self.assertNotIn("apple.png", result.stdout)
        self.assertNotIn(".tmp", result.stdout)
        self.assertNotIn("notes.txt", result.stdout)
        self.assertIn("Boat -> boat.webp", result.stdout)
        self.assertIn("Preview only", result.stdout)

    def test_symlink_is_skipped(self) -> None:
        link = self.fixture / "evil.png"
        if not link.is_symlink():
            self.skipTest("symlinks unavailable")
        result = run_preview(self.fixture)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("evil.png", result.stdout)

    def test_preview_writes_nothing(self) -> None:
        before = sorted(p.name for p in self.fixture.iterdir())
        run_preview(self.fixture)
        after = sorted(p.name for p in self.fixture.iterdir())
        self.assertEqual(before, after)


if __name__ == "__main__":
    unittest.main()

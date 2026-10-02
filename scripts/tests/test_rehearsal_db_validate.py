from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path
from types import ModuleType


def load_validator() -> ModuleType:
    path = Path(__file__).resolve().parents[1] / "rehearsal-db-validate.py"
    specification = importlib.util.spec_from_file_location("rehearsal_db_validate", path)
    if specification is None or specification.loader is None:
        raise RuntimeError("could not load rehearsal validator")
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    return module


VALIDATOR = load_validator()


class RehearsalDatabaseValidationTests(unittest.TestCase):
    def test_accepts_exact_loopback_source(self) -> None:
        VALIDATOR.validate_url(
            "postgres://user:password@127.0.0.1:55436/khanect_rehearsal_source_guard",
            "khanect_rehearsal_source_guard",
            "55436",
        )

    def test_rejects_remote_host(self) -> None:
        with self.assertRaisesRegex(ValueError, "loopback"):
            VALIDATOR.validate_url(
                "postgres://user:password@db.example.test:55436/khanect_rehearsal_source_guard",
                "khanect_rehearsal_source_guard",
                "55436",
            )

    def test_rejects_connection_query_overrides(self) -> None:
        with self.assertRaisesRegex(ValueError, "query parameters"):
            VALIDATOR.validate_url(
                "postgres://user:password@127.0.0.1:55436/khanect_rehearsal_source_guard?host=db.example.test",
                "khanect_rehearsal_source_guard",
                "55436",
            )

    def test_rejects_user_and_nonisolated_ports(self) -> None:
        for port in ("5433", "54999", "56000"):
            with self.subTest(port=port), self.assertRaisesRegex(ValueError, "55000-55999"):
                VALIDATOR.validate_url(
                    f"postgres://user:password@127.0.0.1:{port}/khanect_rehearsal_source_guard",
                    "khanect_rehearsal_source_guard",
                    port,
                )

    def test_rejects_name_and_port_mismatch(self) -> None:
        with self.assertRaisesRegex(ValueError, "database does not match"):
            VALIDATOR.validate_url(
                "postgres://user:password@127.0.0.1:55436/khanect_rehearsal_source_other",
                "khanect_rehearsal_source_guard",
                "55436",
            )
        with self.assertRaisesRegex(ValueError, "port does not match"):
            VALIDATOR.validate_url(
                "postgres://user:password@127.0.0.1:55437/khanect_rehearsal_source_guard",
                "khanect_rehearsal_source_guard",
                "55436",
            )


if __name__ == "__main__":
    unittest.main()

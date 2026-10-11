"""CI routing, required-gate, real Git history, shard and local-command regressions."""

import copy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]


def module(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / f"scripts/{name}.py")
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


planner, gate, shards = module("ci-plan"), module("ci-gate"), module("ci-shards")


def entry(path, status="M"):
    return {"status": status, "paths": [path]}


class RoutingTests(unittest.TestCase):
    def test_docs_frontend_and_leaf_backend(self):
        docs = planner.classify([entry("docs/status.md")])
        self.assertFalse(docs["full"])
        self.assertFalse(docs["frontend"])
        self.assertTrue(docs["security"])
        ui = planner.classify([entry("frontend/src/features/purchases/purchases-workspace.tsx")])
        self.assertTrue(ui["frontend"])
        self.assertFalse(ui["backend"])
        media = planner.classify([entry("backend/src/domain/catalog_media.rs")])
        self.assertTrue(media["backend"])
        self.assertTrue(media["integration"])
        self.assertFalse(media["full"])
        self.assertIn(planner.MEDIA_ISOLATION_TEST, media["integration_tests"])
        self.assertTrue(all(name.startswith("live_tests_catalog_media::") or name == planner.MEDIA_ISOLATION_TEST for name in media["integration_tests"]))

    def test_shared_critical_renderer_configuration_and_unknown_fail_full(self):
        for path in (
            "frontend/src/components/device-identifier-input.tsx", "frontend/src/lib/http.ts",
            "frontend/src/lib/money.ts", "frontend/src/features/documents/invoice-print.tsx",
            "frontend/src/features/auth/login-form.tsx", "frontend/src/features/settings/settings-business-team.tsx",
            "frontend/src/features/settings/settings-capabilities.tsx", "frontend/src/routes/_app/settings.tsx",
            "frontend/src/features/onboarding/start.tsx", "frontend/src/features/unknown-family/new.tsx",
            "frontend/src/routes/_app/documents/$documentId.tsx", "frontend/src/features/money/money-workspace.tsx",
            "frontend/src/features/accounting/accounting-workspace.tsx",
            "backend/src/auth/mod.rs", "backend/src/tenancy.rs", "backend/src/money.rs",
            "backend/src/domain/ledger.rs", "backend/src/domain/transaction_date.rs",
            "backend/migrations/9999_new.sql", "backend/Cargo.lock", "backend/Cargo.toml",
            "frontend/pnpm-lock.yaml", "frontend/package.json", "frontend/vite.config.ts",
            "scripts/ci-plan.py", ".github/workflows/verify.yml", "AGENTS.md",
            "DESIGN.md", "docs/document-contract.md", "docs/policies.md", "docs/new-unknown.md", "new-unknown-file",
        ):
            with self.subTest(path=path):
                plan = planner.classify([entry(path)])
                self.assertTrue(plan["full"])
                self.assertTrue(all(plan[key] for key in ("frontend", "backend", "integration", "security", "python")))

    def test_renames_deletions_and_combined_routes(self):
        parsed = planner.parse_diff(b"R100\0docs/old name.md\0frontend/src/features/catalog/new.tsx\0D\0docs/gone.md\0")
        self.assertEqual(len(parsed[0]["paths"]), 2)
        self.assertTrue(planner.classify(parsed)["full"])
        plan = planner.classify([entry("frontend/src/features/catalog/a.tsx"), entry("backend/src/http/catalog_media.rs")])
        self.assertTrue(plan["frontend"])
        self.assertTrue(plan["backend"])
        self.assertFalse(plan["full"])
        with self.assertRaises(ValueError):
            planner.parse_diff(b"M\0../bad\0")
        with self.assertRaises(ValueError):
            planner.parse_diff(b"M\0unfinished")

    def test_trusted_events_and_unavailable_history_require_full(self):
        self.assertTrue(planner.plan_for_event("workflow_dispatch", {})["full"])
        self.assertTrue(planner.plan_for_event("push", {"before": "0" * 40, "after": "a" * 40})["full"])
        with patch.object(planner, "git", side_effect=subprocess.CalledProcessError(1, "git")):
            plan = planner.plan_for_event("pull_request", {"pull_request": {"base": {"sha": "a" * 40}, "head": {"sha": "b" * 40}}})
            self.assertTrue(plan["full"])
        with self.assertRaises(ValueError):
            planner.plan_for_event("push", {"before": "--bad", "after": "a" * 40})


    def test_new_paths_are_full_and_multiple_merge_bases_are_full(self):
        self.assertTrue(planner.classify([entry("frontend/src/features/catalog/new.tsx", "A")])["full"])
        payload = {"pull_request": {"base": {"sha": "a" * 40}, "head": {"sha": "b" * 40}}}
        for bases in (("c" * 40) + "\n" + ("d" * 40) + "\n", "invalid\n"):
            with patch.object(planner, "git", return_value=bases.encode()) as compare:
                self.assertTrue(planner.plan_for_event("pull_request", payload)["full"])
                compare.assert_called_once_with("merge-base", "--all", "a" * 40, "b" * 40)

    def test_merge_group_full_gate_and_release_event_ref_allowlist(self):
        with patch.object(planner, "git") as compare:
            plan = planner.plan_for_event("merge_group", {"action": "checks_requested"})
            self.assertTrue(plan["full"])
            self.assertFalse(plan["release"])
            compare.assert_not_called()
        for event, ref, expected in (
            ("push", "refs/heads/main", True), ("push", "refs/tags/v1.2.3", True),
            ("workflow_dispatch", "refs/heads/main", True), ("workflow_dispatch", "refs/heads/feature", False),
            ("pull_request", "refs/heads/main", False), ("merge_group", "refs/heads/main", False),
            ("merge_group", "refs/heads/gh-readonly-queue/main/pr-1", False), ("push", "refs/tags/other", False),
        ):
            with self.subTest(event=event, ref=ref):
                self.assertEqual(planner.release_allowed(event, ref), expected)


    def test_cli_exports_tested_release_policy(self):
        with tempfile.TemporaryDirectory() as directory:
            event_path = Path(directory) / "event.json"
            output_path = Path(directory) / "outputs"
            for event, payload, expected in (
                ("workflow_dispatch", {}, True),
                ("merge_group", {"action": "checks_requested"}, False),
            ):
                event_path.write_text(json.dumps(payload))
                if output_path.exists():
                    output_path.unlink()
                result = subprocess.run([
                    "python3", str(ROOT / "scripts/ci-plan.py"), "--event", event,
                    "--event-path", str(event_path), "--ref", "refs/heads/main",
                    "--github-output", str(output_path),
                ], capture_output=True, text=True, check=True)
                plan = json.loads(result.stdout)
                self.assertTrue(plan["full"])
                self.assertEqual(plan["release"], expected)
                self.assertIn("release=" + str(expected).lower() + "\n", output_path.read_text())


class GitHistoryTests(unittest.TestCase):
    def test_pr_uses_merge_base_push_is_full_and_local_includes_untracked(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            env = dict(os.environ, GIT_AUTHOR_NAME="CI test", GIT_COMMITTER_NAME="CI test",
                       GIT_AUTHOR_EMAIL="ci@example.test", GIT_COMMITTER_EMAIL="ci@example.test")

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=root, env=env, stderr=subprocess.DEVNULL).decode().strip()

            git("init", "-b", "main")
            (root / "README.md").write_text("base\n")
            (root / "frontend/src/features/catalog").mkdir(parents=True)
            (root / "frontend/src/features/catalog/new.tsx").write_text("export {}\n")
            git("add", ".")
            git("commit", "-m", "base")
            ancestor = git("rev-parse", "HEAD")
            git("checkout", "-b", "feature")
            (root / "frontend/src/features/catalog/new.tsx").write_text("export const changed = true\n")
            git("add", ".")
            git("commit", "-m", "ui")
            head = git("rev-parse", "HEAD")
            git("checkout", "main")
            (root / "README.md").write_text("changed on main\n")
            git("add", ".")
            git("commit", "-m", "main")
            base = git("rev-parse", "HEAD")
            tree = git("rev-parse", "HEAD^{tree}")
            left_merge = git("commit-tree", tree, "-p", head, "-p", base, "-m", "left merge")
            right_merge = git("commit-tree", tree, "-p", base, "-p", head, "-m", "right merge")
            with patch.object(planner, "ROOT", root):
                plan = planner.plan_for_event("pull_request", {"pull_request": {"base": {"sha": base}, "head": {"sha": head}}})
                self.assertFalse(plan["full"])
                self.assertEqual(plan["changes"], [entry("frontend/src/features/catalog/new.tsx", "M")])
                self.assertTrue(planner.plan_for_event("push", {"before": ancestor, "after": base})["full"])
                ambiguous = planner.plan_for_event("pull_request", {"pull_request": {"base": {"sha": left_merge}, "head": {"sha": right_merge}}})
                self.assertTrue(ambiguous["full"])
                self.assertIn("comparison has ambiguous or invalid merge bases", ambiguous["reasons"])
                (root / "unknown-untracked").write_text("new\n")
                self.assertTrue(planner.local_plan(base)["full"])


class GateTests(unittest.TestCase):
    def needs(self, plan):
        return {"plan": {"result": "success"}, **{
            key: {"result": "success" if plan[key] else "skipped"}
            for key in ("backend", "frontend", "python", "security", "integration")
        }}

    def test_selected_success_and_intentional_skips(self):
        for plan in (planner.classify([entry("docs/status.md")]), planner.classify([], trusted=True)):
            gate.validate(plan, self.needs(plan), "pull_request")

        full = planner.classify([], trusted=True)
        gate.validate(full, self.needs(full), "merge_group")

    def test_failure_cancel_missing_classifier_unexpected_skip_and_trusted_downgrade(self):
        plan = planner.classify([], trusted=True)
        for job in ("plan", "backend", "frontend", "python", "security", "integration"):
            for outcome in ("failure", "cancelled", "skipped"):
                with self.subTest(job=job, outcome=outcome):
                    needs = self.needs(plan)
                    needs[job]["result"] = outcome
                    with self.assertRaises(ValueError):
                        gate.validate(plan, needs)
        with self.assertRaises(ValueError):
            gate.validate(plan, {})
        docs = planner.classify([entry("docs/status.md")])
        for event in ("push", "workflow_dispatch", "merge_group"):
            with self.assertRaises(ValueError):
                gate.validate(docs, self.needs(docs), event)
        release_plan = planner.classify([], trusted=True)
        release_plan["release"] = True
        for event in ("pull_request", "merge_group"):
            with self.assertRaises(ValueError):
                gate.validate(release_plan, self.needs(release_plan), event)
        gate.validate(release_plan, self.needs(release_plan), "push")
        needs = self.needs(docs)
        needs["backend"]["result"] = "success"
        with self.assertRaises(ValueError):
            gate.validate(docs, needs)


class ShardTests(unittest.TestCase):
    def setUp(self):
        self.manifest = json.loads(planner.MANIFEST.read_text())
        self.names = [test["name"] for shard in self.manifest["shards"] for test in shard["tests"]]

    def test_exhaustive_partition_balanced_and_full_matrix(self):
        shards.validate_manifest(self.manifest, self.names)
        totals = [sum(test["estimated_seconds"] for test in shard["tests"]) for shard in self.manifest["shards"]]
        self.assertLess(max(totals) - min(totals), 3)
        self.assertEqual(len(self.names), 279)
        shards.validate_selection(planner.classify([], trusted=True), self.manifest, self.names)
        shards.validate_selection(planner.classify([entry("backend/src/domain/catalog_media.rs")]), self.manifest, self.names)

    def test_new_ignored_binary_target_fails_closed(self):
        binaries = [(["lib"], Path("/library")), (["bin"], Path("/cli"))]
        with patch.object(shards, "inventory", side_effect=[sorted(self.names), []]):
            self.assertEqual(shards.check_target_inventory(binaries)[1], sorted(self.names))
        with patch.object(shards, "inventory", side_effect=[sorted(self.names), ["new_cli::ignored"]]):
            with self.assertRaises(ValueError):
                shards.check_target_inventory(binaries)

    def test_missing_duplicate_obsolete_empty_and_missing_matrix_fail(self):
        with self.assertRaises(ValueError):
            shards.validate_manifest(self.manifest, self.names + ["new::test"])
        with self.assertRaises(ValueError):
            shards.validate_manifest(self.manifest, self.names[:-1])
        changed = copy.deepcopy(self.manifest)
        changed["shards"][0]["tests"].append(changed["shards"][1]["tests"][0])
        with self.assertRaises(ValueError):
            shards.validate_manifest(changed, self.names)
        plan = planner.classify([], trusted=True)
        plan["matrix"]["include"].pop()
        with self.assertRaises(ValueError):
            shards.validate_selection(plan, self.manifest, self.names)
        plan = planner.classify([], trusted=True)
        plan["integration_tests"].pop()
        with self.assertRaises(ValueError):
            shards.validate_selection(plan, self.manifest, self.names)

    def test_runner_rejects_zero_tests_and_nonzero_exit(self):
        name = self.manifest["shards"][0]["tests"][0]["name"]
        plan = planner.classify([], trusted=True)
        plan["full"] = False
        plan["integration_tests"] = [name]
        plan["matrix"] = {"include": [{"shard": 0}]}
        for code, output in ((0, "test result: ok. 0 passed; 0 failed; 0 ignored;"), (1, "failed")):
            with patch.object(shards, "load_artifact", return_value=(Path("/unused"), sorted(self.names))), \
                 patch.object(shards.subprocess, "run", return_value=subprocess.CompletedProcess([], code, stdout=output)):
                with self.assertRaises(ValueError):
                    shards.run_shard(Path("/unused"), 0, plan)


class LocalCommandTests(unittest.TestCase):
    def test_malformed_focused_plan_stops_before_any_lane(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "scripts").mkdir()
            (root / "scripts/verify-local.sh").write_text((ROOT / "scripts/verify-local.sh").read_text())
            (root / "scripts/ci-plan.py").write_text('print("{}")\n')
            marker = root / "lane-started"
            (root / "scripts/ci-checks.sh").write_text(f'#!/bin/bash\ntouch "{marker}"\n')
            result = subprocess.run(["bash", str(root / "scripts/verify-local.sh"), "focused", "HEAD"], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(marker.exists())

    def test_quick_lanes_concurrent_full_order_and_first_failure_stop(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "scripts").mkdir()
            (root / "backend").mkdir()
            (root / "frontend").mkdir()
            (root / "bin").mkdir()
            for name in ("verify-local.sh", "ci-checks.sh"):
                (root / "scripts" / name).write_text((ROOT / "scripts" / name).read_text())
            for tool in ("cargo", "pnpm", "python3"):
                binary = root / "bin" / tool
                binary.write_text('#!/bin/bash\nprintf "%s %s\\n" "${0##*/}" "$*" >> "$CI_COMMAND_LOG"\n'
                                  'if [[ "$*" == "${CI_FAIL_COMMAND:-never}" ]]; then exit 9; fi\n')
                binary.chmod(0o700)
            renderer = root / "chrome"
            renderer.write_text("#!/bin/bash\nexit 0\n")
            renderer.chmod(0o700)
            log = root / "commands"
            env = dict(os.environ, PATH=str(root / "bin") + os.pathsep + os.environ["PATH"],
                       CI_COMMAND_LOG=str(log), KHANECT_DOCUMENT_RENDERER_EXECUTABLE=str(renderer),
                       KHANECT_DOCUMENT_PDF_EVIDENCE_DIR=str(root / "pdf"))
            script = root / "scripts/verify-local.sh"
            quick = subprocess.run(["bash", str(script)], env=env, capture_output=True)
            self.assertEqual(quick.returncode, 0)
            quick_commands = log.read_text().splitlines()
            # Quick lanes run concurrently; each lane keeps its own order.
            self.assertEqual([command for command in quick_commands if command.startswith("cargo")],
                             ["cargo fmt --all -- --check", "cargo clippy --locked --all-targets -- -D warnings", "cargo test --locked"])
            self.assertIn("pnpm run typecheck", quick_commands)
            self.assertIn("pnpm run build", quick_commands)
            self.assertFalse(any("audit" in command or "--ignored" in command for command in quick_commands))
            log.unlink()
            full = subprocess.run(["bash", str(script), "full"], env=env, capture_output=True)
            self.assertEqual(full.returncode, 0)
            full_commands = log.read_text().splitlines()
            self.assertEqual(full_commands[3:5], ["cargo audit", "cargo test --locked -- --ignored --test-threads=1"])
            self.assertIn("pnpm audit --json", full_commands)
            self.assertEqual(sum("--ignored" in command for command in full_commands), 1)
            log.unlink()
            env["CI_FAIL_COMMAND"] = "clippy --locked --all-targets -- -D warnings"
            failed = subprocess.run(["bash", str(script)], env=env, capture_output=True)
            self.assertEqual(failed.returncode, 1)
            failed_commands = log.read_text().splitlines()
            # The failing lane stops at its first failure; the other lanes still report.
            self.assertEqual([command for command in failed_commands if command.startswith("cargo")],
                             ["cargo fmt --all -- --check", "cargo clippy --locked --all-targets -- -D warnings"])
            self.assertIn("pnpm run build", failed_commands)
            self.assertIn(b"backend=9", failed.stdout)
            log.unlink()
            failed_full = subprocess.run(["bash", str(script), "full"], env=env, capture_output=True)
            self.assertEqual(failed_full.returncode, 9)
            self.assertEqual(len(log.read_text().splitlines()), 2)

    def test_help_bad_arguments_and_renderer_preflight_do_not_start_checks(self):
        script = ROOT / "scripts/verify-local.sh"
        result = subprocess.run(["bash", str(script), "--help"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0)
        self.assertIn("focused BASE", result.stdout)
        for args in (("focused",), ("quick", "extra"), ("full", "extra"), ("unknown",)):
            self.assertEqual(subprocess.run(["bash", str(script), *args], capture_output=True).returncode, 2)
        env = dict(os.environ, KHANECT_DOCUMENT_RENDERER_EXECUTABLE="relative/chrome")
        result = subprocess.run(["bash", str(script), "full"], env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("regular Chrome", result.stderr)


if __name__ == "__main__":
    unittest.main()

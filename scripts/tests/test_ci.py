"""CI routing, required-gate, real Git history, shard and local-command regressions."""

import copy
import importlib.util
import json
import os
import re
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
# Git exports GIT_DIR and friends to hooks (pre-push runs these tests). Left in place, they point the
# temporary repositories below, and the planner's own git calls, at this repository instead.
for _key in subprocess.check_output(["git", "rev-parse", "--local-env-vars"], text=True).split():
    os.environ.pop(_key, None)


def module(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / f"scripts/{name}.py")
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


planner, gate, shards = module("ci-plan"), module("ci-gate"), module("ci-shards")


def scratch_git_env():
    return dict(os.environ, GIT_AUTHOR_NAME="CI test", GIT_COMMITTER_NAME="CI test",
                GIT_AUTHOR_EMAIL="ci@example.test", GIT_COMMITTER_EMAIL="ci@example.test")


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
            "frontend/src/features/settings/settings-capabilities.tsx", "frontend/src/routes/_app/settings/$section.tsx",
            "frontend/src/features/onboarding/start.tsx", "frontend/src/features/unknown-family/new.tsx",
            "frontend/src/routes/_app/documents/$documentId.tsx", "frontend/src/features/money/money-workspace.tsx",
            "frontend/src/features/accounting/accounting-workspace.tsx",
            "backend/src/auth/mod.rs", "backend/src/tenancy.rs", "backend/src/money.rs",
            "backend/src/domain/ledger.rs", "backend/src/domain/transaction_date.rs",
            "backend/migrations/9999_new.sql", "backend/Cargo.lock", "backend/Cargo.toml",
            "frontend/pnpm-lock.yaml", "frontend/package.json", "frontend/vite.config.ts",
            "scripts/ci-plan.py", "scripts/ci-gate.py", ".github/workflows/verify.yml",
            "DESIGN.md", "docs/fixture.json", "backend/build.rs", "new-unknown-file",
        ):
            with self.subTest(path=path):
                plan = planner.classify([entry(path)])
                self.assertTrue(plan["full"])
                self.assertTrue(all(plan[key] for key in ("frontend", "backend", "integration", "security", "python")))

    def test_prose_never_selects_checks_but_design_rules_do(self):
        for paths in (["docs/product.md"], ["docs/policies.md", "docs/specs/quotes.md"], ["AGENTS.md"],
                      ["README.md"]):
            for status in ("M", "A", "D"):
                with self.subTest(paths=paths, status=status):
                    plan = planner.classify([entry(path, status) for path in paths])
                    self.assertFalse(any(plan[key] for key in ("full", "frontend", "backend", "integration")))
        self.assertFalse(planner.classify([{"status": "R100", "paths": ["docs/a.md", "docs/b.md"]}])["full"])
        self.assertTrue(planner.classify([entry("DESIGN.md")])["full"])
        self.assertTrue(planner.classify([{"status": "R100", "paths": ["docs/a.md", "scripts/a.py"]}])["full"])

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
            env = scratch_git_env()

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


class DocsOnlyPushTests(unittest.TestCase):
    """Main pushes compare with the last successful main run, never just `before`."""

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.env = scratch_git_env()
        self.git("init", "-b", "main")
        self.commits = {}
        for name, path in (("validated", "backend/src/lib.rs"), ("code", "backend/src/lib.rs"),
                           ("docs", "docs/product.md"), ("more_docs", "AGENTS.md")):
            (self.root / path).parent.mkdir(parents=True, exist_ok=True)
            (self.root / path).write_text(name + "\n")
            self.git("add", ".")
            self.git("commit", "-m", name)
            self.commits[name] = self.git("rev-parse", "HEAD")
        patcher = patch.object(planner, "ROOT", self.root)
        patcher.start()
        self.addCleanup(patcher.stop)

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, env=self.env,
                                       stderr=subprocess.DEVNULL).decode().strip()

    def push(self, before, after, validated, ref="refs/heads/main"):
        payload = {"before": self.commits[before], "after": self.commits[after], "ref": ref}
        return planner.plan_for_event("push", payload, lambda head: validated and self.commits[validated])

    def test_docs_since_validated_main_skip_code_lanes_and_pass_the_gate(self):
        plan = self.push("code", "more_docs", "code")
        self.assertTrue(plan["docs_only"])
        self.assertFalse(any(plan[key] for key in ("full", "frontend", "backend", "integration", "release")))
        self.assertEqual(plan["reasons"], ["docs-only since validated main " + self.commits["code"]])
        gate.validate(plan, GateTests.needs(plan), "push")
        for event in ("workflow_dispatch", "merge_group", "pull_request"):
            with self.subTest(event=event), self.assertRaises(ValueError):
                gate.validate(plan, GateTests.needs(plan), event)

    def test_cancelled_code_run_unknown_history_and_tags_stay_full(self):
        # `code`'s own run was cancelled by the docs push, so the last success is `validated`.
        self.assertTrue(self.push("code", "docs", "validated")["full"])
        self.assertTrue(self.push("docs", "more_docs", None)["full"])
        self.assertTrue(self.push("docs", "more_docs", "code", ref="refs/tags/v1.0.0")["full"])
        self.assertTrue(self.push("docs", "more_docs", "code", ref="refs/heads/feature")["full"])
        plan = planner.plan_for_event("push", {"before": self.commits["docs"], "after": self.commits["more_docs"],
                                               "ref": "refs/heads/main"}, lambda head: head)
        self.assertTrue(plan["full"])  # An empty comparison is never treated as prose.

    def test_last_validated_main_reads_successful_ancestor_runs_only(self):
        runs = [{"head_sha": self.commits["more_docs"], "conclusion": "success"},  # head itself
                {"head_sha": "f" * 40, "conclusion": "success"},  # not in this history
                {"head_sha": self.commits["docs"], "conclusion": "failure"},
                {"head_sha": self.commits["code"], "conclusion": "success"}]
        environ = {"GITHUB_TOKEN": "token", "GITHUB_REPOSITORY": "owner/repo",
                   "GITHUB_WORKFLOW_REF": "owner/repo/.github/workflows/verify.yml@refs/heads/main"}

        class Response:
            def __init__(self, body):
                self.body = body

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self, *args):
                return self.body

        with patch.object(planner.urllib.request, "urlopen",
                          return_value=Response(json.dumps({"workflow_runs": runs}).encode())) as fetch:
            self.assertEqual(planner.last_validated_main(self.commits["more_docs"], environ), self.commits["code"])
            self.assertIn("/actions/workflows/verify.yml/runs?branch=main&event=push&status=success",
                          fetch.call_args.args[0].full_url)
        with patch.object(planner.urllib.request, "urlopen", side_effect=OSError("offline")):
            self.assertIsNone(planner.last_validated_main(self.commits["more_docs"], environ))
        for missing in ("GITHUB_TOKEN", "GITHUB_WORKFLOW_REF"):
            with self.subTest(missing=missing):
                self.assertIsNone(planner.last_validated_main(
                    self.commits["more_docs"], {k: v for k, v in environ.items() if k != missing}))


class GateTests(unittest.TestCase):
    @staticmethod
    def needs(plan):
        return {"plan": {"result": "success"}, **{
            job: {"result": "success" if plan[flag] else "skipped"}
            for job, flag in gate.JOB_FLAGS.items()
        }}

    def test_selected_success_and_intentional_skips(self):
        for plan in (planner.classify([entry("docs/status.md")]), planner.classify([], trusted=True)):
            gate.validate(plan, self.needs(plan), "pull_request")

        full = planner.classify([], trusted=True)
        gate.validate(full, self.needs(full), "merge_group")

    def test_failure_cancel_missing_classifier_unexpected_skip_and_trusted_downgrade(self):
        plan = planner.classify([], trusted=True)
        self.assertEqual(list(gate.JOB_FLAGS), ["backend", "frontend", "frontend-tests", "python", "security", "integration"])
        for job in ("plan", *gate.JOB_FLAGS):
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
        for key, value in (("backend", True), ("release", True), ("full", True), ("docs_only", "yes")):
            forged = dict(docs, docs_only=True)
            forged[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                gate.validate(forged, self.needs(dict(forged, backend=False, full=False)), "push")


    def test_large_push_hands_later_jobs_a_bounded_plan_and_results_only(self):
        changes = [entry(f"backend/src/domain/{index:05}_{'x' * 80}.rs", "A") for index in range(3000)]
        plan = planner.classify(changes, trusted=True)
        handed = json.loads(planner.job_plan(plan))
        self.assertNotIn("changes", handed)
        self.assertNotIn("reasons", handed)
        self.assertLess(len(planner.job_plan(plan).encode()), 64 * 1024)
        gate.validate(handed, self.needs(handed), "push")
        manifest = json.loads(planner.MANIFEST.read_text())
        shards.validate_selection(handed, manifest, [test["name"] for shard in manifest["shards"] for test in shard["tests"]])
        workflow = (planner.ROOT / ".github/workflows/verify.yml").read_text()
        self.assertNotIn("toJSON(needs)", workflow)
        template = workflow.split("CI_NEEDS_JSON: >-\n", 1)[1].split("\n      CI_EVENT_NAME", 1)[0]
        rendered = re.sub(r"\$\{\{ needs\.([\w-]+)\.result \}\}", "success", " ".join(template.split()))
        self.assertEqual(set(json.loads(rendered)), {"plan", *gate.JOB_FLAGS})

    def run_gate(self, plan, needs, summary):
        """The gate's exit code with GITHUB_STEP_SUMMARY set to `summary` (None leaves it unset)."""
        environment = {"CI_PLAN_JSON": json.dumps(plan), "CI_NEEDS_JSON": json.dumps(needs), "CI_EVENT_NAME": "push"}
        if summary is not None:
            environment["GITHUB_STEP_SUMMARY"] = summary
        with patch.dict(os.environ, environment), patch("sys.stdout"), patch("sys.stderr"):
            os.environ.pop("GITHUB_STEP_SUMMARY", None) if summary is None else None
            return gate.main()

    def test_job_summary_never_changes_the_exit_code(self):
        plan = planner.classify([], trusted=True)
        good = self.needs(plan)
        bad = self.needs(plan)
        bad["integration"]["result"] = "failure"
        with tempfile.TemporaryDirectory() as directory:
            unwritable = str(Path(directory) / "missing" / "summary.md")
            for needs, expected in ((good, 0), (bad, 1)):
                for summary in (None, unwritable, directory):  # unset, parent missing, a directory
                    with self.subTest(expected=expected, summary=summary):
                        self.assertEqual(self.run_gate(plan, needs, summary), expected)
            # Garbage input is still a plain rejection, never a crash from the summary.
            self.assertEqual(self.run_gate({"full": [1]}, {"plan": 1}, unwritable), 1)
            written = Path(directory) / "summary.md"
            self.assertEqual(self.run_gate(plan, bad, str(written)), 1)
            self.assertEqual(self.run_gate(plan, good, str(written)), 0)
            text = written.read_text()
        self.assertIn("| integration | yes | failure |", text)
        self.assertIn("| integration | yes | success |", text)
        self.assertIn("Rejected: integration: expected success, got failure", text)


class ShardTests(unittest.TestCase):
    def setUp(self):
        self.manifest = json.loads(planner.MANIFEST.read_text())
        self.names = [test["name"] for shard in self.manifest["shards"] for test in shard["tests"]]

    def test_exhaustive_partition_balanced_and_full_selection(self):
        shards.validate_manifest(self.manifest, self.names)
        totals = [sum(test["estimated_seconds"] for test in shard["tests"]) for shard in self.manifest["shards"]]
        self.assertLess(max(totals) - min(totals), 3)
        self.assertEqual(len(self.names), 418)
        shards.validate_selection(planner.classify([], trusted=True), self.manifest, self.names)
        shards.validate_selection(planner.classify([entry("backend/src/domain/catalog_media.rs")]), self.manifest, self.names)

    def test_new_ignored_binary_target_fails_closed(self):
        binaries = [(["lib"], Path("/library")), (["bin"], Path("/cli"))]
        with patch.object(shards, "inventory", side_effect=[sorted(self.names), []]):
            self.assertEqual(shards.check_target_inventory(binaries)[1], sorted(self.names))
        with patch.object(shards, "inventory", side_effect=[sorted(self.names), ["new_cli::ignored"]]):
            with self.assertRaises(ValueError):
                shards.check_target_inventory(binaries)

    def test_missing_duplicate_obsolete_and_empty_selections_fail(self):
        with self.assertRaises(ValueError):
            shards.validate_manifest(self.manifest, self.names + ["new::test"])
        with self.assertRaises(ValueError):
            shards.validate_manifest(self.manifest, self.names[:-1])
        changed = copy.deepcopy(self.manifest)
        changed["shards"][0]["tests"].append(changed["shards"][1]["tests"][0])
        with self.assertRaises(ValueError):
            shards.validate_manifest(changed, self.names)
        plan = planner.classify([], trusted=True)
        plan["integration_tests"].pop()
        with self.assertRaises(ValueError):
            shards.validate_selection(plan, self.manifest, self.names)

    def lane_plan(self, names):
        plan = planner.classify([], trusted=True)
        plan["full"] = False
        plan["integration_tests"] = names
        return plan

    def run_lanes_with(self, plan, outputs, lanes=2, shard=None):
        """Run lanes with fake containers and fake test processes; returns the tests that ran."""
        ran = self.ran = []

        class FakeProcess:
            def __init__(self, command, **_):
                ran.append(command[3])
                self.returncode, self.output = outputs(command[3])

            def communicate(self):
                return self.output, None

            def kill(self):
                pass

        started, removed = [], []

        def fake_start(index, owned):
            owned.add(f"{shards.OWNED_PREFIX}lane{index}")
            started.append(index)
            return f"{shards.OWNED_PREFIX}lane{index}", 40000 + index

        with patch.object(shards, "load_artifact", return_value=(Path("/unused"), sorted(self.names))), \
             patch.object(shards, "remove_orphaned_lane_containers") as orphans, \
             patch.object(shards, "start_lane_postgres", side_effect=fake_start), \
             patch.object(shards, "remove_container", side_effect=removed.append), \
             patch.object(shards.subprocess, "Popen", side_effect=FakeProcess), \
             patch.dict(os.environ, {"GITHUB_ACTIONS": "false"}):
            try:
                shards.run_lanes(Path("/unused"), plan, lanes, shard=shard)
            finally:
                self.assertEqual(sorted(removed), sorted(f"{shards.OWNED_PREFIX}lane{index}" for index in started))
                if started:
                    orphans.assert_called_once_with()
        return ran

    def test_lanes_run_every_selected_test_once_longest_first(self):
        tests = sorted((test for shard in self.manifest["shards"] for test in shard["tests"]),
                       key=lambda test: -test["estimated_seconds"])
        names = [tests[-1]["name"], tests[0]["name"], tests[1]["name"]]
        ok = (0, "test result: ok. 1 passed; 0 failed; 0 ignored;\n")
        ran = self.run_lanes_with(self.lane_plan(names), lambda _name: ok, lanes=1)
        self.assertEqual(ran, [tests[0]["name"], tests[1]["name"], tests[-1]["name"]])
        self.assertEqual(sorted(self.run_lanes_with(self.lane_plan(names), lambda _name: ok, lanes=3)),
                         sorted(names))

    def test_shards_together_run_every_selected_test_once(self):
        ok = (0, "test result: ok. 1 passed; 0 failed; 0 ignored;\n")
        indices = range(len(self.manifest["shards"]))
        full = planner.classify([], trusted=True)
        ran = [self.run_lanes_with(full, lambda _name: ok, shard=index) for index in indices]
        self.assertEqual(sorted(name for names in ran for name in names), sorted(self.names))
        for index, names in zip(indices, ran):
            self.assertEqual(set(names), {test["name"] for test in self.manifest["shards"][index]["tests"]})
        media = planner.classify([entry("backend/src/domain/catalog_media.rs")])
        ran = [name for index in indices for name in self.run_lanes_with(media, lambda _name: ok, shard=index)]
        self.assertEqual(sorted(ran), media["integration_tests"])

    def test_only_a_narrow_plan_can_leave_a_shard_empty(self):
        ok = (0, "test result: ok. 1 passed; 0 failed; 0 ignored;\n")
        one = self.manifest["shards"][1]["tests"][0]["name"]
        with tempfile.TemporaryDirectory() as directory:
            summary = Path(directory) / "summary.md"
            with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(summary)}):
                self.assertEqual(self.run_lanes_with(self.lane_plan([one]), lambda _name: ok, shard=0), [])
            self.assertIn("Shard 0: the plan selects none of its tests", summary.read_text())
        self.assertEqual(self.run_lanes_with(self.lane_plan([one]), lambda _name: ok, shard=1), [one])
        # A plan that selects nothing at all, a shard that does not exist and an empty full shard all fail.
        with self.assertRaises(ValueError):
            self.run_lanes_with(self.lane_plan([]), lambda _name: ok, shard=0)
        for outside in (-1, len(self.manifest["shards"])):
            with self.assertRaisesRegex(ValueError, "not one of"):
                self.run_lanes_with(self.lane_plan([one]), lambda _name: ok, shard=outside)
        with self.assertRaisesRegex(ValueError, "selects no integration tests"):
            shards.selected_tests({"full": True, "integration_tests": [one]}, self.manifest, 0)

    def test_only_the_shards_may_compile_the_library_alone(self):
        doctests = []

        def compiled(command, **_):
            artifact = {"reason": "compiler-artifact", "profile": {"test": True}, "target": {"kind": ["lib"]}, "executable": "/library"}
            self.command = command
            return subprocess.CompletedProcess(command, 0, stdout=json.dumps(artifact) + "\n")

        with patch.object(shards.subprocess, "run", side_effect=compiled), \
             patch.object(shards, "inventory", return_value=sorted(self.names)), \
             patch.object(shards, "check_doctests", side_effect=lambda: doctests.append(True)), \
             patch("sys.stdout"):
            self.assertEqual(shards.validated_library(library_only=True), (Path("/library"), sorted(self.names)))
            self.assertIn("--lib", self.command)
            self.assertEqual(doctests, [])
            shards.validated_library()
            self.assertNotIn("--lib", self.command)
            self.assertEqual(doctests, [True])
            with patch("sys.argv", ["ci-shards.py", "check-inventory"]):
                self.assertEqual(shards.main(), 0)
            self.assertNotIn("--lib", self.command)
            self.assertEqual(doctests, [True, True])

    def test_lanes_reject_zero_tests_and_nonzero_exit_but_finish_the_rest(self):
        names = [shard["tests"][0]["name"] for shard in self.manifest["shards"]][:2]
        for failing in ((0, "test result: ok. 0 passed; 0 failed; 0 ignored;"), (1, "failed")):
            outputs = lambda name: failing if name == names[0] else (0, "test result: ok. 1 passed; 0 failed; 0 ignored;")
            with self.assertRaisesRegex(ValueError, names[0]):
                self.run_lanes_with(self.lane_plan(names), outputs, lanes=1)
            self.assertEqual(sorted(self.ran), sorted(names))  # one failure does not stop the others

    def test_lane_summary_lists_lanes_time_and_the_ten_slowest_and_never_changes_the_outcome(self):
        names = self.names[:12]
        ok = (0, "test result: ok. 1 passed; 0 failed; 0 ignored;\n")
        failing = (1, "failed")
        with tempfile.TemporaryDirectory() as directory:
            unwritable = str(Path(directory) / "missing" / "summary.md")
            written = Path(directory) / "summary.md"
            with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(written)}):
                self.run_lanes_with(self.lane_plan(names), lambda _name: ok, lanes=2)
            text = written.read_text()
            self.assertIn("- Lanes: 2", text)
            self.assertIn(f"- Tests run: {len(names)} of {len(names)}", text)
            self.assertRegex(text, r"- Total time: \d+s")
            self.assertEqual(text.count("| `"), 10)
            for summary in (None, unwritable, directory):
                with self.subTest(summary=summary):
                    environment = {"GITHUB_STEP_SUMMARY": summary} if summary else {}
                    with patch.dict(os.environ, environment):
                        if summary is None:
                            os.environ.pop("GITHUB_STEP_SUMMARY", None)
                        self.run_lanes_with(self.lane_plan(names), lambda _name: ok, lanes=2)
                        with self.assertRaisesRegex(ValueError, names[0]):
                            self.run_lanes_with(self.lane_plan(names), lambda n: failing if n == names[0] else ok, lanes=2)
        self.assertIn("- Failed: 0", text)

    def test_only_lanes_of_ended_runs_are_removed(self):
        prefix = shards.OWNED_PREFIX
        live, ended = os.getpid(), 999_999_999
        names = [f"{prefix}lane0-{live}-1", f"{prefix}lane1-{ended}-2", f"{prefix}lane-other",
                 f"{prefix}readiness-{ended}"]
        listed = subprocess.CompletedProcess([], 0, stdout="\n".join(names) + "\n", stderr="")
        removed = []
        with patch.object(shards, "docker", return_value=listed), \
             patch.object(shards, "remove_container", side_effect=removed.append):
            shards.remove_orphaned_lane_containers()
        self.assertEqual(removed, [f"{prefix}lane1-{ended}-2"])

    def test_lane_ports_and_container_names_stay_owned(self):
        self.assertEqual(shards.published_port("127.0.0.1:49153\n"), 49153)
        with self.assertRaises(ValueError):
            shards.published_port("0.0.0.0:49153\n[::]:49153\n")
        self.assertTrue({5433, 5173, 8080}.issubset(shards.RESERVED_PORTS))
        with self.assertRaises(ValueError):
            shards.remove_container("khanect-pos-foundation-postgres")
        self.assertGreaterEqual(shards.default_lanes(), 2)
        self.assertLessEqual(shards.default_lanes(), 4)


class LocalCommandTests(unittest.TestCase):
    def test_split_frontend_lanes_run_the_whole_lane(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for folder in ("scripts", "frontend", "bin"):
                (root / folder).mkdir()
            checks = root / "scripts/ci-checks.sh"
            checks.write_text((ROOT / "scripts/ci-checks.sh").read_text())
            log = root / "commands"
            pnpm = root / "bin/pnpm"
            pnpm.write_text('#!/bin/bash\nprintf "%s\\n" "$*" >> "$CI_COMMAND_LOG"\n')
            pnpm.chmod(0o700)
            env = dict(os.environ, PATH=str(root / "bin") + os.pathsep + os.environ["PATH"], CI_COMMAND_LOG=str(log))
            env.pop("KAWAVE_TASK_CACHE", None)

            def commands(*arguments):
                log.write_text("")
                status = subprocess.run(["bash", str(checks), *arguments], env=env, capture_output=True).returncode
                return status, log.read_text().splitlines()

            install = "install --frozen-lockfile"
            status, whole = commands("frontend")
            self.assertEqual(status, 0)
            self.assertEqual(whole[0], install)
            self.assertIn("run test", whole)
            self.assertEqual(commands("frontend-checks"), (0, [command for command in whole if command != "run test"]))
            self.assertEqual(commands("frontend-tests"), (0, [install, "run test"]))
            self.assertEqual(commands("frontend-tests", "2/3"), (0, [install, "run test --shard=2/3"]))
            for refused in ((), ("frontend", "1/3"), ("frontend-tests", "3"), ("frontend-tests", "0/3"),
                            ("frontend-tests", "1/3", "x"), ("frontend-unknown",)):
                self.assertEqual(commands(*refused), (2, []), refused)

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
            for tool in ("cargo", "pnpm", "python3", "gitleaks"):
                binary = root / "bin" / tool
                binary.write_text('#!/bin/bash\nprintf "%s %s\\n" "${0##*/}" "$*" >> "$CI_COMMAND_LOG"\n'
                                  'if [[ "$*" == "${CI_FAIL_COMMAND:-never}" ]]; then exit 9; fi\n')
                binary.chmod(0o700)
            # The journeys need a real runtime; here only their place in the order matters.
            (root / "scripts/e2e-local.sh").write_text('#!/bin/bash\nprintf "e2e-local %s\\n" "$*" >> "$CI_COMMAND_LOG"\n')
            renderer = root / "chrome"
            renderer.write_text("#!/bin/bash\nexit 0\n")
            renderer.chmod(0o700)
            log = root / "commands"
            env = dict(os.environ, PATH=str(root / "bin") + os.pathsep + os.environ["PATH"],
                       CI_COMMAND_LOG=str(log), KHANECT_DOCUMENT_RENDERER_EXECUTABLE=str(renderer),
                       KHANECT_DOCUMENT_PDF_EVIDENCE_DIR=str(root / "pdf"))
            env.pop("KAWAVE_TASK_CACHE", None)  # The caller's cache choice must not leak in.
            script = root / "scripts/verify-local.sh"
            quick = subprocess.run(["bash", str(script)], env=env, capture_output=True)
            self.assertEqual(quick.returncode, 0)
            quick_commands = log.read_text().splitlines()
            # Quick lanes run concurrently; each lane keeps its own order.
            self.assertEqual([command for command in quick_commands if command.startswith("cargo")],
                             ["cargo fmt --all -- --check", "cargo clippy --locked --all-targets -- -D warnings", "cargo test --locked"])
            # Quick mode lets Vite+ replay unchanged frontend scripts; full mode never does.
            self.assertIn("pnpm exec vp run cached:lint", quick_commands)
            self.assertIn("pnpm exec vp run cached:test", quick_commands)
            self.assertNotIn("pnpm run lint", quick_commands)
            self.assertNotIn("pnpm run test", quick_commands)
            # Native tsc reads are invisible to the task cache, so these always run.
            self.assertIn("pnpm run typecheck", quick_commands)
            self.assertIn("pnpm run build", quick_commands)
            self.assertFalse(any("audit" in command or "gitleaks" in command or "--ignored" in command for command in quick_commands))
            log.unlink()
            full = subprocess.run(["bash", str(script), "full"], env=env, capture_output=True)
            self.assertEqual(full.returncode, 0)
            full_commands = log.read_text().splitlines()
            self.assertEqual(full_commands[3], "cargo audit")
            self.assertRegex(full_commands[4], r"^python3 \S+/scripts/ci-shards\.py prepare --artifact-dir \S+/compiled$")
            self.assertRegex(full_commands[5], r"^python3 \S+/scripts/ci-plan\.py --full$")
            self.assertRegex(full_commands[6], r"^python3 \S+/scripts/ci-shards\.py run-lanes --artifact-dir \S+/compiled$")
            self.assertIn("pnpm audit --json", full_commands)
            self.assertIn("gitleaks git --no-banner --redact --verbose --log-opts=--full-history --all --remerge-diff", full_commands)
            self.assertEqual(full_commands[-1], "e2e-local ")
            self.assertNotIn("e2e-local ", quick_commands)
            self.assertIn("pnpm run lint", full_commands)
            self.assertIn("pnpm run test", full_commands)
            self.assertFalse(any("cached:" in command for command in full_commands))
            self.assertEqual(sum("run-lanes" in command for command in full_commands), 1)
            self.assertFalse(any("--ignored" in command for command in full_commands))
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

"""Runner choice, persistent Rust build cache and automatic cleanup regressions."""

import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("ci_runner", ROOT / "scripts/ci-runner.py")
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)
NOW = 2_000_000_000.0


def tailnet(online):
    return {"Peer": {"key": {"HostName": "Owner’s MacBook Pro", "DNSName": "owners-macbook-pro.tail.ts.net.",
                             "Online": online}}}


class FrontendRunnerTests(unittest.TestCase):
    def test_mac_only_when_configured_and_online(self):
        self.assertEqual(runner.choose_frontend_runner("owners-macbook-pro", tailnet(True))[0], runner.MAC_LABELS)
        for host, status in (("owners-macbook-pro", tailnet(False)), ("other-host", tailnet(True)),
                             ("", tailnet(True)), ("owners-macbook-pro", {}), ("owners-macbook-pro", {"Peer": None})):
            with self.subTest(host=host, status=status):
                self.assertEqual(runner.choose_frontend_runner(host, status)[0], runner.VPS_LABELS)

    def test_cli_always_writes_a_runner_even_without_tailscale(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "output"
            env = dict(os.environ, GITHUB_OUTPUT=str(output), KAWAVE_MAC_RUNNER_HOST="owners-macbook-pro",
                       PATH=directory)  # no tailscale binary on PATH
            subprocess.run([runner.sys.executable, str(ROOT / "scripts/ci-runner.py"), "frontend-runner"],
                           env=env, check=True, capture_output=True)
            self.assertEqual(output.read_text(), 'frontend_runs_on=["self-hosted","kawave-vps"]\n'
                                                 'any_runs_on=["self-hosted","kawave-vps"]\n'
                                                 'docker_runs_on=["self-hosted","kawave-vps"]\n')

    def test_shared_jobs_reach_the_mac_only_while_it_is_awake(self):
        awake = runner.runner_outputs(runner.MAC_LABELS)
        self.assertEqual(awake["any_runs_on"], ["self-hosted"])
        self.assertEqual(awake["docker_runs_on"], ["self-hosted", "kawave-docker"])
        asleep = runner.runner_outputs(runner.VPS_LABELS)
        self.assertEqual(asleep, {key: runner.VPS_LABELS for key in asleep})


class RustTargetTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.github_env = self.root / "github-env"
        self.environ = {"KAWAVE_CI_CACHE": str(self.root / "cache"), "RUNNER_NAME": "khanect vps/1",
                        "GITHUB_ENV": str(self.github_env)}

    def prepare(self, now=NOW):
        return runner.prepare_rust_target(self.environ, now)

    def test_cache_is_per_runner_reused_and_exported(self):
        target, reason = self.prepare()
        self.assertEqual(target, self.root / "cache/cargo-target-khanect-vps-1")
        self.assertIsNone(reason)
        (target / "debug").mkdir()
        target_again, reason = self.prepare(NOW + runner.DAY)
        self.assertEqual((target_again, reason), (target, None))
        self.assertTrue((target / "debug").is_dir())
        self.assertEqual(self.github_env.read_text().splitlines(), [f"CARGO_TARGET_DIR={target}"] * 2)
        self.assertEqual(runner.read_stamp(target / ".kawave-last-used"), NOW + runner.DAY)

    def test_weekly_missing_stamp_and_oversized_caches_start_fresh(self):
        target, _ = self.prepare()
        (target / "debug").mkdir()
        _, reason = self.prepare(NOW + runner.TARGET_MAX_AGE + 1)
        self.assertEqual(reason, "it is over 7 days old")
        self.assertFalse((target / "debug").exists())
        (target / ".kawave-created").unlink()
        self.assertEqual(self.prepare(NOW + runner.TARGET_MAX_AGE + 2)[1], "it has no creation stamp")
        (target / "big").write_bytes(b"x" * 8192)
        with patch.object(runner, "TARGET_MAX_BYTES", 4096):
            self.assertRegex(self.prepare(NOW + runner.TARGET_MAX_AGE + 3)[1], r"^it holds ")
        self.assertFalse((target / "big").exists())
        self.assertEqual([path.name for path in (self.root / "cache").iterdir()], ["cargo-target-khanect-vps-1"])

    def test_missing_runner_name_is_rejected(self):
        with self.assertRaises(ValueError):
            runner.prepare_rust_target({"KAWAVE_CI_CACHE": str(self.root)}, NOW)


class SweepTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.runner_dir = self.root / "actions-runner"
        (self.runner_dir / "_work/_temp").mkdir(parents=True)
        (self.runner_dir / "_diag").mkdir()
        self.environ = {"KAWAVE_CI_CACHE": str(self.root / "cache"), "RUNNER_NAME": "vps-1",
                        "RUNNER_TEMP": str(self.runner_dir / "_work/_temp"),
                        "RUNNER_TOOL_CACHE": str(self.runner_dir / "_work/_tool")}
        self.cache = self.root / "cache"
        self.cache.mkdir()

    def sweep(self, jobs=1, now=NOW):
        with patch.object(runner, "running_jobs", return_value=jobs), \
                patch.object(runner.shutil, "which", return_value=None):
            return runner.sweep(self.environ, now)

    def test_removes_old_logs_node_versions_and_unused_caches(self):
        old_log, new_log = self.runner_dir / "_diag/Worker_old.log", self.runner_dir / "_diag/Worker_new.log"
        for path in (old_log, new_log):
            path.write_text("log")
        os.utime(old_log, (NOW - runner.DIAG_MAX_AGE - 1,) * 2)
        os.utime(new_log, (NOW,) * 2)
        keep = (ROOT / "frontend/.node-version").read_text().strip()
        for version in (keep, "1.2.3"):
            (self.runner_dir / f"_work/_tool/node/{version}/arm64").mkdir(parents=True)
        for name, last_used in (("cargo-target-vps-1", NOW - 30 * runner.DAY), ("cargo-target-vps-2", NOW),
                                ("cargo-target-gone", NOW - runner.TARGET_UNUSED_AGE - 1)):
            (self.cache / name).mkdir()
            runner.write_stamp(self.cache / name / ".kawave-last-used", last_used)
        (self.cache / ".trash-cargo-target-x-1").mkdir()
        self.assertTrue(self.sweep())
        self.assertEqual([path.name for path in (self.runner_dir / "_diag").iterdir()], ["Worker_new.log"])
        self.assertEqual(sorted(path.name for path in (self.runner_dir / "_work/_tool/node").iterdir()), [keep])
        # This runner's own cache is never removed by cleanup; prepare_rust_target owns it.
        self.assertEqual(sorted(path.name for path in self.cache.iterdir() if path.is_dir()),
                         ["cargo-target-vps-1", "cargo-target-vps-2"])

    def test_throttled_and_machine_wide_work_waits_for_an_idle_machine(self):
        (self.cache / "cargo-target-gone").mkdir()
        self.assertFalse(self.sweep(jobs=2))
        self.assertTrue((self.cache / "cargo-target-gone").exists())
        self.assertFalse(self.sweep(jobs=None))
        self.assertTrue(self.sweep(jobs=1))
        self.assertFalse((self.cache / "cargo-target-gone").exists())
        self.assertFalse(self.sweep(jobs=1, now=NOW + runner.HOUR))
        self.assertTrue(self.sweep(jobs=1, now=NOW + runner.SWEEP_INTERVAL + 1))

    def test_docker_prune_only_with_the_runner_docker_host(self):
        commands = []
        with patch.object(runner, "running_jobs", return_value=1), \
                patch.object(runner.shutil, "which", side_effect=lambda name: "/bin/" + name), \
                patch.object(runner, "run_quietly", side_effect=lambda command, timeout=600: commands.append(command) or "exit 0"):
            runner.sweep(dict(self.environ, DOCKER_HOST="unix:///run/user/1/docker.sock"), NOW)
        self.assertEqual(commands[0], ["pnpm", "store", "prune"])
        self.assertEqual([command[:3] for command in commands[1:]],
                         [["docker", "container", "prune"], ["docker", "image", "prune"],
                          ["docker", "volume", "prune"], ["docker", "builder", "prune"]])
        commands.clear()
        with patch.object(runner, "running_jobs", return_value=1), \
                patch.object(runner.shutil, "which", side_effect=lambda name: "/bin/" + name), \
                patch.object(runner, "run_quietly", side_effect=lambda command, timeout=600: commands.append(command) or "exit 0"):
            runner.sweep(dict(self.environ, RUNNER_NAME="mac"), NOW)
        self.assertEqual(commands, [["pnpm", "store", "prune"]])

    def test_personal_account_leaves_pnpm_and_docker_alone(self):
        commands = []
        (self.cache / "cargo-target-gone").mkdir()
        with patch.object(runner, "running_jobs", return_value=1), \
                patch.object(runner.shutil, "which", side_effect=lambda name: "/bin/" + name), \
                patch.object(runner, "run_quietly", side_effect=lambda command, timeout=600: commands.append(command) or "exit 0"):
            self.assertTrue(runner.sweep(dict(self.environ, KAWAVE_CI_PERSONAL_ACCOUNT="1",
                                              DOCKER_HOST="unix:///var/run/docker.sock"), NOW))
        self.assertEqual(commands, [])
        # CI's own Rust caches are still cleaned up.
        self.assertFalse((self.cache / "cargo-target-gone").exists())

    def test_cli_sweep_never_fails_a_job(self):
        env = dict(os.environ, RUNNER_NAME="", KAWAVE_CI_CACHE=str(self.cache))
        result = subprocess.run([runner.sys.executable, str(ROOT / "scripts/ci-runner.py"), "sweep"],
                                env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0)
        self.assertIn("cleanup skipped", result.stdout)


class WorkflowContractTests(unittest.TestCase):
    def test_rust_jobs_use_the_cache_and_frontend_uses_the_chosen_runner(self):
        workflow = (ROOT / ".github/workflows/verify.yml").read_text()
        self.assertEqual(workflow.count("python3 scripts/ci-runner.py rust-target"), 3)
        self.assertIn("runs-on: ${{ fromJSON(needs.plan.outputs.frontend_runs_on) }}", workflow)
        self.assertIn("frontend_runs_on: ${{ steps.runner.outputs.frontend_runs_on }}", workflow)
        self.assertEqual(workflow.count("python3 scripts/ci-runner.py sweep"), 2)
        self.assertNotIn("cache: pnpm", workflow)
        # Only the plan job may read the Actions API; every other job keeps contents: read.
        self.assertEqual(workflow.count("actions: read"), 1)
        self.assertEqual(runner.MAC_LABELS, ["self-hosted", "kawave-mac"])

    def test_integration_shards_run_on_any_docker_runner(self):
        workflow = (ROOT / ".github/workflows/verify.yml").read_text()
        integration = workflow[workflow.index("\n  integration:"):workflow.index("\n  verify:")]
        self.assertIn("runs-on: ${{ fromJSON(needs.plan.outputs.docker_runs_on) }}", integration)
        for job in ("python", "security"):
            section = workflow[workflow.index(f"\n  {job}:"):]
            self.assertIn("needs: plan", section[:200])
        # A shard away from the VPS compiles the tests itself only when the handoff is missing.
        self.assertIn('if [[ -f "$HOME/kawave-ci-handoff/$GITHUB_RUN_ID/metadata.json" ]]', integration)
        self.assertEqual(integration.count("if: steps.handoff.outputs.compile == 'true'"), 3)
        self.assertIn("runner.os == 'macOS'", integration)
        # Plan, backend, verify and the Linux release build stay on the VPS.
        self.assertEqual(workflow.count("runs-on: [self-hosted, kawave-vps]"), 4)


if __name__ == "__main__":
    unittest.main()

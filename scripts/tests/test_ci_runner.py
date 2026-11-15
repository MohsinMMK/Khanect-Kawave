"""Runner choice, persistent Rust build cache, VPS compile limits and automatic cleanup regressions."""

import fcntl
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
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
                                                 'docker_runs_on=["self-hosted","kawave-vps"]\n'
                                                 'integration_runs_on=["self-hosted","kawave-vps"]\n')

    def test_shared_jobs_reach_the_mac_only_while_it_is_awake(self):
        awake = runner.runner_outputs(runner.MAC_LABELS)
        self.assertEqual(awake["any_runs_on"], ["self-hosted"])
        self.assertEqual(awake["docker_runs_on"], ["self-hosted", "kawave-docker"])
        self.assertEqual(awake["integration_runs_on"], ["self-hosted", "kawave-mac", "kawave-docker"])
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

    def prepare(self, now=NOW, platform="darwin"):
        return runner.prepare_rust_target(self.environ, now, platform)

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

    def test_vps_runs_one_rustc_without_workspace_debug_info(self):
        target, _ = self.prepare(platform="linux")
        self.assertEqual(self.github_env.read_text().splitlines(),
                         [f"CARGO_TARGET_DIR={target}", "CARGO_BUILD_JOBS=1", "CARGO_PROFILE_DEV_DEBUG=none"])
        # The Mac runners have the memory for cargo's own defaults.
        self.github_env.unlink()
        self.prepare(platform="darwin")
        self.assertEqual(self.github_env.read_text().splitlines(), [f"CARGO_TARGET_DIR={target}"])


class CompileLockTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.environ = {"KAWAVE_CI_CACHE": str(self.root / "cache"), "RUNNER_NAME": "khanect-vps-kawave-2",
                        "GITHUB_JOB": "integration", "GITHUB_RUN_ID": "7"}
        self.marker = self.root / "compiled"

    def compile_command(self, code=0):
        return [sys.executable, "-c", f"import pathlib,sys; pathlib.Path({str(self.marker)!r}).touch(); sys.exit({code})"]

    def test_vps_compile_waits_for_the_other_compile_and_keeps_its_exit_code(self):
        lock_path = self.root / "cache" / runner.COMPILE_LOCK
        lock_path.parent.mkdir(parents=True)
        result = {}
        with open(lock_path, "w", encoding="utf-8") as other:
            other.write("khanect-vps-kawave backend run 6\n")
            other.flush()
            fcntl.flock(other, fcntl.LOCK_EX)
            worker = threading.Thread(target=lambda: result.setdefault(
                "code", runner.run_compile(self.environ, self.compile_command(3), "linux")))
            worker.start()
            worker.join(0.5)
            self.assertTrue(worker.is_alive())
            self.assertFalse(self.marker.exists())
            fcntl.flock(other, fcntl.LOCK_UN)
        worker.join(30)
        self.assertEqual(result["code"], 3)
        self.assertTrue(self.marker.exists())
        self.assertEqual(lock_path.read_text(), "khanect-vps-kawave-2 integration run 7\n")
        # Released on exit: the next compile does not wait.
        self.marker.unlink()
        self.assertEqual(runner.run_compile(self.environ, self.compile_command(), "linux"), 0)
        self.assertTrue(self.marker.exists())

    def test_mac_compiles_without_the_lock(self):
        self.assertEqual(runner.run_compile(self.environ, self.compile_command(), "darwin"), 0)
        self.assertTrue(self.marker.exists())
        self.assertFalse((self.root / "cache").exists())

    def test_cli_runs_the_command_after_the_separator(self):
        environ = dict(os.environ, **self.environ)
        script = str(ROOT / "scripts/ci-runner.py")
        result = subprocess.run([sys.executable, script, "compile", "--", *self.compile_command(4)],
                                env=environ, capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 4, result.stderr)
        self.assertTrue(self.marker.exists())
        for arguments in (["compile"], ["compile", "--"], ["sweep", "--", "true"]):
            result = subprocess.run([sys.executable, script, *arguments], env=environ,
                                    capture_output=True, text=True, timeout=60)
            self.assertEqual(result.returncode, 2, arguments)


class RustHomeTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.shared = self.root / "shared-cargo/bin"
        self.shared.mkdir(parents=True)
        # Stand-in rustup: run as rustup-init it installs itself and a cargo proxy into CARGO_HOME.
        rustup = self.shared / "rustup"
        rustup.write_text('#!/bin/sh\ncase "$(basename "$0")" in rustup-init) '
                          'cp "$0" "$CARGO_HOME/bin/rustup" && ln "$CARGO_HOME/bin/rustup" "$CARGO_HOME/bin/cargo" '
                          '&& echo "$RUSTUP_HOME $*" > "$CARGO_HOME/init-args";; esac\n')
        rustup.chmod(0o755)
        self.github_env, self.github_path = self.root / "github-env", self.root / "github-path"
        self.environ = {"KAWAVE_CI_CACHE": str(self.root / "cache"), "RUNNER_NAME": "khanect vps/2",
                        "GITHUB_ENV": str(self.github_env), "GITHUB_PATH": str(self.github_path),
                        "PATH": f"{self.shared}:/usr/bin:/bin"}

    def test_each_runner_gets_its_own_install_copied_from_the_shared_rustup(self):
        home = runner.prepare_rust_home(self.environ, NOW)
        self.assertEqual(home, self.root / "cache/rust-home-khanect-vps-2")
        cargo_home, rustup_home = home / "cargo", home / "rustup"
        self.assertTrue((cargo_home / "bin/rustup").is_file())
        self.assertTrue((cargo_home / "bin/cargo").is_file())
        self.assertFalse((cargo_home / "bin/rustup-init").exists())
        self.assertEqual((cargo_home / "init-args").read_text().split(),
                         [str(rustup_home), "-y", "--no-modify-path", "--default-toolchain", "none"])
        # Private files: nothing in the shared install is linked or rewritten.
        self.assertNotEqual((cargo_home / "bin/rustup").stat().st_ino, (self.shared / "rustup").stat().st_ino)
        self.assertEqual(sorted(path.name for path in self.shared.iterdir()), ["rustup"])
        self.assertEqual(self.github_env.read_text().splitlines(),
                         [f"CARGO_HOME={cargo_home}", f"RUSTUP_HOME={rustup_home}"])
        self.assertEqual(self.github_path.read_text().splitlines(), [str(cargo_home / "bin")])
        self.assertEqual(runner.read_stamp(home / ".kawave-last-used"), NOW)
        # Later jobs reuse the install without running the bootstrap again.
        (cargo_home / "init-args").unlink()
        self.assertEqual(runner.prepare_rust_home(self.environ, NOW + runner.DAY), home)
        self.assertFalse((cargo_home / "init-args").exists())
        other = runner.prepare_rust_home(dict(self.environ, RUNNER_NAME="khanect-vps"), NOW)
        self.assertNotEqual(other, home)

    def test_without_a_shared_rustup_the_toolchain_action_installs_it(self):
        home = runner.prepare_rust_home(dict(self.environ, PATH="/usr/bin:/bin"), NOW)
        self.assertFalse((home / "cargo/bin/rustup").exists())
        self.assertIn(f"CARGO_HOME={home / 'cargo'}", self.github_env.read_text())

    def test_failed_bootstrap_exports_nothing_and_is_retried(self):
        (self.shared / "rustup").write_text("#!/bin/sh\nexit 3\n")
        env = dict(os.environ, **self.environ)
        result = subprocess.run([runner.sys.executable, str(ROOT / "scripts/ci-runner.py"), "rust-home"],
                                env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0)
        self.assertIn("using the shared one", result.stdout)
        self.assertFalse(self.github_env.exists())
        self.assertFalse((self.root / "cache/rust-home-khanect-vps-2/cargo/bin").exists())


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
                                ("cargo-target-gone", NOW - runner.TARGET_UNUSED_AGE - 1),
                                ("rust-home-vps-1", NOW - 30 * runner.DAY), ("rust-home-vps-2", NOW),
                                ("rust-home-gone", NOW - runner.TARGET_UNUSED_AGE - 1)):
            (self.cache / name).mkdir()
            runner.write_stamp(self.cache / name / ".kawave-last-used", last_used)
        (self.cache / ".trash-cargo-target-x-1").mkdir()
        self.assertTrue(self.sweep())
        self.assertEqual([path.name for path in (self.runner_dir / "_diag").iterdir()], ["Worker_new.log"])
        self.assertEqual(sorted(path.name for path in (self.runner_dir / "_work/_tool/node").iterdir()), [keep])
        # This runner's own cache is never removed by cleanup; prepare_rust_target owns it.
        self.assertEqual(sorted(path.name for path in self.cache.iterdir() if path.is_dir()),
                         ["cargo-target-vps-1", "cargo-target-vps-2", "rust-home-vps-1", "rust-home-vps-2"])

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
        # Every toolchain step runs right after this runner's own CARGO_HOME/RUSTUP_HOME is set.
        toolchain = "      - uses: dtolnay/rust-toolchain@1.99.1"
        self.assertEqual(workflow.count(toolchain), 4)
        for part in workflow.split(toolchain)[:-1]:
            steps = [line.strip() for line in part.splitlines() if line.strip() and not line.strip().startswith("#")]
            self.assertEqual(steps[-1], "run: python3 scripts/ci-runner.py rust-home")
        self.assertIn("runs-on: ${{ fromJSON(needs.plan.outputs.frontend_runs_on) }}", workflow)
        self.assertIn("frontend_runs_on: ${{ steps.runner.outputs.frontend_runs_on }}", workflow)
        self.assertEqual(workflow.count("python3 scripts/ci-runner.py sweep"), 2)
        self.assertNotIn("cache: pnpm", workflow)
        # Only the plan job may read the Actions API; every other job keeps contents: read.
        self.assertEqual(workflow.count("actions: read"), 1)
        self.assertEqual(runner.MAC_LABELS, ["self-hosted", "kawave-mac"])

    def test_integration_compiles_beside_the_backend_checks_on_the_mac_when_awake(self):
        workflow = (ROOT / ".github/workflows/verify.yml").read_text()
        integration = workflow[workflow.index("\n  integration:"):workflow.index("\n  verify:")]
        self.assertIn("runs-on: ${{ fromJSON(needs.plan.outputs.integration_runs_on) }}", integration)
        self.assertIn("    needs: plan\n", integration)
        self.assertNotIn("strategy:", integration)
        for job in ("python", "security"):
            section = workflow[workflow.index(f"\n  {job}:"):]
            self.assertIn("needs: plan", section[:200])
        self.assertIn("ci-shards.py prepare --artifact-dir", integration)
        self.assertIn("ci-shards.py run-lanes --artifact-dir", integration)
        self.assertIn("runner.os == 'macOS'", integration)
        # Plan, backend, verify, the Linux release build and packaging stay on the VPS.
        self.assertEqual(workflow.count("runs-on: [self-hosted, kawave-vps]"), 5)

    def test_every_rust_compile_step_takes_the_vps_compile_lock(self):
        workflow = (ROOT / ".github/workflows/verify.yml").read_text()
        compile_lock = "python3 scripts/ci-runner.py compile -- "
        self.assertIn(f"run: {compile_lock}bash scripts/ci-checks.sh backend", workflow)
        self.assertIn(f"run: nice -n 10 {compile_lock}python3 scripts/ci-shards.py prepare", workflow)
        self.assertIn(f"run: {compile_lock}cargo build --locked --release", workflow)
        self.assertEqual(workflow.count(compile_lock), 3)
        for line in workflow.splitlines():
            command = line.strip()
            # cargo-audit's one-time install on a fresh runner is the only other cargo compile.
            if command.startswith("run:") and any(step in command for step in (
                    "cargo build", "cargo test", "cargo clippy", "ci-checks.sh backend", "ci-shards.py prepare")):
                self.assertIn(compile_lock, command)

    def test_release_compiles_after_the_backend_checks_and_packages_after_them(self):
        workflow = (ROOT / ".github/workflows/verify.yml").read_text()
        build = workflow[workflow.index("\n  release-build:"):workflow.index("\n  release:")]
        release = workflow[workflow.index("\n  release:"):]
        # One heavy Rust compile on the VPS at a time: it runs once the backend checks are done.
        self.assertIn("    needs: [plan, backend]\n", build)
        self.assertIn("needs.backend.result", build)
        self.assertIn("cargo build --locked --release", build)
        self.assertIn('--stage-binaries "$handoff/$GITHUB_RUN_ID-release"', build)
        self.assertIn("needs: [plan, verify, frontend, release-build]", release)
        self.assertNotIn("cargo build", release)
        self.assertIn('--staged-binaries "$HOME/kawave-ci-handoff/$GITHUB_RUN_ID-release"', release)
        # The gate keeps its job set: a release build never decides whether the checks passed.
        verify = workflow[workflow.index("\n  verify:"):workflow.index("\n  release-build:")]
        self.assertNotIn("release-build", verify)


if __name__ == "__main__":
    unittest.main()

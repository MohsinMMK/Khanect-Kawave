"""Contract for .github/workflows/verify.yml: GitHub-hosted runners only, stable check names, and a
release that moves its build outputs between runners as GitHub artifacts."""

import importlib.util
import json
import re
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (ROOT / ".github/workflows/verify.yml").read_text()
DEPENDABOT = (ROOT / ".github/dependabot.yml").read_text()
# Below 12 GiB available (MemAvailable is in kB) the test builds compile one crate at a time.
SERIAL_GUARD = 'if [ "${mem_kb:-0}" -lt 12582912 ]; then export CARGO_BUILD_JOBS=1; fi'


def jobs(text):
    """Each job's own lines, keyed by job id (two-space keys under `jobs:`)."""
    body = text.split("\njobs:\n", 1)[1]
    found = {}
    for block in re.split(r"\n(?=  [a-z][\w-]*:\n)", "\n" + body):
        match = re.match(r"\n?  ([a-z][\w-]*):\n", block)
        if match:
            found[match.group(1)] = block
    return found


JOBS = jobs(WORKFLOW)


def steps(block):
    """Each step of a job as its own text."""
    return re.split(r"\n(?=      - )", block.split("\n    steps:\n", 1)[1])


def matrix(block, key):
    """The literal numbers a job's matrix runs."""
    return [int(value) for value in re.search(rf"\n        {key}: \[([\d, ]+)\]\n", block).group(1).split(", ")]


def load_script(name):
    spec = importlib.util.spec_from_file_location(name.removesuffix(".py").replace("-", "_"), ROOT / "scripts" / name)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


class HostedWorkflowTests(unittest.TestCase):
    def test_check_names_and_triggers_stay_stable(self):
        self.assertEqual(list(JOBS), ["plan", "backend", "frontend", "frontend-tests", "python", "security",
                                      "integration", "verify", "release-build", "release"])
        for trigger in ("push:", "pull_request:", "merge_group:", "workflow_dispatch:"):
            self.assertIn(f"\n  {trigger}", WORKFLOW)
        self.assertIn("needs: [plan, backend, frontend, frontend-tests, python, security, integration]", JOBS["verify"])
        self.assertIn("if: always()", JOBS["verify"])

    def test_every_job_runs_on_a_github_hosted_runner(self):
        self.assertNotIn("self-hosted", WORKFLOW)
        for name, block in JOBS.items():
            self.assertRegex(block, r"\n    runs-on: ubuntu-24\.04\b", name)
            self.assertRegex(block, r"\n    timeout-minutes: \d+", name)

    def test_backend_phases_are_separate_steps(self):
        backend = JOBS["backend"]
        for lane in ("backend-format", "backend-lint"):
            self.assertIn(f"run: bash scripts/ci-checks.sh {lane}\n", backend)
        # The test step is a script: it guards CARGO_BUILD_JOBS, then runs the lane as its last line.
        tests, checked = steps(backend)[-2:]
        self.assertTrue(tests.endswith("\n          bash scripts/ci-checks.sh backend-test"))
        # Last, on the tests just compiled: the targets the integration shards leave out.
        self.assertTrue(checked.endswith("\n        run: python3 scripts/ci-shards.py check-inventory\n"))
        self.assertIn("timeout-minutes: 20\n", backend)

    def test_test_builds_fit_the_runner_memory(self):
        library = "run: cargo build --locked --lib --manifest-path backend/Cargo.toml\n"
        for name, step in (("backend", "bash scripts/ci-checks.sh backend-test"),
                           ("integration", "python3 scripts/ci-shards.py prepare --library-only")):
            block = JOBS[name]
            test_step = block.index(step)
            if name == "backend":  # Its bin tests need the library as well as the library's own tests.
                self.assertLess(block.index(library), test_step, name)
            # Only the test compile is guarded: serial below 12 GiB available, otherwise cargo's default.
            self.assertIn(SERIAL_GUARD, block[block.rindex("- name:", 0, test_step):test_step], name)
            self.assertNotIn("CARGO_BUILD_JOBS: ", block, name)
            self.assertEqual(block.count("CARGO_BUILD_JOBS=1"), 1, name)
            self.assertIn("mem_kb=$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo || true)", block, name)

    def test_integration_lanes_scale_with_the_runner(self):
        block = JOBS["integration"]
        step = block[block.index("- name: Run this shard's selected exact integration tests"):]
        step = step[:step.index("- name: Preserve owned renderer evidence")]
        self.assertIn('if [ "$(nproc)" -ge 4 ] && [ "${mem_kb:-0}" -ge 12582912 ]; then export KAWAVE_INTEGRATION_LANES=3; fi', step)
        self.assertIn("Integration lanes:", step)
        self.assertNotRegex(block, r"(?m)^\s+KAWAVE_INTEGRATION_LANES:")  # never set unconditionally
        self.assertLess(step.index("KAWAVE_INTEGRATION_LANES=3"), step.index("ci-shards.py run-lanes"))
        # Time limits belong to the tests, not the runner.
        self.assertNotRegex(WORKFLOW, r"(?i)timeout[-_]?(seconds|secs)")

    def test_postgres_image_is_prefetched_and_matches_the_lanes(self):
        pulled = re.findall(r"docker pull -q (\S+) >/dev/null 2>&1 &", JOBS["integration"])
        self.assertEqual(pulled, [load_script("ci-shards.py").POSTGRES_IMAGE])
        self.assertIn("(docker pull", JOBS["integration"])  # backgrounded in a subshell

    def test_every_action_is_pinned_to_a_full_commit(self):
        uses = re.findall(r"^\s*(?:- )?uses: (\S+)(.*)$", WORKFLOW, re.M)
        self.assertGreaterEqual(len(uses), 20)
        for reference, rest in uses:
            self.assertRegex(reference, r"^[\w.-]+/[\w.-]+@[0-9a-f]{40}$", reference)
            self.assertRegex(rest, r"^ # v?\d+(\.\d+)*$", reference)  # the version the SHA stands for
        # dtolnay's versions are branches: the 1.100.1 branch's commit hardcodes the toolchain.
        self.assertEqual(WORKFLOW.count("dtolnay/rust-toolchain@be52e43a62bf64eb2a436df752ae83cd2f34e88b # 1.100.1\n"),
                         WORKFLOW.count("dtolnay/rust-toolchain@"))
        self.assertNotIn("toolchain: 1.100.1", WORKFLOW)

    def test_dependabot_groups_action_updates_and_leaves_the_toolchain(self):
        self.assertIn("package-ecosystem: github-actions", DEPENDABOT)
        self.assertIn("interval: weekly", DEPENDABOT)
        self.assertIn("groups:\n      github-actions:\n        patterns: [\"*\"]", DEPENDABOT)
        self.assertIn("dependency-name: dtolnay/rust-toolchain", DEPENDABOT)

    def test_checkouts_keep_no_credentials(self):
        checkouts = [step for block in JOBS.values() for step in steps(block) if "actions/checkout@" in step]
        self.assertEqual(len(checkouts), WORKFLOW.count("actions/checkout@"))
        self.assertEqual(len(checkouts), 10)
        for step in checkouts:
            self.assertIn("persist-credentials: false", step)
        self.assertEqual(WORKFLOW.count("persist-credentials: false"), len(checkouts))

    def test_secret_scan_reads_every_commit_with_a_checked_binary(self):
        security = JOBS["security"]
        self.assertIn("fetch-depth: 0\n", security)
        self.assertRegex(security, r"[0-9a-f]{64}  \$RUNNER_TEMP/gitleaks\.tar\.gz\" \| sha256sum --check --strict\n")
        self.assertLess(security.index("sha256sum --check"), security.index("tar -xzf"))
        lane = (ROOT / "scripts/ci-checks.sh").read_text().split("\n  security)\n")[1]
        self.assertTrue(lane.lstrip().startswith('bash "$repository_root/scripts/ci-checks.sh" secrets\n'))

    def test_python_and_security_start_with_the_plan_and_the_gate_still_needs_them(self):
        for name in ("python", "security"):
            self.assertNotIn("needs:", JOBS[name], name)
            self.assertNotIn("needs.plan", JOBS[name], name)
        self.assertIn("needs: [plan, backend, frontend, frontend-tests, python, security, integration]", JOBS["verify"])
        for name in ("python", "security"):
            self.assertIn(f'"{name}": {{"result": "${{{{ needs.{name}.result }}}}"}}', JOBS["verify"])

    def test_gate_waits_for_every_check(self):
        """The jobs `verify` needs, the results it hands over and the jobs the gate expects are one list, and
        each job runs exactly when the plan flag the gate reads for it is set."""
        flags = load_script("ci-gate.py").JOB_FLAGS
        wanted = ["plan", *flags]
        needs = re.search(r"\n    needs: \[([^\]]+)\]", JOBS["verify"]).group(1).split(", ")
        handed = re.findall(r'"([\w-]+)": \{"result": "\$\{\{ needs\.([\w-]+)\.result \}\}"\}', JOBS["verify"])
        self.assertEqual(needs, wanted)
        self.assertEqual(handed, [(name, name) for name in wanted])
        self.assertEqual([name for name in JOBS if name not in ("verify", "release-build", "release")], wanted)
        for name, flag in flags.items():
            condition = re.search(r"\n    if: (.*)", JOBS[name])
            if name in ("python", "security"):  # Always selected.
                self.assertIsNone(condition, name)
            else:
                self.assertEqual(condition.group(1), f"needs.plan.outputs.{flag} == 'true'", name)
        self.assertNotIn("continue-on-error", "".join(JOBS[name] for name in wanted))

    def test_job_time_limits(self):
        limits = {name: int(re.search(r"\n    timeout-minutes: (\d+)", block).group(1)) for name, block in JOBS.items()}
        self.assertEqual(limits, {"plan": 5, "backend": 20, "frontend": 20, "frontend-tests": 20, "python": 5,
                                  "security": 20, "integration": 35, "verify": 5, "release-build": 25, "release": 15})

    def test_plan_has_no_matrix_output(self):
        self.assertNotIn("fromJSON", WORKFLOW)
        self.assertNotIn("matrix", (ROOT / "scripts/ci-plan.py").read_text())

    def test_shards_cover_every_test(self):
        """A matrix that misses a part would leave its tests out of a passing run."""
        self.assertEqual([name for name, block in JOBS.items() if "matrix:" in block], ["frontend-tests", "integration"])
        shards = json.loads((ROOT / "scripts/ci-integration-shards.json").read_text())["shards"]
        integration = JOBS["integration"]
        self.assertEqual(matrix(integration, "shard"), [shard["index"] for shard in shards])
        self.assertIn("ci-shards.py run-lanes --shard ${{ matrix.shard }} ", integration)
        self.assertIn("renderer-evidence-${{ github.sha }}-${{ github.run_attempt }}-${{ matrix.shard }}\n", integration)
        frontend = JOBS["frontend-tests"]
        parts = int(re.search(r"ci-checks\.sh frontend-tests \$\{\{ matrix\.part \}\}/(\d+)\n", frontend).group(1))
        self.assertEqual(matrix(frontend, "part"), list(range(1, parts + 1)))
        for block in (integration, frontend):
            self.assertIn("fail-fast: false", block)
            self.assertNotRegex(block, r"(?m)^\s+(exclude|include|max-parallel):")
        # The rest of the frontend checks, so the two jobs together run the whole lane.
        self.assertIn("run: bash scripts/ci-checks.sh frontend-checks\n", JOBS["frontend"])

    def test_least_privilege(self):
        self.assertIn("permissions:\n  contents: read\n", WORKFLOW)
        self.assertEqual([name for name, block in JOBS.items() if "actions: read" in block], ["plan"])
        self.assertNotRegex(WORKFLOW, r"(contents|actions|packages|id-token): write")

    def test_caches_are_written_from_main_only(self):
        for name in ("backend", "integration", "release-build"):
            self.assertIn("Swatinem/rust-cache@", JOBS[name], name)
            self.assertIn("save-if: ${{ github.ref == 'refs/heads/main' }}", JOBS[name], name)
        self.assertIn("save-cache: ${{ github.ref == 'refs/heads/main' }}", JOBS["frontend"])
        self.assertIn("save-cache: false\n", JOBS["frontend-tests"])

    def test_no_runner_machine_state_is_shared(self):
        for retired in ("kawave-ci-handoff", "ci-runner.py", "$HOME", "nice ", "runs_on"):
            self.assertNotIn(retired, WORKFLOW)

    def test_release_moves_build_outputs_as_artifacts(self):
        build, release = JOBS["release-build"], JOBS["release"]
        self.assertIn("if: needs.plan.outputs.release == 'true'", build)
        self.assertIn("cargo build --locked --release --manifest-path backend/Cargo.toml --bins", build)
        self.assertIn("package-release.py --stage-binaries", build)
        self.assertIn("name: release-binaries-${{ github.sha }}", build)
        self.assertIn("needs: [plan, verify, frontend, release-build]", release)
        self.assertIn("needs.verify.result == 'success' && needs.release-build.result == 'success'", release)
        self.assertIn("git merge-base --is-ancestor HEAD origin/main", release)
        self.assertIn("name: frontend-dist-${{ github.sha }}", JOBS["frontend"])
        for downloaded in ("frontend-dist-${{ github.sha }}", "release-binaries-${{ github.sha }}"):
            self.assertIn(f"name: {downloaded}", release)
        self.assertIn("--staged-binaries", release)
        # The VPS deployer looks for exactly this artifact name on successful main pushes.
        self.assertIn("name: kawave-linux-${{ github.sha }}", release)
        self.assertIn("retention-days: 30", release[release.index("name: kawave-linux-"):])
        # The report comes after the upload and can never fail the release.
        release_steps = steps(release)
        report = release_steps[-1]
        self.assertIn("name: Report the package checksum and migration changes", report)
        self.assertIn("continue-on-error: true", report)
        self.assertIn("sha256sum", report)
        self.assertIn("Migration files changed in this push: the automatic deployer will hold it for a manual release", report)
        self.assertIn("backend/migrations", report)
        self.assertIn("actions/upload-artifact@", release_steps[-2])

    def test_integration_uses_the_image_chrome_and_owns_its_evidence(self):
        block = JOBS["integration"]
        self.assertIn("KHANECT_DOCUMENT_RENDERER_EXECUTABLE: /opt/google/chrome/chrome", block)
        self.assertIn('test ! -L "$KHANECT_DOCUMENT_RENDERER_EXECUTABLE"', block)
        self.assertIn("ci-shards.py prepare", block)
        self.assertIn("ci-shards.py run-lanes", block)
        self.assertIn("KHANECT_DOCUMENT_PDF_EVIDENCE_DIR: ${{ runner.temp }}/", block)


if __name__ == "__main__":
    unittest.main()

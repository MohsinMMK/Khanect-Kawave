"""Contract for .github/workflows/verify.yml: GitHub-hosted runners only, stable check names, and a
release that moves its build outputs between runners as GitHub artifacts."""

import re
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (ROOT / ".github/workflows/verify.yml").read_text()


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


class HostedWorkflowTests(unittest.TestCase):
    def test_check_names_and_triggers_stay_stable(self):
        self.assertEqual(list(JOBS), ["plan", "backend", "frontend", "python", "security", "integration",
                                      "verify", "release-build", "release"])
        for trigger in ("push:", "pull_request:", "merge_group:", "workflow_dispatch:"):
            self.assertIn(f"\n  {trigger}", WORKFLOW)
        self.assertIn("needs: [plan, backend, frontend, python, security, integration]", JOBS["verify"])
        self.assertIn("if: always()", JOBS["verify"])

    def test_every_job_runs_on_a_github_hosted_runner(self):
        self.assertNotIn("self-hosted", WORKFLOW)
        for name, block in JOBS.items():
            self.assertRegex(block, r"\n    runs-on: ubuntu-24\.04\b", name)
            self.assertRegex(block, r"\n    timeout-minutes: \d+", name)

    def test_backend_phases_are_separate_steps(self):
        backend = JOBS["backend"]
        for lane in ("backend-format", "backend-lint", "backend-test"):
            self.assertIn(f"run: bash scripts/ci-checks.sh {lane}\n", backend)
        self.assertIn("timeout-minutes: 20\n", backend)

    def test_test_builds_fit_the_runner_memory(self):
        library = "run: cargo build --locked --lib --manifest-path backend/Cargo.toml\n"
        for name, step in (("backend", "run: bash scripts/ci-checks.sh backend-test"),
                           ("integration", "run: python3 scripts/ci-shards.py prepare")):
            block = JOBS[name]
            self.assertIn(library, block, name)
            test_step = block.index(step)
            self.assertLess(block.index(library), test_step, name)
            self.assertIn("CARGO_BUILD_JOBS: 1", block[block.rindex("- name:", 0, test_step):test_step], name)

    def test_least_privilege(self):
        self.assertIn("permissions:\n  contents: read\n", WORKFLOW)
        self.assertEqual([name for name, block in JOBS.items() if "actions: read" in block], ["plan"])
        self.assertNotRegex(WORKFLOW, r"(contents|actions|packages|id-token): write")

    def test_caches_are_written_from_main_only(self):
        for name in ("backend", "integration", "release-build"):
            self.assertIn("Swatinem/rust-cache@", JOBS[name], name)
            self.assertIn("save-if: ${{ github.ref == 'refs/heads/main' }}", JOBS[name], name)
        self.assertIn("save-cache: ${{ github.ref == 'refs/heads/main' }}", JOBS["frontend"])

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

    def test_integration_uses_the_image_chrome_and_owns_its_evidence(self):
        block = JOBS["integration"]
        self.assertIn("KHANECT_DOCUMENT_RENDERER_EXECUTABLE: /opt/google/chrome/chrome", block)
        self.assertIn('test ! -L "$KHANECT_DOCUMENT_RENDERER_EXECUTABLE"', block)
        self.assertIn("ci-shards.py prepare", block)
        self.assertIn("ci-shards.py run-lanes", block)
        self.assertIn("KHANECT_DOCUMENT_PDF_EVIDENCE_DIR: ${{ runner.temp }}/", block)


if __name__ == "__main__":
    unittest.main()

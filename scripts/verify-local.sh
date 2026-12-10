#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
verification_mode="${1:-quick}"
case "$verification_mode" in
  quick|full)
    if (( $# > 1 )); then printf 'quick/full take no comparison base.\n' >&2; exit 2; fi ;;
  focused)
    if (( $# != 2 )); then printf 'Usage: %s focused BASE\n' "$0" >&2; exit 2; fi ;;
  -h|--help)
    printf 'Usage: %s [quick|full|focused BASE]\n' "$0"
    printf 'quick: all normal format, lint, type, unit tests, and frontend build (unchanged frontend steps replay)\n'
    printf 'full: quick checks uncached, plus both audits, the secret scan, all owned integration tests and the browser journeys\n'
    printf 'focused BASE: conservative affected lanes, including uncommitted source; not full validation\n'
    exit 0 ;;
  *) printf 'Unknown verification mode: %s\n' "$verification_mode" >&2; exit 2 ;;
esac

require_renderer() {
  local renderer_path="${KHANECT_DOCUMENT_RENDERER_EXECUTABLE:-}"
  if [[ -z "$renderer_path" || "$renderer_path" != /* || ! -f "$renderer_path" || -L "$renderer_path" || ! -x "$renderer_path" ]]; then
    printf 'Full/renderer checks require KHANECT_DOCUMENT_RENDERER_EXECUTABLE to name an absolute regular Chrome/Chromium executable.\n' >&2
    exit 2
  fi
  if [[ -z "${KHANECT_DOCUMENT_PDF_EVIDENCE_DIR:-}" ]]; then
    KHANECT_DOCUMENT_PDF_EVIDENCE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/kawave-pdf-evidence.XXXXXX")"
    export KHANECT_DOCUMENT_PDF_EVIDENCE_DIR
  fi
  printf 'PDF evidence directory: %s\n' "$KHANECT_DOCUMENT_PDF_EVIDENCE_DIR"
}

if [[ "$verification_mode" == focused ]]; then
  plan_file="$(mktemp "${TMPDIR:-/tmp}/kawave-focused-plan.XXXXXX")"
  trap 'rm -f "$plan_file" "$plan_file.flags"' EXIT
  python3 "$repository_root/scripts/ci-plan.py" --base "$2" > "$plan_file"
  cat "$plan_file"
  python3 - "$plan_file" > "$plan_file.flags" <<'PYFLAGS'
import json
import sys
plan = json.load(open(sys.argv[1]))
keys = ("full", "backend", "frontend", "integration")
if plan.get("version") != 1 or not all(type(plan.get(key)) is bool for key in keys):
    raise ValueError("invalid focused plan")
print(" ".join(str(plan[key]).lower() for key in keys))
PYFLAGS
  read -r full_checks backend_checks frontend_checks integration_checks < "$plan_file.flags"
  if [[ "$full_checks" == true ]]; then
    printf 'Conservative fallback: running the complete full local gate.\n'
    bash "$repository_root/scripts/verify-local.sh" full
    exit 0
  fi
  if [[ "$backend_checks" == true ]]; then bash "$repository_root/scripts/ci-checks.sh" backend; fi
  if [[ "$frontend_checks" == true ]]; then
    KAWAVE_TASK_CACHE="${KAWAVE_TASK_CACHE:-1}" bash "$repository_root/scripts/ci-checks.sh" frontend
  fi
  bash "$repository_root/scripts/ci-checks.sh" python
  if [[ "$integration_checks" == true ]]; then
    # Currently the only selective backend lane is catalog media, without renderer tests.
    integration_dir="$(mktemp -d "${TMPDIR:-/tmp}/kawave-focused-integration.XXXXXX")"
    python3 "$repository_root/scripts/ci-shards.py" prepare --artifact-dir "$integration_dir/compiled"
    CI_PLAN_JSON="$(cat "$plan_file")" \
      python3 "$repository_root/scripts/ci-shards.py" run-lanes --artifact-dir "$integration_dir/compiled"
    rm -rf "$integration_dir"
  fi
  printf 'Focused selected lanes passed. Not a full-suite or dependency-audit result; CI audits both lockfiles and scans for secrets.\n'
  exit 0
fi

if [[ "$verification_mode" == full ]]; then
  require_renderer
  bash "$repository_root/scripts/ci-checks.sh" backend
  (cd "$repository_root/backend" && cargo audit)
  # Like CI: compile once, fail closed when an ignored test is missing from the manifest,
  # then run every integration test in parallel lanes with one PostgreSQL container each.
  integration_dir="$(mktemp -d "${TMPDIR:-/tmp}/kawave-full-integration.XXXXXX")"
  python3 "$repository_root/scripts/ci-shards.py" prepare --artifact-dir "$integration_dir/compiled"
  # The local run is not sharing a busy CI host, so the strict growth ratios apply.
  CI_PLAN_JSON="$(python3 "$repository_root/scripts/ci-plan.py" --full)" KAWAVE_PERF_STRICT=1 \
    python3 "$repository_root/scripts/ci-shards.py" run-lanes --artifact-dir "$integration_dir/compiled"
  rm -rf "$integration_dir"
  KAWAVE_TASK_CACHE=0 bash "$repository_root/scripts/ci-checks.sh" frontend
  (cd "$repository_root/frontend" && pnpm audit --json)
  bash "$repository_root/scripts/ci-checks.sh" secrets
  bash "$repository_root/scripts/ci-checks.sh" python
  # Last, because it is the slowest: the browser journeys on their own
  # disposable runtime (database 55200, API 18100, frontend 15200). The
  # frontend lane just built dist/, but clippy and cargo test leave the API
  # binaries as they were, so build them here rather than reuse stale ones.
  cargo build --locked --manifest-path "$repository_root/backend/Cargo.toml" --bins
  E2E_SKIP_BUILD=1 bash "$repository_root/scripts/e2e-local.sh"
  exit 0
fi

# Quick mode: the lanes are independent, so the short backend and Python lanes
# run beside the longer frontend lane. Their output is buffered and printed whole.
lane_logs="$(mktemp -d "${TMPDIR:-/tmp}/kawave-lanes.XXXXXX")"
trap 'rm -rf "$lane_logs"' EXIT
bash "$repository_root/scripts/ci-checks.sh" backend > "$lane_logs/backend" 2>&1 &
backend_pid=$!
bash "$repository_root/scripts/ci-checks.sh" python > "$lane_logs/python" 2>&1 &
python_pid=$!
frontend_status=0
# Unchanged passing frontend scripts replay from the Vite+ task cache;
# KAWAVE_TASK_CACHE=0 runs them all.
KAWAVE_TASK_CACHE="${KAWAVE_TASK_CACHE:-1}" bash "$repository_root/scripts/ci-checks.sh" frontend || frontend_status=$?
backend_status=0
wait "$backend_pid" || backend_status=$?
python_status=0
wait "$python_pid" || python_status=$?
for lane in backend python; do
  printf '\n==> %s lane\n' "$lane"
  cat "$lane_logs/$lane"
done
printf '\nLanes: frontend=%s backend=%s python=%s (0 = passed)\n' \
  "$frontend_status" "$backend_status" "$python_status"
if (( frontend_status != 0 || backend_status != 0 || python_status != 0 )); then exit 1; fi

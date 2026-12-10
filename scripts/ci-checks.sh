#!/usr/bin/env bash
# Independent check lanes. No application runtime, dotenv, or business database is used.
set -euo pipefail
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Only frontend-tests takes a second argument: the part of the suite to run, such as 1/3.
if (( $# < 1 || $# > 2 )) || { (( $# == 2 )) && [[ "$1" != frontend-tests || ! "$2" =~ ^[1-9]/[1-9]$ ]]; }; then
  printf 'Usage: %s backend|backend-format|backend-lint|backend-test|frontend|frontend-checks|python|secrets|security\n' "$0" >&2
  printf '       %s frontend-tests [PART/PARTS]\n' "$0" >&2
  exit 2
fi
case "$1" in
  # `backend` runs all three; CI runs them as separate steps, so a stalled
  # runner still shows which phase it stopped in.
  backend | backend-format | backend-lint | backend-test)
    cd "$repository_root/backend"
    if [[ "$1" == backend || "$1" == backend-format ]]; then cargo fmt --all -- --check; fi
    if [[ "$1" == backend || "$1" == backend-lint ]]; then cargo clippy --locked --all-targets -- -D warnings; fi
    if [[ "$1" == backend || "$1" == backend-test ]]; then cargo test --locked; fi
    ;;
  # `frontend` runs everything; CI runs the tests (frontend-tests) and the rest
  # (frontend-checks) as separate jobs.
  frontend | frontend-checks | frontend-tests)
    cd "$repository_root/frontend"
    pnpm install --frozen-lockfile
    # KAWAVE_TASK_CACHE=1 (local quick and focused runs) replays passing lint
    # and test runs from the Vite Task cache (`cached:*` tasks in
    # vite.config.ts) while their inputs are unchanged. CI and full mode run
    # everything. TypeScript 7's native tsc reads files the cache cannot see,
    # so typecheck and build always run.
    frontend_task() {
      local script_name=$1
      shift
      if [[ "${KAWAVE_TASK_CACHE:-0}" == 1 ]]; then
        pnpm exec vp run "cached:$script_name" "$@"
      else
        pnpm run "$script_name" "$@"
      fi
    }
    if [[ "$1" != frontend-tests ]]; then
      pnpm run typecheck
      frontend_task lint
      pnpm run design:lint
      pnpm exec vp fmt --check
    fi
    if [[ "$1" != frontend-checks ]]; then frontend_task test ${2:+"--shard=$2"}; fi
    if [[ "$1" != frontend-tests ]]; then
      pnpm run build
      # The build must stay within the start-up size limits.
      pnpm run size:check
    fi
    ;;
  python)
    python3 -m unittest discover -s "$repository_root/scripts/tests" -v
    ;;
  # Every commit on every branch, merges included, so a secret removed later is
  # still found. --redact hides the secret itself in the printed finding.
  secrets)
    cd "$repository_root"
    gitleaks git --no-banner --redact --verbose --log-opts="--full-history --all --remerge-diff"
    ;;
  security)
    bash "$repository_root/scripts/ci-checks.sh" secrets
    (cd "$repository_root/backend" && cargo audit)
    (cd "$repository_root/frontend" && pnpm audit --json)
    ;;
  *) printf 'Unknown check lane: %s\n' "$1" >&2; exit 2 ;;
esac

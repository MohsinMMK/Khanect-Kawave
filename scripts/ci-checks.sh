#!/usr/bin/env bash
# Independent check lanes. No application runtime, dotenv, or business database is used.
set -euo pipefail
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if (( $# != 1 )); then
  printf 'Usage: %s backend|backend-format|backend-lint|backend-test|frontend|python|security\n' "$0" >&2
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
  frontend)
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
    pnpm run typecheck
    frontend_task lint
    pnpm run design:lint
    pnpm exec vp fmt --check
    frontend_task test
    pnpm run build
    # The build must stay within the start-up size limits.
    pnpm run size:check
    ;;
  python)
    python3 -m unittest discover -s "$repository_root/scripts/tests" -v
    ;;
  security)
    (cd "$repository_root/backend" && cargo audit)
    (cd "$repository_root/frontend" && pnpm audit --json)
    ;;
  *) printf 'Unknown check lane: %s\n' "$1" >&2; exit 2 ;;
esac

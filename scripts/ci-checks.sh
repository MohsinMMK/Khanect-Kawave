#!/usr/bin/env bash
# Independent check lanes. No application runtime, dotenv, or business database is used.
set -euo pipefail
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if (( $# != 1 )); then
  printf 'Usage: %s backend|frontend|python|security\n' "$0" >&2
  exit 2
fi
case "$1" in
  backend)
    cd "$repository_root/backend"
    cargo fmt --all -- --check
    cargo clippy --locked --all-targets -- -D warnings
    cargo test --locked
    ;;
  frontend)
    cd "$repository_root/frontend"
    pnpm install --frozen-lockfile
    pnpm run typecheck
    pnpm run lint
    pnpm run design:lint
    pnpm exec vp fmt --check
    pnpm exec vp test --run --maxWorkers=1 --no-file-parallelism
    pnpm run build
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

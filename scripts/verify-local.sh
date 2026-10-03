#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
verification_mode="${1:-quick}"

case "$verification_mode" in
  quick|full) ;;
  -h|--help)
    printf 'Usage: %s [quick|full]\n' "$0"
    printf 'quick: format, lint, type, unit tests, and frontend build\n'
    printf 'full: quick checks plus dependency audits and disposable-database integration tests\n'
    exit 0
    ;;
  *)
    printf 'Unknown verification mode: %s\n' "$verification_mode" >&2
    exit 2
    ;;
esac

if (( $# > 1 )); then
  printf 'Usage: %s [quick|full]\n' "$0" >&2
  exit 2
fi

if [[ "$verification_mode" == full ]]; then
  renderer_path="${KHANECT_DOCUMENT_RENDERER_EXECUTABLE:-}"
  if [[ -z "$renderer_path" || "$renderer_path" != /* || ! -f "$renderer_path" || -L "$renderer_path" || ! -x "$renderer_path" ]]; then
    printf 'Full checks require KHANECT_DOCUMENT_RENDERER_EXECUTABLE to name an absolute regular Chrome/Chromium executable.\n' >&2
    exit 2
  fi
  if [[ -z "${KHANECT_DOCUMENT_PDF_EVIDENCE_DIR:-}" ]]; then
    KHANECT_DOCUMENT_PDF_EVIDENCE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/kawave-pdf-evidence.XXXXXX")"
    export KHANECT_DOCUMENT_PDF_EVIDENCE_DIR
  fi
  printf 'PDF evidence directory: %s\n' "$KHANECT_DOCUMENT_PDF_EVIDENCE_DIR"
fi

(
  cd "$repository_root/backend"
  cargo fmt --all -- --check
  cargo clippy --all-targets -- -D warnings
  cargo test
  if [[ "$verification_mode" == full ]]; then
    cargo audit
    cargo test -- --ignored --test-threads=1
  fi
)

(
  cd "$repository_root/frontend"
  pnpm install --frozen-lockfile
  pnpm run typecheck
  pnpm run lint
  pnpm run design:lint
  pnpm exec vp fmt --check
  pnpm exec vp test --run --maxWorkers=1 --no-file-parallelism
  pnpm run build
  if [[ "$verification_mode" == full ]]; then
    pnpm audit --json
  fi
)

python3 -m unittest discover -s "$repository_root/scripts/tests" -v

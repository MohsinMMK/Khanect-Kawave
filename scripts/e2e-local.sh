#!/usr/bin/env bash
# Browser journey tests against a disposable runtime on the isolated ports
# (database 55200, API 18100, frontend 15200). Everything this script starts
# it also stops, by exact process ID and container ID. It never touches the
# protected ports, backend/.env or an existing container.
#
#   scripts/e2e-local.sh                 screen appearance checks, every journey,
#                                        then the speed checks
#   scripts/e2e-local.sh --update-looks  save new screen pictures and stop
#   scripts/e2e-local.sh --serve         start the runtime and wait (Ctrl+C stops)
#   scripts/e2e-local.sh --serve --large the same, grown into the large shop
#   scripts/e2e-local.sh -- <args>       pass arguments to `playwright test`
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
database_port=55200
api_port=18100
frontend_port=15200
serve_only=false
large_shop=false
update_looks=false
playwright_args=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --serve) serve_only=true; shift ;;
    --large) large_shop=true; shift ;;
    --update-looks) update_looks=true; shift ;;
    --) shift; playwright_args=("$@"); break ;;
    *) printf 'Usage: %s [--serve [--large] | --update-looks] [-- playwright arguments]\n' "$0" >&2; exit 2 ;;
  esac
done

chrome="${KHANECT_DOCUMENT_RENDERER_EXECUTABLE:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
if [[ ! -x "$chrome" ]]; then
  printf 'Chrome not found. Set KHANECT_DOCUMENT_RENDERER_EXECUTABLE to a Chrome or Chromium binary.\n' >&2
  exit 2
fi
command -v lsof >/dev/null || { echo "lsof is required" >&2; exit 2; }
for port in "$database_port" "$api_port" "$frontend_port"; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    printf 'Port %s is in use. Stop its owner yourself; this script never stops an incumbent.\n' "$port" >&2
    exit 2
  fi
done

runtime_dir="$(mktemp -d "${TMPDIR:-/tmp}/kawave-e2e.XXXXXX")"
container_id=""
api_pid=""
frontend_pid=""
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  # The preview is a pnpm wrapper; stop its server child first so port 15200 is released.
  [[ -n "$frontend_pid" ]] && { pkill -TERM -P "$frontend_pid" 2>/dev/null || true; }
  [[ -n "$frontend_pid" ]] && kill "$frontend_pid" 2>/dev/null || true
  [[ -n "$api_pid" ]] && kill "$api_pid" 2>/dev/null || true
  [[ -n "$frontend_pid" ]] && wait "$frontend_pid" 2>/dev/null || true
  [[ -n "$api_pid" ]] && wait "$api_pid" 2>/dev/null || true
  [[ -n "$container_id" ]] && docker rm -fv "$container_id" >/dev/null 2>&1 || true
  if [[ $status -ne 0 && -s "$runtime_dir/api.log" ]]; then
    printf '\nLast API log lines:\n' >&2
    tail -n 20 "$runtime_dir/api.log" >&2
  fi
  rm -rf "$runtime_dir"
  exit "$status"
}
trap cleanup EXIT INT TERM

wait_for() {
  local description=$1 attempts=$2
  shift 2
  for ((attempt = 0; attempt < attempts; attempt++)); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  printf 'Timed out waiting for %s.\n' "$description" >&2
  return 1
}

target_dir="${CARGO_TARGET_DIR:-$repository_root/backend/target}"
api_binary="$target_dir/debug/khanect-api"
bootstrap_binary="$target_dir/debug/khanect-bootstrap"
# E2E_SKIP_BUILD=1 (set by verify-local.sh full, which just built both) reuses the
# existing build, and falls back to building when an artifact is missing.
if [[ "${E2E_SKIP_BUILD:-0}" == 1 && -x "$api_binary" && -x "$bootstrap_binary" \
  && -f "$repository_root/frontend/dist/index.html" ]]; then
  printf 'Reusing the existing API and frontend build (E2E_SKIP_BUILD=1).\n'
else
  printf 'Building the API and the frontend...\n'
  cargo build --locked --manifest-path "$repository_root/backend/Cargo.toml" --bins
  (cd "$repository_root/frontend" && pnpm install --frozen-lockfile && pnpm run build)
fi

container_id="$(docker run -d --name "khanect-e2e-$$" \
  -e POSTGRES_USER=khanect -e POSTGRES_PASSWORD=sandbox-only \
  -e POSTGRES_DB=khanect -p "127.0.0.1:$database_port:5432" postgres:18.6)"
wait_for 'the disposable database' 60 \
  docker exec "$container_id" psql -U khanect -d khanect -c 'select 1'

# An empty dotenv stops the API from discovering an ancestor .env file.
printf '# Deliberately isolated dotenv file\n' > "$runtime_dir/.env"
password_file="$runtime_dir/owner-password"
(umask 077 && openssl rand -hex 16 > "$password_file")
export DATABASE_URL="postgres://khanect:sandbox-only@127.0.0.1:$database_port/khanect"
export BIND_ADDR="127.0.0.1:$api_port"
export ALLOWED_ORIGINS="http://127.0.0.1:$frontend_port"
export COOKIE_SECURE=false
# Webhooks: a sealing key of this run alone, and the address answers name.
KHANECT_INTEGRATIONS_SEAL_KEY="$(openssl rand -base64 32)"
export KHANECT_INTEGRATIONS_SEAL_KEY
export KHANECT_PUBLIC_APP_URL="http://127.0.0.1:$frontend_port"
export RUST_LOG=warn
export KHANECT_BOOTSTRAP_USERNAME=sandbox_owner
# Creates the owner in the database DATABASE_URL names, then starts the API on it.
start_api() {
  (
    cd "$runtime_dir"
    KHANECT_BOOTSTRAP_PASSWORD="$(cat "$password_file")" \
      "$bootstrap_binary"
  )
  (cd "$runtime_dir" && exec "$api_binary") \
    >> "$runtime_dir/api.log" 2>&1 &
  api_pid=$!
  wait_for 'the API' 90 curl -fsS "http://127.0.0.1:$api_port/api/ready"
}
start_api

(
  cd "$repository_root/frontend"
  KHANECT_API_PROXY_TARGET="http://127.0.0.1:$api_port" \
    exec pnpm exec vp preview --host 127.0.0.1 --port "$frontend_port" --strictPort
) > "$runtime_dir/frontend.log" 2>&1 &
frontend_pid=$!
wait_for 'the frontend' 60 curl -fsS "http://127.0.0.1:$frontend_port/login"

printf 'Loading fictional sample data...\n'
python3 "$repository_root/scripts/load_sample_data.py" \
  --username sandbox_owner --password-file "$password_file" --transactions

# The large fictional shop gets its own empty database in the same container:
# its history starts three years back, and the product rightly refuses to
# back-date into a shop that already has records. The API moves over to it.
load_large_shop() {
  printf 'Growing the large fictional shop (about a minute)...\n'
  kill "$api_pid" && wait "$api_pid" 2>/dev/null || true
  docker exec "$container_id" createdb -U khanect khanect_large
  export DATABASE_URL="postgres://khanect:sandbox-only@127.0.0.1:$database_port/khanect_large"
  start_api
  python3 "$repository_root/scripts/load_large_shop.py" \
    --username sandbox_owner --password-file "$password_file" \
    --container "$container_id" --database khanect_large
}

export E2E_BASE_URL="http://127.0.0.1:$frontend_port"
export E2E_USERNAME=sandbox_owner
export E2E_PASSWORD_FILE="$password_file"
export E2E_CHROME="$chrome"

if [[ "$serve_only" == true ]]; then
  [[ "$large_shop" == true ]] && load_large_shop
  printf '\nRuntime ready at %s (owner sandbox_owner, password in %s).\n' \
    "$E2E_BASE_URL" "$password_file"
  printf 'Run journeys from frontend/ with the E2E_* variables above. Ctrl+C stops everything.\n'
  printf 'E2E_BASE_URL=%s E2E_USERNAME=%s E2E_PASSWORD_FILE=%s\n' \
    "$E2E_BASE_URL" "$E2E_USERNAME" "$E2E_PASSWORD_FILE" > "$repository_root/frontend/e2e/.runtime-env"
  wait "$api_pid"
  exit 0
fi

cd "$repository_root/frontend"

# The screen appearance checks run first, on the sample shop exactly as it was
# loaded: a journey that posts a sale would change the pictures.
if [[ "$update_looks" == true ]]; then
  rm -rf e2e/looks/pictures
  E2E_LOOKS=1 pnpm exec playwright test --config e2e/playwright.config.ts \
    --update-snapshots ${playwright_args[@]+"${playwright_args[@]}"}
  printf '\nNew pictures are in frontend/e2e/looks/pictures. Look at them in the git diff before committing.\n'
  exit 0
fi
if [[ ${#playwright_args[@]} -eq 0 ]]; then
  E2E_LOOKS=1 pnpm exec playwright test --config e2e/playwright.config.ts
fi

pnpm exec playwright test --config e2e/playwright.config.ts ${playwright_args[@]+"${playwright_args[@]}"}

# The speed checks run last, on the same runtime grown into the large shop.
# A run narrowed with playwright arguments skips them.
if [[ ${#playwright_args[@]} -eq 0 ]]; then
  load_large_shop
  E2E_SPEED=1 pnpm exec playwright test --config e2e/playwright.config.ts
fi

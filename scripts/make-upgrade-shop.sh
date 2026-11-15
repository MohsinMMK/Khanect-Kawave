#!/usr/bin/env bash
# Saves a fictional shop as one release left it, for the upgrade test
# (backend/src/live_tests_upgrade.rs). It builds the backend of the given
# commit in a temporary directory, runs it on the isolated ports (database
# 55200, API 18100) against a disposable database, loads the sample shop,
# closes an earlier period and writes backend/fixtures/upgrade/shop-NNNN.sql,
# where NNNN is that release's last business migration.
#
# Everything this script starts it also stops, by exact process ID and
# container ID. It never touches the protected ports, backend/.env or an
# existing container.
#
#   scripts/make-upgrade-shop.sh <commit>     for example the production commit
set -euo pipefail

if [[ $# -ne 1 ]]; then
  printf 'Usage: %s <commit>\n' "$0" >&2
  exit 2
fi
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
commit="$(git -C "$repository_root" rev-parse --verify "$1^{commit}")"
database_port=55200
api_port=18100
# The loader sends this origin; no frontend is started.
origin="http://127.0.0.1:15200"
# The password every disposable test owner uses; the upgrade test signs in with it.
owner_password="disposable-test-password"

command -v lsof >/dev/null || { echo "lsof is required" >&2; exit 2; }
for port in "$database_port" "$api_port"; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    printf 'Port %s is in use. Stop its owner yourself; this script never stops an incumbent.\n' "$port" >&2
    exit 2
  fi
done

work_dir="$(mktemp -d "${TMPDIR:-/tmp}/kawave-upgrade-shop.XXXXXX")"
container_id=""
api_pid=""
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  [[ -n "$api_pid" ]] && kill "$api_pid" 2>/dev/null || true
  [[ -n "$api_pid" ]] && wait "$api_pid" 2>/dev/null || true
  [[ -n "$container_id" ]] && docker rm -fv "$container_id" >/dev/null 2>&1 || true
  if [[ $status -ne 0 && -s "$work_dir/api.log" ]]; then
    printf '\nLast API log lines:\n' >&2
    tail -n 20 "$work_dir/api.log" >&2
  fi
  rm -rf "$work_dir"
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

printf 'Building the backend of %s...\n' "$commit"
mkdir "$work_dir/source" "$work_dir/runtime"
git -C "$repository_root" archive "$commit" backend scripts/load_sample_data.py scripts/fixtures \
  | tar -x -C "$work_dir/source"
cargo build --locked --manifest-path "$work_dir/source/backend/Cargo.toml" \
  --bin khanect-api --bin khanect-bootstrap

container_id="$(docker run -d --name "khanect-upgrade-shop-$$" \
  -e POSTGRES_USER=khanect -e POSTGRES_PASSWORD=sandbox-only \
  -e POSTGRES_DB=khanect -p "127.0.0.1:$database_port:5432" postgres:18.6)"
wait_for 'the disposable database' 60 \
  docker exec "$container_id" psql -U khanect -d khanect -c 'select 1'

# An empty dotenv stops the API from discovering an ancestor .env file.
printf '# Deliberately isolated dotenv file\n' > "$work_dir/runtime/.env"
password_file="$work_dir/runtime/owner-password"
(umask 077 && printf '%s\n' "$owner_password" > "$password_file")
export DATABASE_URL="postgres://khanect:sandbox-only@127.0.0.1:$database_port/khanect"
export BIND_ADDR="127.0.0.1:$api_port"
export ALLOWED_ORIGINS="$origin"
export COOKIE_SECURE=false
export RUST_LOG=warn
export KHANECT_BOOTSTRAP_USERNAME=sandbox_owner
(
  cd "$work_dir/runtime"
  KHANECT_BOOTSTRAP_PASSWORD="$owner_password" \
    "$work_dir/source/backend/target/debug/khanect-bootstrap"
)
(cd "$work_dir/runtime" && exec "$work_dir/source/backend/target/debug/khanect-api") \
  > "$work_dir/api.log" 2>&1 &
api_pid=$!
wait_for 'the API' 90 curl -fsS "http://127.0.0.1:$api_port/api/ready"

printf 'Loading fictional sample data...\n'
python3 "$work_dir/source/scripts/load_sample_data.py" \
  --username sandbox_owner --password-file "$password_file" \
  --base-url "http://127.0.0.1:$api_port" --transactions

# A closed period before the loader's open one, made through the release's own API.
python3 - "$api_port" "$origin" "$password_file" <<'PYTHON'
import http.cookiejar
import json
import sys
import urllib.request
from datetime import date, timedelta

port, origin, password_file = sys.argv[1:4]
cookies = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cookies))


def request(method: str, path: str, body: object = None) -> object:
    headers = {"Content-Type": "application/json", "Origin": origin}
    csrf = next((c.value for c in cookies if c.name == "khanect_csrf"), None)
    if csrf:
        headers["x-csrf-token"] = csrf
    data = json.dumps(body).encode() if body is not None else None
    target = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}", data=data, headers=headers, method=method
    )
    with opener.open(target, timeout=60) as response:
        return json.load(response)


with open(password_file) as source:
    password = source.read().strip()
request("POST", "/api/auth/login", {"username": "sandbox_owner", "password": password})
earliest = min(date.fromisoformat(p["starts_on"]) for p in request("GET", "/api/periods"))
ends_on = earliest - timedelta(days=1)
period = request(
    "POST",
    "/api/periods",
    {
        "name": f"{ends_on:%B %Y}",
        "starts_on": ends_on.replace(day=1).isoformat(),
        "ends_on": ends_on.isoformat(),
    },
)
closed = request("POST", f"/api/periods/{period['id']}/close")
print("Closed period:", closed["name"])
PYTHON

kill "$api_pid"
wait "$api_pid" 2>/dev/null || true
api_pid=""

version="$(docker exec "$container_id" psql -U khanect -d khanect -Atc \
  'select max(version) from public._sqlx_migrations where success')"
saved_shop="$repository_root/backend/fixtures/upgrade/shop-$(printf '%04d' "$version").sql"
if [[ -e "$saved_shop" ]]; then
  printf '%s already exists. A saved shop is never replaced.\n' "$saved_shop" >&2
  exit 2
fi
mkdir -p "$(dirname "$saved_shop")"
# psql's \restrict lines are left out: the test restores the file as plain SQL.
docker exec "$container_id" pg_dump -U khanect -d khanect \
  --no-owner --no-privileges --inserts --rows-per-insert=500 \
  | grep -v -E '^\\(un)?restrict ' > "$saved_shop"
printf 'Saved %s. Add it to SAVED_SHOPS in backend/src/live_tests_upgrade.rs.\n' "$saved_shop"

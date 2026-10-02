#!/usr/bin/env bash
set -euo pipefail

: "${KHANECT_REHEARSAL_TEST_ADMIN_URL:?isolated loopback PostgreSQL admin URL is required}"
: "${KHANECT_REHEARSAL_TEST_PORT:?isolated PostgreSQL port is required}"

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
python3 "$script_dir/rehearsal-db-validate.py" \
  "$KHANECT_REHEARSAL_TEST_ADMIN_URL" postgres "$KHANECT_REHEARSAL_TEST_PORT" \
  --allow-admin

source_name="khanect_rehearsal_source_guard_$$"
restore_name="khanect_rehearsal_restore_guard_$$"
temporary_directory=$(mktemp -d)
backup_file="$temporary_directory/rehearsal.sql"
failed_backup="$temporary_directory/rehearsal-invalid.sql"

database_url() {
  python3 - "$KHANECT_REHEARSAL_TEST_ADMIN_URL" "$1" <<'PY'
from __future__ import annotations
import sys
from urllib.parse import urlsplit, urlunsplit

parsed = urlsplit(sys.argv[1])
print(urlunsplit((parsed.scheme, parsed.netloc, f"/{sys.argv[2]}", "", "")))
PY
}

source_url=$(database_url "$source_name")
restore_url=$(database_url "$restore_name")

cleanup() {
  dropdb --if-exists --maintenance-db="$KHANECT_REHEARSAL_TEST_ADMIN_URL" "$restore_name" >/dev/null 2>&1 || true
  dropdb --if-exists --maintenance-db="$KHANECT_REHEARSAL_TEST_ADMIN_URL" "$source_name" >/dev/null 2>&1 || true
  rm -rf "$temporary_directory"
}
trap cleanup EXIT INT TERM

createdb --maintenance-db="$KHANECT_REHEARSAL_TEST_ADMIN_URL" "$source_name"
createdb --maintenance-db="$KHANECT_REHEARSAL_TEST_ADMIN_URL" "$restore_name"
psql -X "$source_url" --set=ON_ERROR_STOP=1 -c \
  "CREATE TABLE guard_source (id integer PRIMARY KEY); INSERT INTO guard_source VALUES (1);" >/dev/null

DATABASE_URL="$source_url" \
KHANECT_REHEARSAL_DB_NAME="$source_name" \
KHANECT_REHEARSAL_DB_PORT="$KHANECT_REHEARSAL_TEST_PORT" \
KHANECT_BACKUP_FILE="$backup_file" \
  "$script_dir/backup-rehearsal-db.sh" >/dev/null

if DATABASE_URL="$source_url" \
  KHANECT_REHEARSAL_DB_NAME="$source_name" \
  KHANECT_REHEARSAL_DB_PORT="$KHANECT_REHEARSAL_TEST_PORT" \
  KHANECT_BACKUP_FILE="$backup_file" \
  "$script_dir/backup-rehearsal-db.sh" >/dev/null 2>&1; then
  echo "existing backup output was not rejected" >&2
  exit 1
fi

psql -X "$restore_url" --set=ON_ERROR_STOP=1 -c "CREATE SCHEMA guard_nonempty" >/dev/null
if DATABASE_URL="$restore_url" \
  KHANECT_REHEARSAL_SOURCE_DB_NAME="$source_name" \
  KHANECT_REHEARSAL_DB_NAME="$restore_name" \
  KHANECT_REHEARSAL_DB_PORT="$KHANECT_REHEARSAL_TEST_PORT" \
  KHANECT_BACKUP_FILE="$backup_file" \
  "$script_dir/restore-rehearsal-db.sh" >/dev/null 2>&1; then
  echo "non-empty destination schema was not rejected" >&2
  exit 1
fi

dropdb --maintenance-db="$KHANECT_REHEARSAL_TEST_ADMIN_URL" "$restore_name"
createdb --maintenance-db="$KHANECT_REHEARSAL_TEST_ADMIN_URL" "$restore_name"
cp "$backup_file" "$failed_backup"
printf '\nSELECT 1 / 0;\n' >> "$failed_backup"
if DATABASE_URL="$restore_url" \
  KHANECT_REHEARSAL_SOURCE_DB_NAME="$source_name" \
  KHANECT_REHEARSAL_DB_NAME="$restore_name" \
  KHANECT_REHEARSAL_DB_PORT="$KHANECT_REHEARSAL_TEST_PORT" \
  KHANECT_BACKUP_FILE="$failed_backup" \
  "$script_dir/restore-rehearsal-db.sh" >/dev/null 2>&1; then
  echo "invalid restore unexpectedly succeeded" >&2
  exit 1
fi
if [[ "$(psql -X "$restore_url" -Atc "SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'")" != "0" ]]; then
  echo "failed restore left public objects behind" >&2
  exit 1
fi

DATABASE_URL="$restore_url" \
KHANECT_REHEARSAL_SOURCE_DB_NAME="$source_name" \
KHANECT_REHEARSAL_DB_NAME="$restore_name" \
KHANECT_REHEARSAL_DB_PORT="$KHANECT_REHEARSAL_TEST_PORT" \
KHANECT_BACKUP_FILE="$backup_file" \
  "$script_dir/restore-rehearsal-db.sh" >/dev/null

if [[ "$(psql -X "$restore_url" -Atc "SELECT COUNT(*) FROM guard_source")" != "1" ]]; then
  echo "successful restore did not preserve source data" >&2
  exit 1
fi

echo "rehearsal database guard integration passed"

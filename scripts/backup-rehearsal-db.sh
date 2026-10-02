#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${KHANECT_REHEARSAL_DB_NAME:?KHANECT_REHEARSAL_DB_NAME is required}"
: "${KHANECT_REHEARSAL_DB_PORT:?KHANECT_REHEARSAL_DB_PORT is required}"
: "${KHANECT_BACKUP_FILE:?KHANECT_BACKUP_FILE is required}"

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
python3 "$script_dir/rehearsal-db-validate.py" \
  "$DATABASE_URL" "$KHANECT_REHEARSAL_DB_NAME" "$KHANECT_REHEARSAL_DB_PORT"
if [[ -e "$KHANECT_BACKUP_FILE" ]]; then
  echo "backup target already exists; choose a new file" >&2
  exit 2
fi

actual_name=$(psql -X "$DATABASE_URL" -Atc "select current_database()")
if [[ "$actual_name" != "$KHANECT_REHEARSAL_DB_NAME" ]]; then
  echo "connected source database does not match the explicit rehearsal name" >&2
  exit 2
fi

backup_directory=$(dirname "$KHANECT_BACKUP_FILE")
backup_basename=$(basename "$KHANECT_BACKUP_FILE")
if [[ ! -d "$backup_directory" ]]; then
  echo "backup destination directory does not exist" >&2
  exit 2
fi
umask 077
temporary_backup=$(mktemp "$backup_directory/.${backup_basename}.tmp.XXXXXX")
cleanup() {
  rm -f "$temporary_backup"
}
trap cleanup EXIT INT TERM
pg_dump --format=plain --no-owner --no-privileges "$DATABASE_URL" \
  | sed '/^SET transaction_timeout =/d' > "$temporary_backup"
test -s "$temporary_backup"
chmod 600 "$temporary_backup"
ln "$temporary_backup" "$KHANECT_BACKUP_FILE"
rm -f "$temporary_backup"
trap - EXIT INT TERM
echo "rehearsal backup created"

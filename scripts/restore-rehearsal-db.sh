#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?destination DATABASE_URL is required}"
: "${KHANECT_REHEARSAL_SOURCE_DB_NAME:?KHANECT_REHEARSAL_SOURCE_DB_NAME is required}"
: "${KHANECT_REHEARSAL_DB_NAME:?KHANECT_REHEARSAL_DB_NAME is required}"
: "${KHANECT_REHEARSAL_DB_PORT:?KHANECT_REHEARSAL_DB_PORT is required}"
: "${KHANECT_BACKUP_FILE:?KHANECT_BACKUP_FILE is required}"

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
python3 "$script_dir/rehearsal-db-validate.py" \
  "$DATABASE_URL" "$KHANECT_REHEARSAL_DB_NAME" "$KHANECT_REHEARSAL_DB_PORT" \
  --source-name "$KHANECT_REHEARSAL_SOURCE_DB_NAME"
if [[ ! -s "$KHANECT_BACKUP_FILE" ]]; then
  echo "backup file is missing or empty" >&2
  exit 2
fi

actual_name=$(psql -X "$DATABASE_URL" -Atc "select current_database()")
if [[ "$actual_name" != "$KHANECT_REHEARSAL_DB_NAME" ]]; then
  echo "connected destination database does not match the explicit rehearsal name" >&2
  exit 2
fi
object_count=$(psql -X "$DATABASE_URL" -Atc "
  SELECT
    (SELECT COUNT(*) FROM pg_namespace
      WHERE nspname !~ '^pg_' AND nspname NOT IN ('public','information_schema'))
    + (SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public')
    + (SELECT COUNT(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public')
    + (SELECT COUNT(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
      WHERE n.nspname='public' AND t.typtype IN ('d','e','r','m'))
    + (SELECT COUNT(*) FROM pg_extension WHERE extname<>'plpgsql')")
if [[ "$object_count" != "0" ]]; then
  echo "destination contains non-default schemas or objects; restore is intentionally non-overwriting" >&2
  exit 2
fi

psql -X "$DATABASE_URL" --single-transaction --set=ON_ERROR_STOP=1 \
  --file="$KHANECT_BACKUP_FILE" >/dev/null
echo "rehearsal restore completed"

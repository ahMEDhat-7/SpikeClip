#!/usr/bin/env bash
# C5 (audit S-5) — restore a dump produced by scripts/backup-db.sh.
#
# Usage: scripts/restore-db.sh <dump.sql.gz> <target-db> --yes
#
# The target database is DROPPED (WITH FORCE) and recreated before loading,
# so this is destructive by design — the explicit --yes is mandatory.
# System databases (postgres, template0, template1) are refused outright.
# The load runs with ON_ERROR_STOP=1: any SQL error aborts with a non-zero
# exit instead of leaving a half-restored database silently.
#
# Environment: same PG_CONTAINER / PG_DATABASE / PG_USER as backup-db.sh
# (PG_DATABASE only names the SOURCE the dump came from; the target is the
# second argument). See docs/RUNBOOK.md §Backups for the full procedure.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib-pg.sh
source "$SCRIPT_DIR/lib-pg.sh"

usage() {
  echo "Usage: $0 <dump.sql.gz> <target-db> --yes" >&2
  exit 2
}

[ $# -eq 3 ] || usage
DUMP="$1"
TARGET_DB="$2"
[ "$3" = "--yes" ] || usage

[ -f "$DUMP" ] || die "dump file not found: $DUMP"
gzip -t "$DUMP" || die "dump file is not valid gzip: $DUMP"

case "$TARGET_DB" in
  postgres|template0|template1) die "refusing to touch system database '$TARGET_DB'" ;;
esac

echo "Restoring $DUMP into '$TARGET_DB' (container=${PG_CID:-local psql}) ..."
# Separate statements: psql -c with multiple statements runs them as one
# implicit transaction, and DROP DATABASE refuses to run inside one.
run_psql postgres "DROP DATABASE IF EXISTS \"$TARGET_DB\" WITH (FORCE);"
run_psql postgres "CREATE DATABASE \"$TARGET_DB\";"

if [ -n "$PG_CID" ]; then
  gunzip -c "$DUMP" | docker exec -i "$PG_CID" psql -U "$PG_USER" -d "$TARGET_DB" -v ON_ERROR_STOP=1 -q
else
  gunzip -c "$DUMP" | psql -h "${PGHOST:-localhost}" -p "${PGPORT:-5432}" -U "$PG_USER" -d "$TARGET_DB" -v ON_ERROR_STOP=1 -q
fi

TABLES="$(table_list "$TARGET_DB" | wc -l | tr -d ' ')"
echo "OK: restored into '$TARGET_DB' ($TABLES public tables)"

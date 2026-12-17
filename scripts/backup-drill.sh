#!/usr/bin/env bash
# C5 (audit S-5) — backup & restore DRILL: proves the whole path round-trips.
#
#   1. backup-db.sh  -> timestamped dump of $PG_DATABASE
#   2. restore-db.sh -> into <database>_restore_drill (dropped+recreated)
#   3. verify        -> public table list AND per-table row counts must be
#                       byte-identical between source and restored database
#   4. cleanup       -> drill database dropped; dump kept only on FAILURE
#
# Runs in CI (backup-drill job, after `prisma migrate deploy` so the schema
# is real) and on any dev machine — see docs/RUNBOOK.md §Backups. Exit 0 =
# "backup/restore is verified"; non-zero = DO NOT TRUST your backups.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib-pg.sh
source "$SCRIPT_DIR/lib-pg.sh"

DRILL_DIR="$(mktemp -d "${TMPDIR:-/tmp}/spikeclip-drill.XXXXXX")"
TARGET_DB="${PG_DATABASE}_restore_drill"
FAILED=1

cleanup() {
  if [ "$FAILED" -eq 0 ]; then
    run_psql postgres "DROP DATABASE IF EXISTS \"$TARGET_DB\" WITH (FORCE);" >/dev/null 2>&1 || true
    rm -rf "$DRILL_DIR"
  else
    echo "DRILL FAILED — artifacts kept for inspection: $DRILL_DIR (source dump), database '$TARGET_DB'" >&2
  fi
}
trap cleanup EXIT

echo "=== SpikeClip backup/restore drill ==="
echo "source database: $PG_DATABASE (container=${PG_CID:-local pg_*})"

# 1. Backup into the drill directory.
BACKUP_DIR="$DRILL_DIR" BACKUP_RETENTION_DAYS=0 "$SCRIPT_DIR/backup-db.sh"
DUMP="$(ls -t "$DRILL_DIR"/spikeclips-*.sql.gz | head -1)"

# 2. Restore into the throwaway database.
"$SCRIPT_DIR/restore-db.sh" "$DUMP" "$TARGET_DB" --yes

# 3. Verify schema (table list) and data (per-table row counts) match.
SRC_TABLES="$(table_list "$PG_DATABASE")"
TGT_TABLES="$(table_list "$TARGET_DB")"
if [ "$SRC_TABLES" != "$TGT_TABLES" ]; then
  echo "Schema mismatch between source and restored database:" >&2
  diff <(echo "$SRC_TABLES") <(echo "$TGT_TABLES") >&2 || true
  exit 1
fi

SRC_DATA="$(data_fingerprint "$PG_DATABASE")"
TGT_DATA="$(data_fingerprint "$TARGET_DB")"
if [ "$SRC_DATA" != "$TGT_DATA" ]; then
  echo "Row-count mismatch between source and restored database:" >&2
  diff <(echo "$SRC_DATA") <(echo "$TGT_DATA") >&2 || true
  exit 1
fi

TABLE_COUNT="$(echo "$SRC_TABLES" | grep -c . || true)"
echo "=== DRILL PASS: $TABLE_COUNT tables, schema and row counts identical ==="
FAILED=0

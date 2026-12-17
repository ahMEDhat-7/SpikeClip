#!/usr/bin/env bash
# C5 (audit S-5, PRD §16) — timestamped, integrity-checked pg_dump backup.
#
# Usage: scripts/backup-db.sh            (env below, all optional)
#
#   PG_CONTAINER           container name/ID        (default: spikeclips-postgres)
#   PG_DATABASE            database                 (default: spikeclips)
#   PG_USER                role                     (default: spikeclips)
#   BACKUP_DIR             output directory         (default: /var/backups/spikeclip)
#   BACKUP_RETENTION_DAYS  prune dumps older than N days; 0 = keep all (default: 14)
#
# The dump is written to a .part file, gzip-tested, then renamed — a crash or
# Redis/Postgres blip can never leave a corrupt file under the final name.
# Restore with scripts/restore-db.sh; drill both with scripts/backup-drill.sh
# (runbook: docs/RUNBOOK.md §Backups).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib-pg.sh
source "$SCRIPT_DIR/lib-pg.sh"

BACKUP_DIR="${BACKUP_DIR:-/var/backups/spikeclip}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR" || die "cannot create BACKUP_DIR=$BACKUP_DIR (set it to a writable path)"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FINAL="$BACKUP_DIR/spikeclips-$STAMP.sql.gz"
PART="$FINAL.part"

echo "Backing up '$PG_DATABASE' (container=${PG_CID:-local pg_dump}) -> $FINAL"
dump_database | gzip > "$PART"

gzip -t "$PART" || {
  rm -f "$PART"
  die "gzip integrity check failed — backup discarded"
}
mv "$PART" "$FINAL"

if [ "$BACKUP_RETENTION_DAYS" -gt 0 ]; then
  find "$BACKUP_DIR" -maxdepth 1 -name 'spikeclips-*.sql.gz' -mtime +"$BACKUP_RETENTION_DAYS" -delete
fi

echo "OK: $FINAL ($(du -h "$FINAL" | cut -f1))"

#!/usr/bin/env bash
# Offsite backup to Azure Blob Storage using the VM's system-assigned managed
# identity (no storage key or SAS on the host). Requires `backup-offsite.py`
# installed at OFFSITE_UPLOADER (default: /usr/local/sbin/spikeclip-backup-offsite.py)
# and a VM identity granted Storage Blob Data Contributor on the target container.
#
# Runs after scripts/backup-db.sh (nightly cron) and uploads:
#   db/<dump>.sql.gz             latest local PostgreSQL dump
#   volumes/clips_data-<ts>.tgz  rendered clips volume snapshot (local storage driver)
#
# Blob retention (30 days) is enforced by an Azure Storage lifecycle policy,
# not by credentials on the VM.
set -euo pipefail

OFFSITE_ACCOUNT="${OFFSITE_ACCOUNT:-spikeclipbakch}"
OFFSITE_CONTAINER="${OFFSITE_CONTAINER:-backups}"
OFFSITE_UPLOADER="${OFFSITE_UPLOADER:-/usr/local/sbin/spikeclip-backup-offsite.py}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/spikeclip}"

[ -x "$OFFSITE_UPLOADER" ] || { echo "missing uploader: $OFFSITE_UPLOADER" >&2; exit 1; }

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
LATEST="$(find "$BACKUP_DIR" -maxdepth 1 -name 'spikeclips-*.sql.gz' -print0 \
  | xargs -0 -r ls -t | head -1 || true)"
[ -n "$LATEST" ] || { echo "no local DB dump found in $BACKUP_DIR" >&2; exit 1; }

python3 "$OFFSITE_UPLOADER" \
  --account "$OFFSITE_ACCOUNT" --container "$OFFSITE_CONTAINER" \
  --blob-name "db/$(basename "$LATEST")" --file "$LATEST" \
  --content-type application/gzip

VOLUME_TAR="$BACKUP_DIR/clips_data-$STAMP.tar.gz"
PART="$VOLUME_TAR.part"
trap 'rm -f "$PART"' EXIT
docker run --rm -v spikeclip_clips_data:/data:ro alpine tar -C /data -czf - . > "$PART"
gzip -t "$PART"
mv "$PART" "$VOLUME_TAR"
trap 'rm -f "$VOLUME_TAR"' EXIT

python3 "$OFFSITE_UPLOADER" \
  --account "$OFFSITE_ACCOUNT" --container "$OFFSITE_CONTAINER" \
  --blob-name "volumes/clips_data-$STAMP.tar.gz" --file "$VOLUME_TAR" \
  --content-type application/gzip

echo "OK: offsite backup complete ($STAMP)"

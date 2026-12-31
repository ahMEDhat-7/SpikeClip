#!/usr/bin/env bash
# Lightweight staging health probe executed on the Azure VM via
# `az vm run-command` (see .github/workflows/staging-health.yml).
#
# Designed for a student-credit budget: no Log Analytics ingestion, no agent,
# no extra Azure resources. Emits HEALTH_OK or HEALTH_WARN:<reason> and exits
# non-zero on warnings so the scheduled GitHub Actions run notifies the owner.
# Never prints secrets (METRICS_TOKEN is read from .env into a local variable).
set -Eeuo pipefail

WARNINGS=()
APP_DIR="${APP_DIR:-/opt/spikeclip}"

# 1. Disk usage (threshold 70% to leave headroom for renders/backups).
DISK_PCT="$(df -P / | awk 'NR==2 {gsub(/%/,"",$5); print $5}')"
if [ "$DISK_PCT" -ge 70 ]; then
  WARNINGS+=("disk ${DISK_PCT}% >= 70%")
fi

# 2. Shortlived IP certificate expires in ~160h; warn 3 days ahead.
CERT="/etc/letsencrypt/live/51.107.74.80/fullchain.pem"
if docker exec spikeclips-nginx test -s "$CERT" 2>/dev/null; then
  # nginx image has no openssl binary; pipe the cert to the host's openssl.
  if ! docker exec spikeclips-nginx cat "$CERT" | openssl x509 -noout -checkend 259200 >/dev/null 2>&1; then
    WARNINGS+=("TLS certificate expires within 3 days")
  fi
else
  WARNINGS+=("TLS certificate missing in spikeclips-nginx")
fi

# 3. Container health.
BAD_CONTAINERS="$(docker ps --format '{{.Names}}={{.Status}}' | grep -Ei 'exited|unhealthy|restarting' || true)"
if [ -n "$BAD_CONTAINERS" ]; then
  WARNINGS+=("unhealthy containers: $(echo "$BAD_CONTAINERS" | tr '\n' ';')")
fi

# 4. Readiness over TLS.
READY_CODE="$(curl -s -o /dev/null -w '%{http_code}' --resolve 51.107.74.80:443:127.0.0.1 https://51.107.74.80/api/health/ready || true)"
if [ "$READY_CODE" != "200" ]; then
  WARNINGS+=("readiness HTTP $READY_CODE")
fi

# 5. 5xx count and queue backlog from the token-gated metrics endpoint.
TOKEN="$(sed -n 's/^METRICS_TOKEN=//p' "$APP_DIR/.env" | head -1 || true)"
if [ -n "$TOKEN" ]; then
  METRICS="$(curl -s --resolve 51.107.74.80:443:127.0.0.1 -H "Authorization: Bearer $TOKEN" https://51.107.74.80/api/metrics || true)"
  HTTP_5XX="$(echo "$METRICS" | awk -F'"' '/^spikeclip_http_requests_total/ && $0 ~ /status="5[0-9][0-9]"/ {sum+=$NF} END {print sum+0}')"
  if [ "$HTTP_5XX" -gt 0 ]; then
    WARNINGS+=("${HTTP_5XX} 5xx responses observed")
  fi
  WAITING="$(echo "$METRICS" | awk '/^spikeclip_queue_jobs\{.*state="waiting"/ {sum+=$NF} END {print sum+0}')"
  if [ "$WAITING" -gt 20 ]; then
    WARNINGS+=("queue waiting=${WAITING} > 20")
  fi
fi

if [ "${#WARNINGS[@]}" -eq 0 ]; then
  echo "HEALTH_OK (disk=${DISK_PCT}%, ready=${READY_CODE})"
  exit 0
fi
echo "HEALTH_WARN: ${WARNINGS[*]}"
exit 1

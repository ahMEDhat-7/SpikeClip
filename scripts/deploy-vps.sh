#!/usr/bin/env bash
# C6 (audit S-6, RUNBOOK §5) — deploy / migrate / rollback driver for the
# self-hosted VPS.
#
# Executes the runbook procedure against one commit SHA over SSH, gates on
# /api/health, and rolls back to the previous SHA if any step fails.
# Driven by .github/workflows/cd.yml (deploy-vps job) or runnable by hand:
#
#   DEPLOY_HOST=vps.example.com DEPLOY_USER=deploy \
#     DEPLOY_SHA=$(git rev-parse HEAD) scripts/deploy-vps.sh
#
# Environment (all optional except DEPLOY_HOST; empty values fall back to
# the defaults below, so CI can pass unset secrets through unchanged):
#
#   DEPLOY_HOST           VPS hostname or IP              (required)
#   DEPLOY_USER           SSH user                        (default: root)
#   DEPLOY_PORT           SSH port                        (default: 22)
#   DEPLOY_SSH_KEY        private key file; unset = ssh-agent/default keys
#   DEPLOY_DIR            checkout directory on the VPS   (default: /opt/SpikeClip)
#   DEPLOY_SHA            commit to deploy, 7-40 hex      (default: local HEAD)
#   DEPLOY_ENV_FILE       env file sourced on the VPS before `migrate deploy`
#                         (must provide DATABASE_URL)     (default: none)
#   DEPLOY_HEALTH_URL     health endpoint to gate on
#                         (default: http://127.0.0.1:3001/api/health/ready)
#   DEPLOY_HEALTH_TIMEOUT seconds to wait for status "ok" (default: 60)
#   DEPLOY_SERVICES       systemd units to restart
#                         (default: spikeclips-api spikeclips-worker@network spikeclips-worker@compute spikeclips-worker@render spikeclips-worker@package spikeclips-worker@maintenance spikeclips-web)
#
# Exit codes: 0 = deployed and healthy; 1 = failed, rolled back to the
# previous SHA (healthy); 2 = failed AND rollback unhealthy — manual
# intervention required (RUNBOOK §5).
#
# The deploy directory must be a pristine git checkout (deploys use
# `checkout --force`, discarding any hand edits — edit on a branch instead).
set -Eeuo pipefail

die() { echo "deploy-vps: $*" >&2; exit "${2:-64}"; }

DEPLOY_HOST="${DEPLOY_HOST:-}"
[ -n "$DEPLOY_HOST" ] || die "DEPLOY_HOST is required"
DEPLOY_USER="${DEPLOY_USER:-root}"
DEPLOY_PORT="${DEPLOY_PORT:-22}"
DEPLOY_SSH_KEY="${DEPLOY_SSH_KEY:-}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/SpikeClip}"
DEPLOY_SHA="${DEPLOY_SHA:-$(git rev-parse HEAD)}"
DEPLOY_ENV_FILE="${DEPLOY_ENV_FILE:-}"
DEPLOY_HEALTH_URL="${DEPLOY_HEALTH_URL:-http://127.0.0.1:3001/api/health/ready}"
DEPLOY_HEALTH_TIMEOUT="${DEPLOY_HEALTH_TIMEOUT:-60}"
DEPLOY_SERVICES="${DEPLOY_SERVICES:-spikeclips-api spikeclips-worker@network spikeclips-worker@compute spikeclips-worker@render spikeclips-worker@package spikeclips-worker@maintenance spikeclips-web}"

# Only hex SHAs cross the SSH boundary — keeps every remote git argument inert.
[[ "$DEPLOY_SHA" =~ ^[0-9a-fA-F]{7,40}$ ]] \
  || die "DEPLOY_SHA must be 7-40 hex characters, got: $DEPLOY_SHA"
[[ "$DEPLOY_HEALTH_TIMEOUT" =~ ^[0-9]+$ ]] \
  || die "DEPLOY_HEALTH_TIMEOUT must be an integer, got: $DEPLOY_HEALTH_TIMEOUT"

SSH_OPTS=(-p "$DEPLOY_PORT" -o BatchMode=yes -o ConnectTimeout=10
  -o StrictHostKeyChecking=accept-new)
[ -n "$DEPLOY_SSH_KEY" ] && SSH_OPTS+=(-i "$DEPLOY_SSH_KEY")

echo "deploy-vps: $DEPLOY_SHA -> $DEPLOY_USER@$DEPLOY_HOST:$DEPLOY_DIR"

ssh "${SSH_OPTS[@]}" "$DEPLOY_USER@$DEPLOY_HOST" bash -s -- \
  "$DEPLOY_SHA" "$DEPLOY_DIR" "$DEPLOY_ENV_FILE" "$DEPLOY_HEALTH_URL" \
  "$DEPLOY_HEALTH_TIMEOUT" "$DEPLOY_SERVICES" <<'REMOTE'
set -Eeuo pipefail

DEPLOY_SHA="$1"
DEPLOY_DIR="$2"
DEPLOY_ENV_FILE="$3"
DEPLOY_HEALTH_URL="$4"
DEPLOY_HEALTH_TIMEOUT="$5"
DEPLOY_SERVICES="$6"

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 || { echo "not root and no sudo available" >&2; exit 2; }
  SUDO="sudo"
fi

CURRENT_STEP="startup"
PREV_SHA=""

on_error() {
  local rc=$?
  trap - ERR
  echo "::error::deploy step '${CURRENT_STEP}' failed (exit ${rc}) — rolling back to ${PREV_SHA:-<none>}"
  if rollback; then
    echo "deploy-vps: rolled back to ${PREV_SHA} — service should be on the previous release"
    exit 1
  fi
  echo "::error::deploy-vps: ROLLBACK FAILED — manual intervention required (RUNBOOK §5)"
  exit 2
}
trap on_error ERR

step() {
  CURRENT_STEP="$*"
  echo "==> $*"
  "$@"
}

restart_services() {
  # Word splitting is intended: SUDO (maybe empty) + unit list.
  # shellcheck disable=SC2086
  step $SUDO systemctl restart $DEPLOY_SERVICES
}

build_tree() {
  step pnpm install --frozen-lockfile || return 1
  step pnpm --filter @spikeclip/shared build || return 1
  step pnpm build || return 1
}

wait_healthy() {
  local label="$1" deadline body
  deadline=$(( $(date +%s) + DEPLOY_HEALTH_TIMEOUT ))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if body="$(curl -sf --max-time 5 "$DEPLOY_HEALTH_URL" 2>/dev/null)" \
      && grep -q '"status":"ok"' <<<"$body"; then
      echo "    ${label}: healthy — ${body}"
      return 0
    fi
    sleep 3
  done
  echo "    ${label}: NOT healthy within ${DEPLOY_HEALTH_TIMEOUT}s ($DEPLOY_HEALTH_URL)"
  return 1
}

rollback() {
  [ -n "$PREV_SHA" ] || { echo "    nothing deployed yet — no rollback needed"; return 0; }
  echo "--- rollback: $DEPLOY_DIR -> $PREV_SHA ---"
  cd "$DEPLOY_DIR" || return 1
  if [ "$(git rev-parse HEAD)" = "$PREV_SHA" ]; then
    echo "    tree already at $PREV_SHA"
    return 0
  fi
  step git checkout --detach --force "$PREV_SHA" || return 1
  build_tree || return 1          # migrations stay applied: they are additive
  restart_services || return 1
  wait_healthy "rollback" || return 1
  return 0
}

CURRENT_STEP="cd $DEPLOY_DIR"
cd "$DEPLOY_DIR"

CURRENT_STEP="capture previous SHA"
PREV_SHA="$(git rev-parse HEAD)"
echo "    previous: $PREV_SHA"

step git fetch origin --prune
step git cat-file -e "${DEPLOY_SHA}^{commit}"
step git checkout --detach --force "$DEPLOY_SHA"

if [ -n "$DEPLOY_ENV_FILE" ]; then
  CURRENT_STEP="source $DEPLOY_ENV_FILE"
  set -a
  # shellcheck disable=SC1090
  . "$DEPLOY_ENV_FILE"
  set +a
fi

build_tree

CURRENT_STEP="prisma migrate deploy"
step pnpm --filter @spikeclip/api exec prisma migrate deploy

restart_services

CURRENT_STEP="health gate ($DEPLOY_HEALTH_URL)"
wait_healthy "deploy"

echo "deploy-vps: deployed $DEPLOY_SHA (previous $PREV_SHA) — healthy"
REMOTE

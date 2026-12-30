#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$PROJECT_DIR"

echo "=== Starting SpikeClip ==="
echo "Starting infrastructure services..."
docker compose up -d postgres redis minio

echo "Waiting for infrastructure health checks..."
for service in postgres redis minio; do
  healthy=false
  for attempt in $(seq 1 30); do
    if docker compose ps --format '{{.Health}}' "$service" 2>/dev/null | grep -qx healthy; then
      healthy=true
      break
    fi
    sleep 2
  done
  if [ "$healthy" != true ]; then
    echo "Infrastructure service $service did not become healthy" >&2
    exit 1
  fi
done

echo "Starting API server..."
sudo systemctl start spikeclips-api

echo "Waiting for API readiness..."
api_ready=false
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 3 http://127.0.0.1:3001/api/health/ready | grep -q '"status":"ok"'; then
    api_ready=true
    break
  fi
  sleep 2
done
if [ "$api_ready" != true ]; then
  echo "API did not become ready; workers will not be started" >&2
  exit 1
fi

echo "Starting dedicated worker roles..."
for role in network compute render package maintenance; do
  sudo systemctl start "spikeclips-worker@${role}"
done

echo "Starting web server..."
sudo systemctl start spikeclips-web

echo "Starting Nginx..."
sudo systemctl start nginx
echo "=== All services started ==="
echo "  API:   https://spikeclip.app/api"
echo "  Web:   https://spikeclip.app"
echo "  MinIO: http://localhost:9001 (console)"

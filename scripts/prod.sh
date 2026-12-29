#!/usr/bin/env bash
set -euo pipefail

echo "=== SpikeClip Production Start ==="
echo ""

echo "Starting infrastructure containers (Postgres, Redis, MinIO)..."
docker compose up -d postgres redis minio
echo "Waiting for services to become healthy..."
for service in postgres redis minio; do
  for attempt in $(seq 1 30); do
    status="$(docker compose ps --format json "$service" 2>/dev/null | grep -o '"Health":"healthy"' || true)"
    [ -n "$status" ] && break
    [ "$attempt" -lt 30 ] || { echo "Infrastructure service $service did not become healthy" >&2; exit 1; }
    sleep 2
  done
done

echo "Starting API server..."
sudo systemctl start spikeclips-api

echo "Starting dedicated worker roles..."
for role in network compute render package maintenance; do
  sudo systemctl start "spikeclips-worker@${role}"
done

echo "Starting web server..."
sudo systemctl start spikeclips-web

echo "Starting Nginx..."
sudo systemctl start nginx

echo ""
echo "=== All services started ==="
echo "  API:   https://spikeclip.app/api"
echo "  Web:   https://spikeclip.app"
echo "  MinIO: http://localhost:9001 (console)"

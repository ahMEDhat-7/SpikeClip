#!/bin/sh
set -e

echo "── SpikeClip API (dev) ──"

# Wait for database (pg_isready is provided by the postgresql-client package)
DB_HOST=$(echo "$DATABASE_URL" | sed -n 's/.*@\([^:]*\):.*/\1/p')
DB_PORT=$(echo "$DATABASE_URL" | sed -n 's/.*:\([0-9]*\)\/.*/\1/p')

until pg_isready -h "$DB_HOST" -p "$DB_PORT" >/dev/null 2>&1; do
  echo "Database not ready, waiting..."
  sleep 2
done
echo "Database is ready."

# Apply migrations on every dev boot (idempotent)
echo "Running database migrations..."
pnpm exec prisma migrate deploy

# Create clips directory if it doesn't exist
mkdir -p /tmp/spikeclips-clips

# Start NestJS in watch mode (source is bind-mounted by docker-compose.dev.yml)
echo "Starting API server in watch mode on port ${PORT:-3001}..."
exec pnpm exec nest start --watch

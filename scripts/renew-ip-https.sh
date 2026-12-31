#!/usr/bin/env bash
set -Eeuo pipefail
cd /opt/spikeclip
docker compose --profile certbot run --rm --entrypoint certbot certbot renew \
  --webroot --webroot-path /var/www/certbot --quiet
docker compose exec -T nginx nginx -t
docker compose exec -T nginx nginx -s reload

#!/usr/bin/env bash
set -Eeuo pipefail

cd /opt/spikeclip
PUBLIC_IP="${PUBLIC_IP:-51.107.74.80}"

if [[ "$PUBLIC_IP" != "51.107.74.80" ]]; then
  echo "Refusing unexpected public IP: $PUBLIC_IP" >&2
  exit 1
fi

mkdir -p secrets
touch secrets/nginx-tls.conf
printf '%s\n' 'map $uri $force_https_redirect { default 0; ~^/\.well-known/acme-challenge/ 0; }' > secrets/http-redirect-map.conf
chmod 600 secrets/nginx-tls.conf secrets/http-redirect-map.conf
docker compose config -q
docker compose up -d nginx

# Verify the HTTP-01 webroot is served by this VM before requesting a cert.
TOKEN="spikeclip-acme-probe-$(date +%s)"
# The challenge volume is managed by Docker; use a one-off Certbot container
# to place and verify the challenge file in the shared volume.
docker compose --profile certbot run --rm --entrypoint sh certbot -c \
  "mkdir -p /var/www/certbot/.well-known/acme-challenge && printf '%s' '$TOKEN' > /var/www/certbot/.well-known/acme-challenge/$TOKEN"
curl --fail --silent --show-error \
  "http://127.0.0.1/.well-known/acme-challenge/$TOKEN" | grep -Fx "$TOKEN"
if ! docker compose --profile certbot run --rm --entrypoint sh certbot -c \
  "test -s /etc/letsencrypt/live/$PUBLIC_IP/fullchain.pem && test -s /etc/letsencrypt/live/$PUBLIC_IP/privkey.pem"; then
  docker compose --profile certbot run --rm --entrypoint certbot certbot certonly \
    --staging --config-dir /tmp/le-staging --work-dir /tmp/le-work --logs-dir /tmp/le-logs \
    --non-interactive --agree-tos --register-unsafely-without-email \
    --preferred-profile shortlived --webroot -w /var/www/certbot \
    --ip-address "$PUBLIC_IP"
  docker compose --profile certbot run --rm --entrypoint certbot certbot certonly \
    --non-interactive --agree-tos --register-unsafely-without-email \
    --preferred-profile shortlived --webroot -w /var/www/certbot \
    --ip-address "$PUBLIC_IP"
fi

# Install TLS vhost only after the full chain and private key exist.
docker compose --profile certbot run --rm --entrypoint sh certbot -c \
  "test -s /etc/letsencrypt/live/$PUBLIC_IP/fullchain.pem && test -s /etc/letsencrypt/live/$PUBLIC_IP/privkey.pem"
docker compose --profile certbot run --rm --entrypoint openssl certbot \
  x509 -in "/etc/letsencrypt/live/$PUBLIC_IP/fullchain.pem" \
  -noout -ext subjectAltName | grep -F "IP Address:$PUBLIC_IP"
cat > secrets/nginx-tls.conf <<'NGINX'
# Managed by scripts/bootstrap-ip-https.sh. Do not edit by hand.
server {
    listen 443 ssl default_server;
    http2 on;
    server_name 51.107.74.80;

    ssl_certificate /etc/letsencrypt/live/51.107.74.80/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/51.107.74.80/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_timeout 1d;
    ssl_session_cache shared:TLS:10m;
    ssl_session_tickets off;
    ssl_prefer_server_ciphers off;

    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Frame-Options "DENY" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;

    proxy_connect_timeout 10s;
    proxy_send_timeout 30s;
    proxy_read_timeout 30s;

    location /api/auth/ {
        limit_req zone=auth burst=5 nodelay;
        proxy_pass http://api_server;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }

    location /api/ {
        limit_req zone=api burst=20 nodelay;
        proxy_pass http://api_server;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }

    location / {
        proxy_pass http://web_server;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
NGINX
printf '%s\n' 'map $uri $force_https_redirect { default 1; ~^/\.well-known/acme-challenge/ 0; }' > secrets/http-redirect-map.conf
docker compose exec -T nginx nginx -t
docker compose exec -T nginx nginx -s reload

# Install host-side renewal: Certbot renews the ~6-day IP certificate and
# Nginx reloads only after a successful renewal.
install -m 0755 scripts/renew-ip-https.sh /usr/local/sbin/spikeclip-renew-ip-https
cat > /etc/systemd/system/spikeclip-certbot-renew.service <<'UNIT'
[Unit]
Description=Renew SpikeClip Let's Encrypt IP certificate

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/spikeclip-renew-ip-https
UNIT
cat > /etc/systemd/system/spikeclip-certbot-renew.timer <<'UNIT'
[Unit]
Description=Run SpikeClip certificate renewal checks every six hours

[Timer]
OnBootSec=10m
OnUnitActiveSec=6h
RandomizedDelaySec=30m
Persistent=true

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now spikeclip-certbot-renew.timer
echo "HTTPS_BOOTSTRAPPED"

# Staging HTTPS on the static public IP

SpikeClip staging can use a publicly trusted Let's Encrypt IP-address certificate for
`51.107.74.80`; a DNS name is not required. Let's Encrypt IP certificates use the
`shortlived` profile and are valid for 160 hours, so unattended renewal is mandatory.

## Prerequisites

- The Azure Public IP remains static at `51.107.74.80`.
- Inbound TCP 80 remains allowed for ACME HTTP-01 validation and renewal.
- Inbound TCP 443 is allowed in the VM's NSG.
- The VM has Docker Compose v2, curl, and systemd.
- The deployment's `.env` has the required production-strength secrets.

Open HTTPS in the existing NSG (run once from Azure CLI):

```bash
az network nsg rule create \
  --resource-group spikeclip-staging-ch \
  --nsg-name spikeclip-staging-vmNSG \
  --name allow-https-443 \
  --priority 1002 \
  --direction Inbound \
  --access Allow \
  --protocol Tcp \
  --source-address-prefixes Internet \
  --source-port-ranges '*' \
  --destination-address-prefixes '*' \
  --destination-port-ranges 443
```

Check the effective rule before proceeding:

```bash
az network nic list-effective-nsg \
  --ids "$(az vm show -g spikeclip-staging-ch -n spikeclip-staging-vm \
    --query 'networkProfile.networkInterfaces[0].id' -o tsv)" -o table
```

## Update application public URLs

Before rebuilding the web image and recreating the API, set the repository Actions
variable `STAGING_FRONTEND_URL` to `https://51.107.74.80` (if it is defined).
On the VM, update these `.env` values to the same HTTPS origin:

- `FRONTEND_URL=https://51.107.74.80`
- `BACKEND_URL=https://51.107.74.80`
- `ALLOWED_ORIGINS=https://51.107.74.80`

If Google OAuth is enabled, add
`https://51.107.74.80/api/auth/callback/google` to the Google OAuth client's
authorized redirect URIs before switching the application URL. Then redeploy the
web image and recreate the API/workers so cookies, callbacks, and CORS use HTTPS.

## Issue and install the IP certificate

After the branch is merged and deployed, run on the VM:

```bash
cd /opt/spikeclip
sudo bash scripts/bootstrap-ip-https.sh
```

The script first tests the HTTP-01 webroot and obtains a staging certificate, then
requests the trusted production certificate. It writes the TLS virtual host into
`/opt/spikeclip/secrets` (outside Git), enables the HTTP-to-HTTPS redirect while
leaving the ACME challenge path on HTTP, validates Nginx, and reloads it.

The production certificate and private key are stored in the Docker named volume
`letsencrypt_data`; Nginx mounts that volume read-only.

## Automatic renewal

The bootstrap script installs and enables a systemd timer that checks every six
hours. Let's Encrypt IP certificates last 160 hours, so the renewal check must remain
enabled and the VM must retain outbound ACME access and inbound HTTP-01 reachability.

Check the timer and certificate:

```bash
systemctl status spikeclip-certbot-renew.timer
systemctl list-timers spikeclip-certbot-renew.timer
docker compose --profile certbot run --rm --entrypoint certbot certbot certificates
```

## Validation

From a network outside the VM:

```bash
curl --fail --show-error https://51.107.74.80/api/health/ready
curl -I http://51.107.74.80/
```

Expected: HTTPS health check returns 200, and HTTP returns 301 to HTTPS. Verify the
certificate's Subject Alternative Name contains IP Address `51.107.74.80` and that
the browser trusts the chain.

Do not close port 80: it is still required for automatic HTTP-01 certificate renewal.
Do not delete the `letsencrypt_data` volume or the untracked `secrets/` directory.

#!/usr/bin/env bash
set -Eeuo pipefail
RESOURCE_GROUP="\${RESOURCE_GROUP:-spikeclip-staging-rg}"
VM_NAME="\${VM_NAME:-spikeclip-staging-vm}"
VM_SIZE="\${VM_SIZE:-Standard_B2ms}"
LOCATION="\${LOCATION:-}"
ADMIN_USER="\${ADMIN_USER:-spikeclip}"
command -v az >/dev/null || { echo "Use Azure Cloud Shell (Bash)."; exit 1; }
az account show >/dev/null 2>&1 || { echo "Run az login first."; exit 1; }
MY_IP="$(curl -fsS https://api.ipify.org)"
[[ "$MY_IP" =~ ^[0-9.]+$ ]] || { echo "Could not detect Cloud Shell IP."; exit 1; }
if [[ -z "$LOCATION" ]]; then
  for candidate in northeurope francecentral swedencentral germanywestcentral; do
    sku_ok="$(az vm list-skus --location "$candidate" --resource-type virtualMachines --size "$VM_SIZE" --all --query "[?name=='$VM_SIZE' && length(restrictions)==0] | length(@)" -o tsv 2>/dev/null || echo 0)"
    quota="$(az vm list-usage --location "$candidate" --query "[?name.value=='standardBSFamily'].limit | [0]" -o tsv 2>/dev/null || echo 0)"
    if [[ "\${sku_ok:-0}" -gt 0 && "\${quota:-0}" -ge 2 ]]; then LOCATION="$candidate"; break; fi
  done
fi
[[ -n "$LOCATION" ]] || { echo "No candidate region has requested VM size/quota. Set LOCATION or request quota."; exit 1; }
echo "Deploying staging VM in $LOCATION..."
az group create --name "$RESOURCE_GROUP" --location "$LOCATION" --output none
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cat > "$WORK/cloud-init.yaml" <<'CLOUD'
#cloud-config
package_update: true
packages: [ca-certificates, curl, git, openssl, docker.io, docker-compose-v2]
runcmd:
  - [ bash, -lc, "systemctl enable --now docker" ]
  - [ bash, -lc, "git clone --depth 1 https://github.com/ahMEDhat-7/SpikeClip.git /opt/spikeclip" ]
  - [ bash, -lc, "cat > /usr/local/bin/spikeclip-deploy <<'DEPLOY'
#!/usr/bin/env bash
set -Eeuo pipefail
cd /opt/spikeclip
PUBLIC_IP=$(curl -fsS https://api.ipify.org)
POSTGRES_PASSWORD=$(openssl rand -hex 32)
REDIS_PASSWORD=$(openssl rand -hex 32)
JWT_SECRET=$(openssl rand -hex 48)
CLIP_SIGNING_SECRET=$(openssl rand -hex 48)
MINIO_ROOT_USER=spikeclip$(openssl rand -hex 4)
MINIO_ROOT_PASSWORD=$(openssl rand -hex 32)
cat > .env <<EOF
POSTGRES_PASSWORD=$POSTGRES_PASSWORD
REDIS_PASSWORD=$REDIS_PASSWORD
JWT_SECRET=$JWT_SECRET
BETTER_AUTH_SECRET=$JWT_SECRET
CLIP_SIGNING_SECRET=$CLIP_SIGNING_SECRET
MINIO_ROOT_USER=$MINIO_ROOT_USER
MINIO_ROOT_PASSWORD=$MINIO_ROOT_PASSWORD
STORAGE_DRIVER=minio
FRONTEND_URL=http://$PUBLIC_IP
BACKEND_URL=http://$PUBLIC_IP
ALLOWED_ORIGINS=http://$PUBLIC_IP
NEXT_PUBLIC_SITE_URL=http://$PUBLIC_IP
NEXT_PUBLIC_DOMAIN=$PUBLIC_IP
CONTAINER_IMAGE_DIGEST=azure-vm-staging
EOF
chmod 600 .env
docker build -f docker/base.Dockerfile -t spikeclip-base:ci .
docker compose build
docker compose up -d
DEPLOY
chmod 700 /usr/local/bin/spikeclip-deploy
/usr/local/bin/spikeclip-deploy" ]
CLOUD
az vm create --resource-group "$RESOURCE_GROUP" --name "$VM_NAME" --location "$LOCATION" --image Ubuntu2204 --size "$VM_SIZE" --admin-username "$ADMIN_USER" --generate-ssh-keys --public-ip-sku Standard --nsg-rule SSH HTTP --custom-data "$WORK/cloud-init.yaml" --output json > "$WORK/vm.json"
PUBLIC_IP="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["publicIpAddress"])' "$WORK/vm.json")"
NSG_ID="$(az network nic list --resource-group "$RESOURCE_GROUP" --query "[?contains(name, '$VM_NAME')].networkSecurityGroup.id | [0]" -o tsv)"
if [[ -n "$NSG_ID" && "$NSG_ID" != "None" ]]; then
  NSG_NAME="\${NSG_ID##*/}"
  az network nsg rule update --resource-group "$RESOURCE_GROUP" --nsg-name "$NSG_NAME" --name default-allow-ssh --source-address-prefixes "$MY_IP/32" --output none
fi
echo "VM: $VM_NAME"
echo "Region: $LOCATION"
echo "Public IP: $PUBLIC_IP"
echo "Resource group: $RESOURCE_GROUP"
echo "App URL after cloud-init: http://$PUBLIC_IP"
echo "Check: az vm run-command invoke -g $RESOURCE_GROUP -n $VM_NAME --command-id RunShellScript --scripts 'cloud-init status --wait; docker compose -f /opt/spikeclip/docker-compose.yml ps; curl -fsS http://localhost/api/health'"
echo "HTTP-only staging. Configure domain and HTTPS before real accounts/OAuth."

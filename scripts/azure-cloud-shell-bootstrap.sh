#!/usr/bin/env bash
# One-command SpikeClip staging deployment on Azure. Run in Azure Cloud Shell (Bash).
set -Eeuo pipefail
RESOURCE_GROUP="${RESOURCE_GROUP:-spikeclip-staging-rg}"
VM_NAME="${VM_NAME:-spikeclip-staging-vm}"
# Azure for Students policy allows Switzerland North; Standard_D2s_v3 is
# unrestricted there with 4 DSv3-family vCPUs and 6 regional vCPUs available.
VM_SIZE="${VM_SIZE:-Standard_D2s_v3}"
LOCATION="${LOCATION:-switzerlandnorth}"
ADMIN_USER="${ADMIN_USER:-spikeclip}"
command -v az >/dev/null || { echo "Use Azure Cloud Shell (Bash)."; exit 1; }
command -v python3 >/dev/null || { echo "python3 is required in Azure Cloud Shell."; exit 1; }
az account show >/dev/null 2>&1 || { echo "Run az login first."; exit 1; }

# Map the selected VM size to the matching Azure vCPU quota family.
case "$VM_SIZE" in
  Standard_D2s_v3) QUOTA_FAMILY="standarddsv3family" ;;
  *)
    echo "Unsupported VM_SIZE for this Azure Students bootstrap: $VM_SIZE"
    echo "Use Standard_D2s_v3, or update the SKU-to-quota-family mapping first."
    exit 1
    ;;
esac

echo "Checking $LOCATION for $VM_SIZE and $QUOTA_FAMILY quota..."
sku_json="$(az vm list-skus --location "$LOCATION" --resource-type virtualMachines --size "$VM_SIZE" --all -o json)"
sku_ok="$(python3 -c 'import json,sys
items=json.load(sys.stdin)
print(1 if any(x.get("name")==sys.argv[1] and not x.get("restrictions") for x in items) else 0)' "$VM_SIZE" <<< "$sku_json")"
usage_json="$(az vm list-usage --location "$LOCATION" -o json)"
quota="$(python3 -c 'import json,sys
items=json.load(sys.stdin)
row=next((x for x in items if x.get("name",{}).get("value","").lower()==sys.argv[1]),None)
print(max(0,int(row.get("limit",0))-int(row.get("currentValue",0))) if row else 0)' "$QUOTA_FAMILY" <<< "$usage_json")"
regional_remaining="$(python3 -c 'import json,sys
items=json.load(sys.stdin)
row=next((x for x in items if x.get("name",{}).get("value","").lower()=="cores"),None)
print(max(0,int(row.get("limit",0))-int(row.get("currentValue",0))) if row else 0)' <<< "$usage_json")"

echo "  SKU unrestricted: $sku_ok; family vCPU remaining: $quota; regional vCPU remaining: $regional_remaining"
if [[ "$sku_ok" -ne 1 ]]; then
  echo "ERROR: $VM_SIZE is not unrestricted for this subscription in $LOCATION."
  exit 1
fi
if [[ "$quota" -lt 2 || "$regional_remaining" -lt 2 ]]; then
  echo "ERROR: Insufficient family or regional vCPU quota for a 2-vCPU VM in $LOCATION."
  exit 1
fi

echo "Selected $LOCATION / $VM_SIZE"
echo "Creating or confirming resource group: $RESOURCE_GROUP"
az group create --name "$RESOURCE_GROUP" --location "$LOCATION" --output table

echo "Detecting Cloud Shell public IP for SSH restriction..."
MY_IP="$(curl --connect-timeout 10 --max-time 20 -fsS https://api.ipify.org)" || {
  echo "ERROR: Could not detect Cloud Shell public IP. Resource group is created; no VM has been requested."
  exit 1
}
[[ "$MY_IP" =~ ^[0-9.]+$ ]] || {
  echo "ERROR: Public IP response was invalid: $MY_IP"
  exit 1
}
echo "Cloud Shell public IP detected."

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

cat > "$WORK/deploy.sh" <<'DEPLOY'
#!/usr/bin/env bash
set -Eeuo pipefail
cd /opt/spikeclip
PUBLIC_IP="$(curl -fsS https://api.ipify.org)"
POSTGRES_PASSWORD="$(openssl rand -hex 32)"
REDIS_PASSWORD="$(openssl rand -hex 32)"
JWT_SECRET="$(openssl rand -hex 48)"
CLIP_SIGNING_SECRET="$(openssl rand -hex 48)"
MINIO_ROOT_USER="spikeclip$(openssl rand -hex 4)"
MINIO_ROOT_PASSWORD="$(openssl rand -hex 32)"
cat > .env <<EOF
POSTGRES_PASSWORD=$POSTGRES_PASSWORD
REDIS_PASSWORD=$REDIS_PASSWORD
JWT_SECRET=$JWT_SECRET
BETTER_AUTH_SECRET=$JWT_SECRET
CLIP_SIGNING_SECRET=$CLIP_SIGNING_SECRET
MINIO_ROOT_USER=$MINIO_ROOT_USER
MINIO_ROOT_PASSWORD=$MINIO_ROOT_PASSWORD
STORAGE_DRIVER=local
# nginx serves HTTPS on the static IP; Better Auth checks the browser's
# Origin header against ALLOWED_ORIGINS and builds OAuth callbacks from
# FRONTEND_URL, so http:// here breaks sign-up/sign-in with "Invalid origin".
FRONTEND_URL=https://$PUBLIC_IP
BACKEND_URL=https://$PUBLIC_IP
ALLOWED_ORIGINS=https://$PUBLIC_IP
NEXT_PUBLIC_SITE_URL=https://$PUBLIC_IP
NEXT_PUBLIC_DOMAIN=$PUBLIC_IP
CONTAINER_IMAGE_DIGEST=azure-vm-staging
EOF
chmod 600 .env
docker build -f docker/base.Dockerfile -t spikeclip-base:ci .
docker compose build postgres redis api worker-network worker-compute worker-render worker-package worker-maintenance web nginx
docker compose up -d postgres redis api worker-network worker-compute worker-render worker-package worker-maintenance web nginx
DEPLOY
base64 -w0 "$WORK/deploy.sh" > "$WORK/deploy.b64"
DEPLOY_B64="$(cat "$WORK/deploy.b64")"

cat > "$WORK/cloud-init.yaml" <<CLOUD
#cloud-config
package_update: true
packages:
  - ca-certificates
  - curl
  - git
  - openssl
  - docker.io
  - docker-compose-v2
write_files:
  - path: /usr/local/bin/spikeclip-deploy
    owner: root:root
    permissions: '0700'
    encoding: b64
    content: $DEPLOY_B64
runcmd:
  - systemctl enable --now docker
  - git clone --depth 1 --recurse-submodules --branch main https://github.com/ahMEDhat-7/SpikeClip.git /opt/spikeclip
  - /usr/local/bin/spikeclip-deploy
CLOUD

echo "Creating Azure VM. This VM hosts PostgreSQL, Redis, MinIO, API, workers, web and Nginx with persistent Docker volumes."
az vm create \
  --resource-group "$RESOURCE_GROUP" \
  --name "$VM_NAME" \
  --location "$LOCATION" \
  --image Ubuntu2204 \
  --size "$VM_SIZE" \
  --os-disk-size-gb 64 \
  --storage-sku StandardSSD_LRS \
  --admin-username "$ADMIN_USER" \
  --generate-ssh-keys \
  --public-ip-sku Standard \
  --nsg-rule SSH \
  --custom-data "$WORK/cloud-init.yaml" \
  --output json > "$WORK/vm.json"

az vm open-port --resource-group "$RESOURCE_GROUP" --name "$VM_NAME" --port 80 --priority 1001 --output none
PUBLIC_IP="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["publicIpAddress"])' "$WORK/vm.json")"
NIC_ID="$(az vm show -g "$RESOURCE_GROUP" -n "$VM_NAME" --query 'networkProfile.networkInterfaces[0].id' -o tsv)"
NSG_ID="$(az network nic show --ids "$NIC_ID" --query 'networkSecurityGroup.id' -o tsv)"
if [[ -n "$NSG_ID" && "$NSG_ID" != "None" ]]; then
  NSG_NAME="${NSG_ID##*/}"
  az network nsg rule update -g "$RESOURCE_GROUP" --nsg-name "$NSG_NAME" -n default-allow-ssh --source-address-prefixes "$MY_IP/32" --output none
fi

cat <<EOF
Azure VM provisioned.
Resource group: $RESOURCE_GROUP
Region: $LOCATION
VM: $VM_NAME
Public IP: $PUBLIC_IP
App URL (once cloud-init finishes): http://$PUBLIC_IP

Cloud-init installs Docker, clones the repository, builds images, runs Prisma migrations,
and starts the complete Docker Compose stack. Build may take several minutes.

Check deployment:
  az vm run-command invoke -g "$RESOURCE_GROUP" -n "$VM_NAME" --command-id RunShellScript --scripts "cloud-init status --long; cd /opt/spikeclip && docker compose ps"

Check API:
  az vm run-command invoke -g "$RESOURCE_GROUP" -n "$VM_NAME" --command-id RunShellScript --scripts "curl -fsS http://localhost/api/health"

SSH (only your current Cloud Shell IP is allowed):
  ssh -i ~/.ssh/id_rsa $ADMIN_USER@$PUBLIC_IP

This is staging over HTTP. Do not use real credentials or enable Google OAuth until a domain and HTTPS are configured.
EOF

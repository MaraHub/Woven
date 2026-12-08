#!/usr/bin/env bash
set -euo pipefail

if ! command -v az >/dev/null 2>&1; then
  echo "Azure CLI is required. Install it from https://learn.microsoft.com/cli/azure/install-azure-cli." >&2
  exit 1
fi
if ! az account show >/dev/null 2>&1; then
  echo "Sign in to the Azure subscription you want to use, then run this script again: az login" >&2
  exit 1
fi
if ! az account get-access-token --scope "https://management.core.windows.net//.default" --output none; then
  echo "The cached Azure login needs MFA renewal. Run az logout, then follow the interactive az login command shown by Azure." >&2
  exit 1
fi

AZURE_REGION="${AZURE_REGION:-westeurope}"
if [[ -z "${WOVEN_SUFFIX:-}" && "${WOVEN_RESOURCE_GROUP:-}" == rg-woven-* ]]; then
  WOVEN_SUFFIX="${WOVEN_RESOURCE_GROUP#rg-woven-}"
else
  WOVEN_SUFFIX="${WOVEN_SUFFIX:-$(date +%s)-$RANDOM}"
fi
SUFFIX_COMPACT="${WOVEN_SUFFIX//-/}"
WOVEN_RESOURCE_GROUP="${WOVEN_RESOURCE_GROUP:-rg-woven-${WOVEN_SUFFIX}}"
WOVEN_STORAGE_ACCOUNT="${WOVEN_STORAGE_ACCOUNT:-woven${SUFFIX_COMPACT}}"
WOVEN_STATIC_WEB_APP="${WOVEN_STATIC_WEB_APP:-woven${SUFFIX_COMPACT}}"

echo "Creating WOVEN resources in ${AZURE_REGION}."
echo "Resource group:  ${WOVEN_RESOURCE_GROUP}"
echo "Storage account: ${WOVEN_STORAGE_ACCOUNT}"
echo "Static site:     ${WOVEN_STATIC_WEB_APP}"

az group create --name "$WOVEN_RESOURCE_GROUP" --location "$AZURE_REGION" --output none

az storage account create \
  --name "$WOVEN_STORAGE_ACCOUNT" \
  --resource-group "$WOVEN_RESOURCE_GROUP" \
  --location "$AZURE_REGION" \
  --sku Standard_LRS \
  --kind StorageV2 \
  --min-tls-version TLS1_2 \
  --https-only true \
  --allow-blob-public-access false \
  --output none

az staticwebapp create \
  --name "$WOVEN_STATIC_WEB_APP" \
  --resource-group "$WOVEN_RESOURCE_GROUP" \
  --location "$AZURE_REGION" \
  --sku Standard \
  --output none

STORAGE_CONNECTION_STRING="$(az storage account show-connection-string --name "$WOVEN_STORAGE_ACCOUNT" --resource-group "$WOVEN_RESOURCE_GROUP" --query connectionString --output tsv)"
az staticwebapp appsettings set \
  --name "$WOVEN_STATIC_WEB_APP" \
  --resource-group "$WOVEN_RESOURCE_GROUP" \
  --setting-names "AZURE_STORAGE_CONNECTION_STRING=${STORAGE_CONNECTION_STRING}" \
  --output none

SITE_HOST="$(az staticwebapp show --name "$WOVEN_STATIC_WEB_APP" --resource-group "$WOVEN_RESOURCE_GROUP" --query defaultHostname --output tsv)"
cat <<EOF

Azure resources are ready.

Resource group:  ${WOVEN_RESOURCE_GROUP}
Storage account: ${WOVEN_STORAGE_ACCOUNT}
Static site:     ${WOVEN_STATIC_WEB_APP}
Website:         https://${SITE_HOST}

The API will create its three Azure Tables on first use.
Register this OAuth callback URL in Google Cloud:
  https://${SITE_HOST}/.auth/login/google/callback

Then run scripts/configure-google-auth.sh once to save Google credentials in Azure, followed by scripts/publish-azure.sh for deployments.
Keep the resource group and app names for future deployments:
  export WOVEN_RESOURCE_GROUP='${WOVEN_RESOURCE_GROUP}'
  export WOVEN_STATIC_WEB_APP='${WOVEN_STATIC_WEB_APP}'
EOF

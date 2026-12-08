#!/usr/bin/env bash
set -euo pipefail

WOVEN_RESOURCE_GROUP="${WOVEN_RESOURCE_GROUP:?Set WOVEN_RESOURCE_GROUP to the group created by provision-azure.sh}"
if [[ -z "${WOVEN_STATIC_WEB_APP:-}" && "$WOVEN_RESOURCE_GROUP" == rg-woven-* ]]; then
  WOVEN_SUFFIX="${WOVEN_RESOURCE_GROUP#rg-woven-}"
  WOVEN_STATIC_WEB_APP="woven${WOVEN_SUFFIX//-/}"
fi
WOVEN_STATIC_WEB_APP="${WOVEN_STATIC_WEB_APP:?Set WOVEN_STATIC_WEB_APP to the app created by provision-azure.sh}"

if ! command -v az >/dev/null 2>&1 || ! az account show >/dev/null 2>&1; then
  echo "Install Azure CLI and sign in to the correct subscription with az login." >&2
  exit 1
fi

read -r -p "Google OAuth client ID: " GOOGLE_CLIENT_ID
read -r -s -p "Google OAuth client secret: " GOOGLE_CLIENT_SECRET
printf '\n'

az staticwebapp appsettings set \
  --name "$WOVEN_STATIC_WEB_APP" \
  --resource-group "$WOVEN_RESOURCE_GROUP" \
  --setting-names \
    "GOOGLE_CLIENT_ID=${GOOGLE_CLIENT_ID}" \
    "GOOGLE_CLIENT_SECRET=${GOOGLE_CLIENT_SECRET}" \
  --output none

unset GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET
printf 'Google sign-in credentials are saved in Azure. You do not need to enter them for future deployments.\n'

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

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

DEPLOYMENT_TOKEN="$(az staticwebapp secrets list --name "$WOVEN_STATIC_WEB_APP" --resource-group "$WOVEN_RESOURCE_GROUP" --query properties.apiKey --output tsv)"

printf 'Building the site and API for Azure Static Web Apps.\n'
npx --yes @azure/static-web-apps-cli@latest build woven

SWA_CLI_DEPLOYMENT_TOKEN="$DEPLOYMENT_TOKEN" \
  npx --yes @azure/static-web-apps-cli@latest deploy woven --env production

SITE_HOST="$(az staticwebapp show --name "$WOVEN_STATIC_WEB_APP" --resource-group "$WOVEN_RESOURCE_GROUP" --query defaultHostname --output tsv)"
printf '\nWOVEN is published at https://%s\n' "$SITE_HOST"

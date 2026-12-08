#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DEPLOY_SITE_DIR="$PROJECT_ROOT/.swa-deploy/site"

rm -rf "$PROJECT_ROOT/.swa-deploy"
mkdir -p "$DEPLOY_SITE_DIR"
cp -R "$PROJECT_ROOT/assets" "$PROJECT_ROOT/css" "$PROJECT_ROOT/js" "$DEPLOY_SITE_DIR/"
cp "$PROJECT_ROOT"/*.html "$PROJECT_ROOT/staticwebapp.config.json" "$DEPLOY_SITE_DIR/"

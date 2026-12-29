#!/usr/bin/env bash
# Creates .env for a server, with fresh random secrets. Needs only bash and openssl.
# Usage: ./scripts/setup-vps.sh crm.example.com
set -euo pipefail
cd "$(dirname "$0")/.."
domain="${1:?Usage: ./scripts/setup-vps.sh crm.example.com}"
[[ "$domain" =~ ^[a-zA-Z0-9.-]+$ ]] || { echo "Give the domain only, without https://" >&2; exit 1; }
[[ -e .env ]] && { echo ".env already exists, so it was left alone." >&2; exit 1; }
umask 077
sed -e "s|^APP_URL=.*|APP_URL=https://$domain|" \
    -e "s|^DOMAIN=.*|DOMAIN=$domain|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" \
    -e "s|^SESSION_SECRET=.*|SESSION_SECRET=$(openssl rand -hex 32)|" \
    -e "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=$(openssl rand -base64 32)|" \
    -e "s|^META_WEBHOOK_VERIFY_TOKEN=.*|META_WEBHOOK_VERIFY_TOKEN=$(openssl rand -hex 24)|" \
    .env.example > .env
echo "Wrote .env for https://$domain"
echo "Keep a copy of ENCRYPTION_KEY somewhere safe outside this server. Backups cannot restore stored connections without it."

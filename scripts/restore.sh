#!/usr/bin/env bash
# Replaces the current database and files with a backup.
# Usage: ./scripts/restore.sh backups/cardloop-20270101-020000   START=no leaves the app stopped afterwards.
set -euo pipefail
cd "$(dirname "$0")/.."
base="${1:?Usage: ./scripts/restore.sh backups/cardloop-YYYYMMDD-HHMMSS}"; base="${base%.dump}"
[[ -r "$base.dump" && -r "$base.files.tgz" ]] || { echo "Need both $base.dump and $base.files.tgz" >&2; exit 1; }
if [[ "${CONFIRM:-}" != restore ]]; then
  read -rp "This replaces everything in the current database and file store. Type restore to go on: " answer
  [[ "$answer" == restore ]] || { echo "Nothing was changed."; exit 1; }
fi
docker compose up -d --wait postgres redis
docker compose stop web worker
docker compose exec -T postgres psql -q -U cardloop -d postgres -v ON_ERROR_STOP=1 -c 'DROP DATABASE IF EXISTS cardloop WITH (FORCE)' -c 'CREATE DATABASE cardloop OWNER cardloop'
docker compose exec -T postgres pg_restore -U cardloop -d cardloop --no-owner --exit-on-error < "$base.dump"
docker compose run --rm --no-deps -T --entrypoint sh web -c 'find /data/uploads -mindepth 1 -delete && tar -C /data/uploads -xzf -' < "$base.files.tgz"
# Waiting jobs belong to the replaced data. The worker queues unfinished work again from the database.
docker compose exec -T redis redis-cli FLUSHDB > /dev/null
if [[ "${START:-yes}" != no ]]; then docker compose up -d --wait; fi
echo "Restored $base. Sign in and check a contact, a file and the inbox."

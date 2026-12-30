#!/usr/bin/env bash
# Saves the database and the private files. Safe to run while the app is in use.
# Usage: ./scripts/backup.sh [folder]   Set KEEP_DAYS to delete older backups from that folder (default 14, 0 keeps all).
set -euo pipefail
cd "$(dirname "$0")/.."
dir="${1:-backups}"; keep="${KEEP_DAYS:-14}"; name="cardloop-$(date -u +%Y%m%d-%H%M%S)"
umask 077
mkdir -p "$dir"
# A backup keeps the ending .part until it is complete and checked.
docker compose exec -T postgres pg_dump -U cardloop -d cardloop -Fc > "$dir/$name.dump.part"
# A container of its own, so this also works while the app is stopped.
docker compose run --rm --no-deps -T --entrypoint tar web -C /data/uploads -czf - . < /dev/null > "$dir/$name.files.tgz.part"
docker compose exec -T postgres pg_restore --list < "$dir/$name.dump.part" > /dev/null
tar -tzf "$dir/$name.files.tgz.part" > /dev/null
mv "$dir/$name.dump.part" "$dir/$name.dump"
mv "$dir/$name.files.tgz.part" "$dir/$name.files.tgz"
if [[ "$keep" != 0 ]]; then find "$dir" -maxdepth 1 -name 'cardloop-*' -type f -mtime "+$keep" -delete; fi
echo "Saved $dir/$name.dump and $dir/$name.files.tgz"
echo "Copy them, and ENCRYPTION_KEY from .env, to another machine."

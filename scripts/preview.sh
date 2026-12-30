#!/usr/bin/env bash
# Shows a branch on the local copy (https://localhost), so it can be looked at before it is released.
# Usage: ./scripts/preview.sh <branch>   show that branch
#        ./scripts/preview.sh main       go back to the released version
# The data from before the preview is saved. It is put back if the preview changed the database in a way the next version does not know.
# Works with the bash 3.2 that comes with macOS.
set -euo pipefail

# Everything is in a function, so bash has read the whole file before git replaces it.
main() {
  cd "$(dirname "$0")/.."
  local branch="${1:?Usage: ./scripts/preview.sh <branch>, or main to go back}"
  # state: base = backup from before the first preview, from = the commit that backup belongs to, db = the commit whose migrations the database has.
  local git state base="" db="" target head
  git="$(git rev-parse --absolute-git-dir)"; state="$git/cardloop-preview"

  grep -q '^DOMAIN=localhost$' .env || stop "This is not a local copy (.env does not say DOMAIN=localhost). Use release.sh for the live server."
  [[ -z "$(git status --porcelain --untracked-files=no)" ]] || stop "There are unsaved changes in this folder. Commit or undo them first."
  if ! docker info > /dev/null 2>&1; then
    command -v colima > /dev/null || stop "Docker is not running."
    echo "Starting Docker"; colima start
  fi

  git fetch -q --prune origin
  target="$(git rev-parse -q --verify "refs/remotes/origin/$branch^{commit}")" || stop "GitHub has no branch called $branch."
  # Without this, main could hold something after the merge that nobody saw here.
  git merge-base --is-ancestor origin/main "$target" || stop "$branch does not have the newest main in it. Merge main into it first, so that what you see is what goes live."

  head="$(git rev-parse HEAD)"
  if [[ -f "$state" ]]; then
    base="$(sed -n 's/^base=//p' "$state")"; db="$(sed -n 's/^db=//p' "$state")"
  else
    db="$head"
  fi

  local from; from="$(sed -n 's/^from=//p' "$state" 2> /dev/null || true)"; from="${from:-$head}"
  only_adds_migrations "$from" "$target" || stop "$branch changes a database migration that main already has. Add a new migration instead."

  docker compose up -d --wait postgres redis
  echo "Saving a backup"
  KEEP_DAYS=0 ./scripts/backup.sh backups/preview | tee "$git/cardloop-backup.out"
  if [[ -z "$base" ]]; then base="$(sed -n 's/^Saved \(.*\)\.dump and .*/\1/p' "$git/cardloop-backup.out")"; fi
  rm -f "$git/cardloop-backup.out"
  [[ -r "$base.dump" && -r "$base.files.tgz" ]] || stop "The backup from before the preview is missing: $base"
  save_state

  # Migrations can only be added to. If the database has one that the next version lacks or changed, start again from the saved data.
  if ! only_adds_migrations "$db" "$target"; then
    echo "Putting back the data from before the preview. What was entered during the preview is in the backup just saved."
    CONFIRM=restore START=no ./scripts/restore.sh "$base"
    db="$from"; save_state
  fi

  if [[ "$branch" == main ]]; then git checkout -q -B main "$target"; else git checkout -q --detach "$target"; fi
  echo "Building $branch at ${target:0:12}"
  docker compose build
  db="$target"; save_state
  # Compose keeps an old container when the new image has the same content, so it is told to replace them.
  docker compose up -d --wait --force-recreate migrate web worker
  docker compose up -d --wait
  # From here the data belongs to main, so the backup from before the preview must not be put back any more.
  if [[ "$branch" == main ]]; then rm -f "$state"; fi
  # The Caddyfile is mounted as a file, so Caddy sees a new one only in a new container.
  docker compose up -d --wait --force-recreate --no-deps caddy
  running_new_image || stop "The app started, but not with the version just built."

  if [[ "$branch" == main ]]; then
    echo "The local copy is back on main at ${target:0:12}."
  else
    grep -qx "$target" "$git/cardloop-previewed" 2> /dev/null || echo "$target" >> "$git/cardloop-previewed"
    echo "Ready to look at: $(sed -n 's/^APP_URL=//p' .env)"
    echo "After approval, merge it and run: ./scripts/release.sh $target"
    echo "If it is rejected, run: ./scripts/preview.sh main"
  fi
}

only_adds_migrations() { ! git diff --no-renames --name-status "$1" "$2" -- prisma/migrations | grep -qv '^A'; }

save_state() {
  printf 'base=%s\nfrom=%s\ndb=%s\n' "$base" "$from" "$db" > "$state.new"
  mv "$state.new" "$state"
}

running_new_image() {
  [[ "$(docker inspect -f '{{.Image}}' "$(docker compose ps -q web)")" == "$(docker image inspect -f '{{.Id}}' cardloop:latest)" ]]
}

stop() { echo "$1" >&2; exit 1; }

main "$@"
exit

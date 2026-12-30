#!/usr/bin/env bash
# Runs on the live server, in the app's folder. release.sh starts it from the Mac.
# Usage: ./scripts/deploy.sh <commit on main>        back up, update, check, and go back by itself if the check fails
#        ./scripts/deploy.sh undo [--lose-new-data]  go back to the version before the last release
# Touches only this app's own containers, never the web server or another project.
# Exit codes: 0 done, 1 nothing changed or the old version is back, 2 the app needs a person now.
set -euo pipefail

main() {
  cd "${APP_DIR:-$(dirname "$0")/..}"
  git="$(git rev-parse --absolute-git-dir)"; last="$git/cardloop-last-release"
  exec 9> "$git/cardloop-deploy.lock"
  flock -n 9 || stop "Another release is running."
  if ! docker info > /dev/null 2>&1; then
    sudo -n docker info > /dev/null || stop "Docker is not running, or this user may not use it."
    docker() { sudo -n docker "$@"; }
    export -f docker    # so that backup.sh and restore.sh use it too
  fi
  [[ -z "$(git status --porcelain --untracked-files=no)" ]] || stop "Files on the server were changed by hand: $(git status --porcelain --untracked-files=no)"
  if [[ "${1:-}" == undo ]]; then undo "${2:-}"; else release "${1:?Usage: ./scripts/deploy.sh <commit> or undo}"; fi
}

release() {
  local free
  git fetch -q origin main
  new="$(git rev-parse -q --verify "$1^{commit}")" || stop "GitHub's main has no commit $1."
  git merge-base --is-ancestor "$new" origin/main || stop "$1 is not on main."
  old="$(git rev-parse HEAD)"
  if [[ "$old" == "$new" ]] && healthy; then echo "The live app already runs ${new:0:12}."; return; fi
  git merge-base --is-ancestor "$old" "$new" || stop "${new:0:12} is older than the live version. Use undo to go back."
  ! git diff --no-renames --name-status "$old" "$new" -- prisma/migrations | grep -v '^A' || stop "A database migration that is already live was changed. Add a new one instead."
  free="$(df -Pm . | awk 'NR==2 {print $4}')"
  (( free > 8000 )) || stop "Only $free MB of disk is free. A release needs 8000."

  migrates=no; git diff --quiet "$old" "$new" -- prisma/migrations || migrates=yes
  echo "Live now: ${old:0:12}. New: ${new:0:12}. Changes the database: $migrates."

  # Build while the old version keeps running, so a broken build changes nothing for visitors.
  image="$(docker inspect -f '{{.Image}}' "$(docker compose ps -q web)")" || stop "The live app is not running. Look at that first."
  docker tag "$image" cardloop:previous
  git checkout -q -B main "$new"
  if ! docker compose build; then
    code_back
    stop "The build failed. The live app was not touched."
  fi

  if ! save_data; then
    code_back; start_old
    stop "The backup failed, so nothing was released."
  fi
  backup="$(sed -n 's/^Saved \(.*\)\.dump and .*/\1/p' "$git/cardloop-backup.out")"; rm -f "$git/cardloop-backup.out"
  printf 'old=%s\nnew=%s\nmigrates=%s\nbackup=%s\n' "$old" "$new" "$migrates" "$backup" > "$last"

  if start_app && healthy; then
    echo "Released ${new:0:12}. Backup: $backup"
    return
  fi
  echo "The new version did not become healthy. Its last log lines:"
  docker compose logs --no-log-prefix --tail 30 migrate web worker || true
  go_back
  stop "Release failed. The live app is back on ${old:0:12}, with its data."
}

# With a database change, nobody may write between the backup and the update, or going back would lose it.
save_data() {
  if [[ $migrates == yes ]]; then docker compose stop web worker || return 1; fi
  ./scripts/backup.sh | tee "$git/cardloop-backup.out"
}

undo() {
  [[ -f "$last" ]] || stop "There is no release to undo."
  old="$(sed -n 's/^old=//p' "$last")"; new="$(sed -n 's/^new=//p' "$last")"
  migrates="$(sed -n 's/^migrates=//p' "$last")"; backup="$(sed -n 's/^backup=//p' "$last")"
  [[ "$(git rev-parse HEAD)" == "$new" ]] || stop "The live version is not the last release, so there is nothing to undo."
  if [[ $migrates == yes && "$1" != --lose-new-data ]]; then
    stop "That release changed the database. Going back restores $backup, and everything saved since then is lost. If that is right, add --lose-new-data."
  fi
  if [[ $migrates == yes ]]; then echo "Saving the current data first"; ./scripts/backup.sh; fi
  go_back
  rm -f "$last"
  echo "The live app is back on ${old:0:12}."
}

go_back() {
  echo "Going back to ${old:0:12}"
  if [[ $migrates == yes ]]; then
    CONFIRM=restore START=no ./scripts/restore.sh "$backup" || fail "The database could not be restored from $backup."
  fi
  code_back; start_old
}

code_back() { git checkout -q -B main "$old"; docker tag cardloop:previous cardloop:latest; }
start_old() { start_app && healthy || fail "The old version did not start again."; }

# Compose keeps an old container when the new image has the same content, so it is told to replace them. The databases stay up.
start_app() { docker compose up -d --wait --force-recreate migrate web worker && docker compose up -d --wait; }

# The app, the database and the queue all answer, and the containers run the image that was just built.
healthy() {
  local want service
  want="$(docker image inspect -f '{{.Id}}' cardloop:latest)" || return 1
  for service in web worker; do
    [[ "$(docker inspect -f '{{.Image}} {{.State.Health.Status}}' "$(docker compose ps -q "$service")")" == "$want healthy" ]] || return 1
  done
  docker compose exec -T web node -e "fetch('http://127.0.0.1:3000/api/v1/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" < /dev/null
}

stop() { echo "$1" >&2; exit 1; }
fail() { echo "NEEDS A PERSON NOW: $1" >&2; exit 2; }

main "$@"
exit

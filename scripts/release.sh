#!/usr/bin/env bash
# Puts an approved version on the live server. Run it on the Mac, after the change was approved there and merged to main.
# Usage: ./scripts/release.sh --check                   compare main with the live server, change nothing
#        ./scripts/release.sh <approved commit>         the commit that preview.sh printed
#        ./scripts/release.sh --undo [--lose-new-data]  go back to the version before the last release
# Needs .env.release (see docs/DEPLOYMENT.md). Works with the bash 3.2 that comes with macOS.
set -euo pipefail

main() {
  cd "$(dirname "$0")/.."
  local what="${1:?Usage: ./scripts/release.sh <approved commit>, --check or --undo}" git commit before after code
  git="$(git rev-parse --absolute-git-dir)"
  [[ -r .env.release ]] || stop "There is no .env.release. See docs/DEPLOYMENT.md."
  # shellcheck disable=SC1091
  . ./.env.release
  : "${LIVE_URL:?}" "${LIVE_SSH:?}" "${LIVE_KEY:?}" "${LIVE_DIR:?}"
  git fetch -q origin main

  if [[ "$what" == --check ]]; then
    echo "main on GitHub: $(git log -1 --format='%h %s' origin/main)"
    echo "Live server:    $(remote "cd '$LIVE_DIR' && git log -1 --format='%h %s' && git status --porcelain --untracked-files=no && df -Ph . | awk 'NR==2 {print \$4 \" disk free\"}'")"
    echo "Health:         $(curl -fsS --max-time 20 "$LIVE_URL/api/v1/health/ready")"
    return
  fi

  if [[ "$what" == --undo ]]; then
    commit="$(git rev-parse origin/main)"; set -- undo "${2:-}"
  else
    commit="$(git rev-parse -q --verify "$what^{commit}")" || stop "There is no commit $what here."
    grep -qx "$commit" "$git/cardloop-previewed" 2> /dev/null || stop "$what was never shown on this local copy. Run preview.sh and get approval first."
    git merge-base --is-ancestor "$commit" origin/main || stop "$what is not merged to main yet."
    git diff --quiet "$commit" origin/main || stop "main now has more in it than what was approved. Show the newest main first."
    commit="$(git rev-parse origin/main)"; set -- "$commit"
  fi

  before="$(watch)"
  # The server runs it on its own, so a sleeping laptop or a lost connection cannot stop it halfway.
  remote "cd '$LIVE_DIR' && git fetch -q origin main && d=\$(git rev-parse --absolute-git-dir) && git show $commit:scripts/deploy.sh > \$d/cardloop-deploy.sh \
    && rm -f \$d/cardloop-deploy.exit && { APP_DIR='$LIVE_DIR' nohup setsid bash -c 'bash \"\$0\" \"\$@\"; echo \$? > \"\$(dirname \"\$0\")/cardloop-deploy.exit\"' \$d/cardloop-deploy.sh $* > \$d/cardloop-deploy.log 2>&1 < /dev/null & }"
  echo "The server is working. This takes a few minutes."
  code=""
  for _ in $(seq 1 180); do
    sleep 10
    code="$(remote "cat '$LIVE_DIR/.git/cardloop-deploy.exit' 2> /dev/null" || true)"
    [[ -n "$code" ]] && break
  done
  remote "grep -v '^#' '$LIVE_DIR/.git/cardloop-deploy.log' | tail -n 40" || true
  [[ -n "$code" ]] || stop "No answer after 30 minutes. The server may still be working: read $LIVE_DIR/.git/cardloop-deploy.log there."

  after="$(watch)"
  if [[ "$before" != "$after" ]]; then
    echo "Another site on the server answers differently than before:" >&2
    diff <(echo "$before") <(echo "$after") >&2 || true
    [[ "$code" != 0 ]] || code=3
  fi
  [[ "$code" == 0 ]] || exit "$code"
  curl -fsS --max-time 20 --retry 5 --retry-all-errors "$LIVE_URL/api/v1/health/ready" > /dev/null || stop "The app is healthy on the server, but $LIVE_URL does not answer from here."
  echo "Live: $LIVE_URL"
}

remote() { ssh -i "$LIVE_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 "$LIVE_SSH" "$1" < /dev/null; }

# The other sites on the same server, to prove that a release left them alone.
watch() {
  local url
  for url in ${LIVE_WATCH:-}; do echo "$url $(curl -s -o /dev/null --max-time 20 -w '%{http_code}' "$url" || true)"; done
}

stop() { echo "$1" >&2; exit 1; }

main "$@"
exit

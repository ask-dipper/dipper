#!/usr/bin/env bash
# Runs Dipper's web server, the command it is given, through stack/client.sh: `pnpm web`,
# `pnpm web:chat`, `pnpm tunnel`, and the service `pnpm client:restart` runs all start it here. Two
# servers for one client write the same chats and break each other's, so a client's second server
# refuses to start and names the first. The lock is web.lock in the client's data folder: the
# server's process, which keeps this script's, and its address. A lock whose process is no web
# server is left from one that stopped. Acme, whose worktrees each run a server, takes no lock.
set -euo pipefail

# shellcheck source=stack/host.sh
source "$(dirname "${BASH_SOURCE[0]}")/host.sh"
if [[ -z ${DIPPER_CLIENT_DIR:-} ]] || is_acme "$DIPPER_CLIENT_DIR"; then
  exec "$@"
fi

lock=$DIPPER_DATA_DIR/web.lock
mkdir -p "$DIPPER_DATA_DIR"
# Whether the process is still a Dipper web server, not one that reused its number.
serving() {
  [[ $1 =~ ^[0-9]+$ ]] && [[ $(ps -p "$1" -o command= 2>/dev/null || true) == *packages/ui/src/server/main.ts* ]]
}
for _ in 1 2; do
  if (set -o noclobber && printf 'pid=%s\nurl=%s\n' "$$" "${DIPPER_WEB_URL:-}" >"$lock") 2>/dev/null; then
    exec "$@"
  fi
  pid=$(sed -n 's/^pid=//p' "$lock" 2>/dev/null || true)
  if serving "$pid"; then
    url=$(sed -n 's/^url=//p' "$lock")
    echo "$(basename "$DIPPER_CLIENT_DIR")'s web server already runs, as process $pid${url:+ at $url}. Two would break each other's chats. Stop that one first, or restart it with pnpm client:restart." >&2
    exit 2
  fi
  rm -f "$lock"
done
echo "Couldn't take $lock, since another web server is starting for this client." >&2
exit 2

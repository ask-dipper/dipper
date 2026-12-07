#!/usr/bin/env bash
# Starts Dipper's web server, the command it is given, through stack/client.sh: `pnpm web`,
# `pnpm web:chat`, `pnpm tunnel`, and the service `pnpm client:restart` runs all start it here.
# Two servers for one client write the same chats and break each other's, so a client's second
# server refuses to start and names the first. The lock is web.lock in the client's data folder:
# the server's process, which keeps this script's, when it started, and its address. A lock whose
# process is no longer that web server is left from one that stopped. Acme, whose worktrees each run a server, takes no lock.
# With DIPPER_STACK_WAIT_SECONDS, as a client's service sets it, the server waits that long for
# the client's Postgres, such as while Docker starts the stack again after the machine restarts.
set -euo pipefail

# shellcheck source=stack/host.sh
source "$(dirname "${BASH_SOURCE[0]}")/host.sh"
if [[ -z ${DIPPER_CLIENT_DIR:-} ]] || is_acme "$DIPPER_CLIENT_DIR"; then
  exec "$@"
fi
name=$(basename "$DIPPER_CLIENT_DIR")

lock=$DIPPER_DATA_DIR/web.lock
mkdir -p "$DIPPER_DATA_DIR"
# When the process started, which tells it from one that reused its number, as after a reboot.
started() { ps -p "$1" -o lstart= 2>/dev/null || true; }
# Whether the lock's process is still the Dipper web server that took it. A server from a release
# before packages/server runs from the second path.
serving() {
  local command
  [[ $1 =~ ^[0-9]+$ ]] && [[ $(started "$1") == "$(sed -n 's/^started=//p' "$lock")" ]] || return 1
  command=$(ps -p "$1" -o command= 2>/dev/null || true)
  [[ $command == *packages/server/src/main.ts* || $command == *packages/ui/src/server/main.ts* ]]
}
# One launcher at a time reads the lock and takes it, inside the folder web.lock.taking, which
# mkdir makes for one of them only. One left by a launcher that died there is gone after a minute.
taking=$lock.taking
find "$taking" -maxdepth 0 -mmin +1 -exec rmdir {} \; 2>/dev/null || true
for _ in {1..50}; do
  if mkdir "$taking" 2>/dev/null; then
    pid=$(sed -n 's/^pid=//p' "$lock" 2>/dev/null || true)
    if serving "$pid"; then
      rmdir "$taking"
      url=$(sed -n 's/^url=//p' "$lock")
      echo "$name's web server already runs, as process $pid${url:+ at $url}. Two would break each other's chats. Stop that one first, or restart it with pnpm client:restart." >&2
      exit 2
    fi
    printf 'pid=%s\nstarted=%s\nurl=%s\n' "$$" "$(started "$$")" "${DIPPER_WEB_URL:-}" >"$lock"
    rmdir "$taking"
    break
  fi
  sleep 0.1
done
if [[ $(sed -n 's/^pid=//p' "$lock" 2>/dev/null || true) != "$$" ]]; then
  echo "Couldn't take $lock, since another web server is starting for $name. If none is, remove $taking." >&2
  exit 2
fi

wait=${DIPPER_STACK_WAIT_SECONDS:-0}
if [[ ! $wait =~ ^[0-9]+$ ]]; then
  echo "DIPPER_STACK_WAIT_SECONDS must be a number of seconds, not $wait." >&2
  exit 2
fi
if ((wait > 0)); then
  port=$DIPPER_POSTGRES_PORT
  until (: <>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; do
    if ((wait-- <= 0)); then
      echo "$name's stack isn't answering: Postgres on 127.0.0.1:$port. Start it with pnpm client:restart $name." >&2
      exit 1
    fi
    sleep 1
  done
fi
exec "$@"

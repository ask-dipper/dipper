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

# Rolldown uses mimalloc. A compiler thread can sit idle after a build with
# hundreds of MiB of free pages until its next allocation. Return them now.
export MIMALLOC_PURGE_DELAY=${MIMALLOC_PURGE_DELAY:-0}

# Only the developer's own loopback server may use their subscription or default model.
# A tunnel, a release, or a public address uses provider credentials and the client's model.
local_web='^https?://(localhost|127[.]0[.]0[.]1|\[::1\])(:[0-9]+)?/?$'
if [[ $1 == --development ]]; then
  chat=$2
  has_model=$3
  shift 3
  if [[ -n ${DIPPER_PUBLIC_URL:-} || ! ${DIPPER_WEB_URL:-} =~ $local_web ]]; then
    unset DIPPER_PI_AUTH_FILE
  elif [[ $chat == 1 ]]; then
    export DIPPER_PI_AUTH_FILE=${DIPPER_PI_AUTH_FILE:-$HOME/.pi/agent/auth.json}
    if [[ $has_model == 0 ]]; then
      set -- "$@" --model openai-codex/gpt-6.2-sol
    fi
  fi
else
  unset DIPPER_PI_AUTH_FILE
fi

# shellcheck source=stack/host.sh
source "$(dirname "${BASH_SOURCE[0]}")/host.sh"
if [[ -z ${DIPPER_CLIENT_DIR:-} ]] || is_acme "$DIPPER_CLIENT_DIR"; then
  exec "$@"
fi
name=$(basename "$DIPPER_CLIENT_DIR")

# shellcheck source=stack/private-settings.sh
source "$(dirname "${BASH_SOURCE[0]}")/private-settings.sh"
prepare_web_files "$DIPPER_DATA_DIR" web.lock || exit 2
lock=$DIPPER_DATA_DIR/web.lock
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

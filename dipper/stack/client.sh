#!/usr/bin/env bash
# Runs a command with the settings of the local stack (compose.yaml) for one client folder:
# `pnpm stack`, `pnpm dipper`, `pnpm web`, `pnpm agent:ask`, and `pnpm tunnel` all go through it.
# It refuses a client whose dipper.env names another machine (stack/host.sh).
# DIPPER_CLIENT_DIR names the folder, laid out as in concept/hosting.md#repos and its own git repo,
# which is used in place. Unset, the client is Acme: its repo in ~/.dipper/acme/repo, made by
# `pnpm stack` from fixtures/client, with today's local-only Cube secret. A checkout whose dipper/.env
# sets DIPPER_PORT_OFFSET runs an Acme of its own beside that one, named after the checkout's folder.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# A folder's name, as Docker allows it in a Compose project's.
project_name() { basename "$1" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9_\n-' -; }

if [[ -n ${DIPPER_CLIENT_DIR:-} ]]; then
  if ! dir=$(cd "$DIPPER_CLIENT_DIR" 2>/dev/null && pwd); then
    echo "DIPPER_CLIENT_DIR names $DIPPER_CLIENT_DIR, which is not a folder." >&2
    exit 2
  fi
  if [[ ! -f $dir/cube.js || ! -d $dir/model ]]; then
    echo "$dir needs a cube.js and a model/ folder for Cube (concept/hosting.md#repos)." >&2
    exit 2
  fi
  if ! git -C "$dir" rev-parse --git-dir >/dev/null 2>&1; then
    echo "$dir must be a git repo, where Dipper commits changes." >&2
    exit 2
  fi
  # shellcheck source=stack/host.sh
  source "$root/stack/host.sh"
  check_host "$dir" || exit 2
  export DIPPER_CLIENT_DIR=$dir
fi

# The settings in the client's .env and this repo's .env, which nothing below replaces.
# shellcheck source=stack/env.sh
source "$root/stack/env.sh"

if [[ -n ${DIPPER_CLIENT_DIR:-} ]]; then
  # Cube and Dipper share one secret, so the client's .env may set CUBEJS_API_SECRET alone.
  if [[ -z ${DIPPER_CUBE_SECRET:-${CUBEJS_API_SECRET:-}} ]]; then
    echo "Set CUBEJS_API_SECRET in $DIPPER_CLIENT_DIR/.env. .env.example shows how." >&2
    exit 2
  fi
  # Each client's stack runs beside Acme's and every other's, on Acme's ports plus its offset.
  if [[ ! ${DIPPER_PORT_OFFSET:-} =~ ^[1-9][0-9]?$ ]]; then
    echo "Set DIPPER_PORT_OFFSET in $DIPPER_CLIENT_DIR/.env to a number from 1 to 99 that no other client uses." >&2
    exit 2
  fi
  COMPOSE_PROJECT_NAME=dipper-$(project_name "$DIPPER_CLIENT_DIR")
  export COMPOSE_PROJECT_NAME
  # Docker starts a client's stack again after the machine restarts (compose.yaml), but not a
  # copy of Acme's.
  if ! is_acme "$DIPPER_CLIENT_DIR"; then
    export DIPPER_RESTART=unless-stopped
  fi
  export DIPPER_REPO=$DIPPER_CLIENT_DIR
  # Each client's drafts and conversations stay apart from every other's.
  export DIPPER_DATA_DIR=${DIPPER_DATA_DIR:-$HOME/.dipper/clients/$(basename "$DIPPER_CLIENT_DIR")}
  export DIPPER_CUBE_SECRET=${DIPPER_CUBE_SECRET:-$CUBEJS_API_SECRET}
  export COMPOSE_FILE=$root/compose.yaml
  offset=$DIPPER_PORT_OFFSET
else
  offset=${DIPPER_PORT_OFFSET:-0} acme=acme
  if [[ $offset != 0 ]]; then
    if [[ ! $offset =~ ^[1-9][0-9]?$ ]]; then
      echo "Set DIPPER_PORT_OFFSET to a number from 1 to 99 that no other stack uses, or unset it for the shared Acme stack." >&2
      exit 2
    fi
    acme=acme-$(project_name "$(dirname "$root")")
  fi
  export COMPOSE_PROJECT_NAME=dipper
  # The underscore keeps it apart from every client's, which starts with dipper- (stack/down.sh).
  if [[ $acme != acme ]]; then COMPOSE_PROJECT_NAME=dipper_$acme; fi
  export DIPPER_REPO=$HOME/.dipper/$acme/repo DIPPER_DATA_DIR=$HOME/.dipper/$acme
  export DIPPER_CUBE_SECRET=local-dev-only
  # Acme's warehouse settings and file (stack/acme.compose.yaml).
  export COMPOSE_FILE=$root/compose.yaml:$root/stack/acme.compose.yaml
  # What warehouse.get says of Acme's warehouse, as stack/acme.compose.yaml sets it for Cube.
  export CUBEJS_DB_TYPE=duckdb
fi
# The ports compose.yaml publishes the stack on, and the addresses Dipper reaches it at.
export DIPPER_CUBE_PORT=$((4000 + offset)) DIPPER_POSTGRES_PORT=$((5432 + offset))
export DIPPER_PROXY_PORT=$((4750 + offset))
export DIPPER_CUBE_URL=http://localhost:$DIPPER_CUBE_PORT/cubejs-api/v1
export DIPPER_OUTBOUND_PROXY_URL=http://127.0.0.1:$DIPPER_PROXY_PORT
# Every client's code runs and functions start from the same image, which stack/up.sh builds.
export DIPPER_SANDBOX_IMAGE=${DIPPER_SANDBOX_IMAGE:-dipper-sandbox:local}
# Local Docker has no gVisor by default. Only local development honors this opt-in.
if [[ -z ${DIPPER_SANDBOX_RUNTIME:-} ]]; then
  export DIPPER_SANDBOX_ALLOW_NO_RUNTIME=${DIPPER_SANDBOX_ALLOW_NO_RUNTIME:-1}
fi
# One random password per persistent database, including Acme. Never export the password itself.
export COMPOSE_FILE=$COMPOSE_FILE:$root/stack/postgres.compose.yaml
export DIPPER_STACK_PASSWORD_FILE=$HOME/.dipper/postgres/$COMPOSE_PROJECT_NAME
# Named stacks own their database. Acme may instead have a separately configured one.
local_database='^postgres(ql)?://dipper:local-dev-only@(127[.]0[.]0[.]1|localhost):5432/dipper$'
if [[ -n ${DIPPER_CLIENT_DIR:-} || -z ${DIPPER_AUTH_DATABASE_URL:-} || $DIPPER_AUTH_DATABASE_URL =~ $local_database ]]; then
  export DIPPER_AUTH_DATABASE_PASSWORD_FILE=$DIPPER_STACK_PASSWORD_FILE
  export DIPPER_AUTH_DATABASE_URL=postgres://dipper@127.0.0.1:$DIPPER_POSTGRES_PORT/dipper
fi

# Node keeps the code it has compiled here, so the next command or server starts sooner. It runs
# what it finds there, so the folder must be out of every other account's reach.
use_compile_cache() {
  local top=$HOME/.dipper kept
  (umask 077 && mkdir -p "$top/cache/node") 2>/dev/null || return 0
  kept=$(find "$top" "$top/cache" "$top/cache/node" -maxdepth 0 -type d -user "$EUID" \
    ! -perm -020 ! -perm -002 -print | wc -l) || return 0
  if ((kept == 3)); then
    export NODE_COMPILE_CACHE=$top/cache/node
  fi
}
if [[ -z ${NODE_COMPILE_CACHE:-} ]]; then
  use_compile_cache
fi
# Slow DuckDB queries hold these threads, which file reads need too.
export UV_THREADPOOL_SIZE=${UV_THREADPOOL_SIZE:-16}

exec "$@"

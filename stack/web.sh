#!/usr/bin/env bash
# `pnpm web [--chat] [client]` and `pnpm web:chat [client]`: builds the MCP view and starts
# Dipper's dev web server. Without a client, serves DIPPER_CLIENT_DIR or Acme. <client> is a
# client folder or its name in ../clients (or DIPPER_CLIENTS_DIR), just as `pnpm client:restart`
# resolves it. Only a local development server uses a personal Pi login with --chat.
# Built servers use the configured provider and the client's model or an explicit --model.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
usage="Usage: pnpm web [--built] [--chat] [client folder, or its name in ../clients] [--model <provider/model>] [--thinking <level>] [--fixed-port]"

chat=0
has_model=0
client=
built=0
# Keep the Node entry point in the array so it always has an element on macOS Bash 3.2.
server_args=(packages/server/src/main.ts)

while (($#)); do
  case $1 in
    --)
      shift
      ;;
    --built)
      built=1
      shift
      ;;
    --chat)
      chat=1
      shift
      ;;
    --fixed-port)
      server_args+=("$1")
      shift
      ;;
    --model)
      if (($# < 2)) || [[ -z $2 || $2 == -* ]]; then
        echo "$1 needs a value." >&2
        exit 2
      fi
      server_args+=("$1" "$2")
      has_model=1
      shift 2
      ;;
    --model=*)
      if [[ -z ${1#--model=} ]]; then
        echo "--model needs a value." >&2
        exit 2
      fi
      server_args+=("$1")
      has_model=1
      shift
      ;;
    --thinking)
      if (($# < 2)) || [[ -z $2 || $2 == -* ]]; then
        echo "$1 needs a value." >&2
        exit 2
      fi
      server_args+=("$1" "$2")
      shift 2
      ;;
    --thinking=*)
      if [[ -z ${1#--thinking=} ]]; then
        echo "--thinking needs a value." >&2
        exit 2
      fi
      server_args+=("$1")
      shift
      ;;
    --help|-h)
      echo "$usage"
      exit 0
      ;;
    -*)
      echo "Unknown option: $1" >&2
      echo "$usage" >&2
      exit 2
      ;;
    *)
      if [[ -n $client ]]; then
        echo "Unexpected extra argument: $1" >&2
        echo "$usage" >&2
        exit 2
      fi
      client=$1
      shift
      ;;
  esac
done

clients_dir=${DIPPER_CLIENTS_DIR:-$root/../clients}
if [[ -n $client ]]; then
  dir=$client
  if [[ $dir != */* && ! -d $dir ]]; then
    dir=$clients_dir/$dir
  fi
  if ! dir=$(cd "$dir" 2>/dev/null && pwd); then
    echo "$client is not a client folder, and there is no $clients_dir/$client." >&2
    exit 2
  fi
  export DIPPER_CLIENT_DIR=$dir
fi
# Refuse a client pinned to another machine before building anything (stack/host.sh).
if [[ -n ${DIPPER_CLIENT_DIR:-} ]]; then
  # shellcheck source=stack/host.sh
  source "$root/stack/host.sh"
  check_host "$DIPPER_CLIENT_DIR" || exit 2
fi

cd "$root"
if [[ $built == 1 ]]; then
  "$root/stack/check-web-build.sh"
else
  pnpm --filter @dipper/ui build:mcp
  server_args=(packages/server/src/main.ts --dev "${server_args[@]:1}")
fi
export DIPPER_WEB_URL=${DIPPER_WEB_URL:-http://127.0.0.1:5173}
launch=(node "${server_args[@]}")
# Decide on local defaults only after client.sh has loaded the public address.
if [[ $built == 0 ]]; then
  launch=(--development "$chat" "$has_model" "${launch[@]}")
fi
exec "$root/stack/client.sh" "$root/stack/web-server.sh" "${launch[@]}"

#!/usr/bin/env bash
# `pnpm tunnel`: serves the web app, /mcp included, on the internet through Tailscale Funnel, only
# while it runs, so people sign in and connect Claude.ai and ChatGPT as themselves
# (concept/external-mcp.md). It serves the client stack/client.sh chooses over the local stack, as
# `pnpm web` does: the folder in DIPPER_CLIENT_DIR, or else Acme's own repo in ~/.dipper/acme/repo.
# Start the stack first; .env.example shows how. Ctrl-C stops the web server and turns Funnel off.
set -euo pipefail

# The settings in the client's .env and this repo's, read here since the checks below need them
# before a stack script runs.
# shellcheck source=stack/env.sh
source "$(dirname "${BASH_SOURCE[0]}")/../stack/env.sh"

: "${DIPPER_TUNNEL_URL:?Set DIPPER_TUNNEL_URL to the Funnel address. .env.example shows how.}"
# The server refuses to start without sign-in too, but by then Funnel would be on.
: "${DIPPER_AUTH_SECRET:?Set sign-in, since anyone can reach the tunnel. .env.example shows how.}"

if [[ ${1:-fixture} != fixture ]]; then
  echo "Usage: scripts/tunnel.sh [fixture]" >&2
  exit 2
fi

# Refuse a client pinned to another machine before Funnel turns on (stack/host.sh).
if [[ -n ${DIPPER_CLIENT_DIR:-} ]]; then
  # shellcheck source=stack/host.sh
  source "$(dirname "${BASH_SOURCE[0]}")/../stack/host.sh"
  check_host "$DIPPER_CLIENT_DIR" || exit 2
fi

# Not 5173, where `pnpm web` may run with the picker.
port=5174

# Don't take over an existing address. Only the JSON status lists a running tunnel,
# which `tailscale funnel` keeps as a foreground config.
status=$(tailscale funnel status --json) || {
  echo "Tailscale didn't answer." >&2
  exit 1
}
status=$(tr -d '[:space:]' <<<"$status")
if [[ $status != "{}" && $status != "null" ]]; then
  echo "Funnel already serves something. Stop the other tunnel, or run: tailscale funnel reset" >&2
  exit 1
fi

# The tunnel serves the built page, not Vite's dev server.
pnpm --filter @dipper/ui build

# Funnel would serve whatever answers on the port, so nothing else may.
url=http://127.0.0.1:$port
if curl --silent --output /dev/null --max-time 2 "$url"; then
  echo "Something already serves port $port. Stop it first." >&2
  exit 1
fi

# The stack's settings, with the tunnel's own on top.
DIPPER_WEB_URL="$url" DIPPER_PUBLIC_URL="$DIPPER_TUNNEL_URL" \
  stack/client.sh stack/web-server.sh node packages/ui/src/server/main.ts &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
# Funnel goes on only once this server answers, and listens on the port itself.
until curl --fail --silent --output /dev/null --max-time 2 "$url"; do
  if ! kill -0 "$server" 2>/dev/null; then
    echo "The web server stopped before it answered." >&2
    exit 1
  fi
  sleep 1
done
listener=$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | head -n 1 || true)
if [[ $listener != "$server" ]]; then
  echo "Process ${listener:-unknown}, not the tunnel's web server, serves port $port. Stop it first." >&2
  exit 1
fi
# Port 443, since Claude.ai connects to no other port. The tunnel stops, with its status, when
# Funnel or the server does.
tailscale funnel --https=443 "$url" &
funnel=$!
trap 'kill "$funnel" "$server" 2>/dev/null || true' EXIT
while kill -0 "$server" 2>/dev/null && kill -0 "$funnel" 2>/dev/null; do
  sleep 1
done
if kill -0 "$funnel" 2>/dev/null; then
  wait "$server"
else
  wait "$funnel"
fi

#!/usr/bin/env bash
# `pnpm demo`: seeds Acme, starts the local Dipper stack, and launches the web UI in demo mode.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$root"

reset=0
chat=0
for arg in "$@"; do
  case "$arg" in
    --reset)
      reset=1
      ;;
    --chat)
      chat=1
      ;;
    *)
      echo "Unknown option: $arg (supported: --reset, --chat)" >&2
      exit 2
      ;;
  esac
done

# Demo mode always targets Acme's fixture repository in ~/.dipper/acme.
unset DIPPER_CLIENT_DIR

if pnpm acme:sync-contract --check >/dev/null 2>&1; then
  echo "Verified Acme staging contract matches sibling Pipelines."
fi

if [[ $reset -eq 1 ]]; then
  pnpm acme:reset
fi

pnpm stack

cat <<'EOF'

Acme demo stack is ready:
  Web UI:    http://127.0.0.1:5173
  Personas:  sam@acme.com (viewer), maya@acme.com (analyst), omar@acme.com (developer), li@acme.com (admin)
  Hubs:      Sales, Marketing, Retention & Ops
  Data health: /data-health (sample runs and loads)
EOF

export DIPPER_SAMPLE_DATA_HEALTH=1

if [[ $chat -eq 1 ]]; then
  exec pnpm web:chat
fi
exec pnpm web

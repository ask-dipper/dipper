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
# Keep it set to empty so stack/env.sh does not restore DIPPER_CLIENT_DIR from .env.
export DIPPER_CLIENT_DIR=

if pnpm acme:sync-contract --check >/dev/null 2>&1; then
  echo "Verified Acme staging contract matches sibling Pipelines."
fi

if [[ $reset -eq 1 ]]; then
  pnpm acme:reset
fi

pnpm stack
stack/client.sh node scripts/demo.ts "$@"

cat <<'EOF'

Acme demo stack is ready:
  Web UI:    http://127.0.0.1:5173
  Personas:  maya@acme.com (editor and admin), sam@acme.com (viewer),
             priya@acme.com (editor), dev@acme.com (developer)
  Start as Maya: http://127.0.0.1:5173/apps/promotion-plan?as=maya@acme.com
  Try 25% in Plan B3. Review the staffing change before publishing.
  Context:   http://127.0.0.1:5173/context?as=maya@acme.com
  Explore 30 notes. Search for “checkout” across apps, tables and datasets.
  Compare the stale SoHo stock reserve with the verified Sales reporting convention.
  Look for the disputed exchange claim on the Retention rate card.
  Hubs:      Sales, Marketing, Retention & Ops
  Data health: /data-health (sample runs and loads)
EOF

export DIPPER_SAMPLE_DATA_HEALTH=1

if [[ $chat -eq 1 ]]; then
  exec pnpm web:chat
fi
exec pnpm web

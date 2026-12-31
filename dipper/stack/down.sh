#!/usr/bin/env bash
# `pnpm stack:down`: deletes the Acme stack this checkout runs for itself (DIPPER_PORT_OFFSET in
# dipper/.env), with its containers, database, lake and repo. It refuses the shared Acme stack and
# every client's, whose data people keep.
set -euo pipefail

own=${COMPOSE_PROJECT_NAME#dipper_}
if [[ -n ${DIPPER_CLIENT_DIR:-} || $own != acme-?* || $DIPPER_DATA_DIR != "$HOME/.dipper/$own" ]]; then
  echo "pnpm stack:down deletes only a checkout's own Acme stack, one with DIPPER_PORT_OFFSET in dipper/.env. It left $COMPOSE_PROJECT_NAME alone." >&2
  exit 2
fi
docker compose down --volumes --remove-orphans --rmi local
rm -rf -- "$DIPPER_DATA_DIR" "$DIPPER_STACK_PASSWORD_FILE"
echo "Deleted $COMPOSE_PROJECT_NAME and $DIPPER_DATA_DIR."

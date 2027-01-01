#!/usr/bin/env bash
# `pnpm stack`: starts the local stack (compose.yaml) for the client stack/client.sh chose. For
# Acme it first loads the warehouse file in its data folder and makes Acme's repo there. Another client's
# folder is used in place: nothing here copies, resets, or writes to it.
# `pnpm demo` starts it with --no-sandbox, then builds that image with --sandbox-only while the
# demo already runs.
set -euo pipefail

# The image each code run and function starts from (concept/sandbox.md). Nothing runs from
# it until code.run or a stats command.
build_sandbox() {
  docker build "$@" --tag "$DIPPER_SANDBOX_IMAGE" --file stack/sandbox/Dockerfile .
}
if [[ ${1:-} == --sandbox-only ]]; then
  build_sandbox --progress plain
  exit 0
fi

node packages/core/src/stack-database.ts "$DIPPER_STACK_PASSWORD_FILE"

if [[ -z ${DIPPER_CLIENT_DIR:-} ]]; then
  pnpm acme
  pnpm acme:repo
fi
# Cube mounts the folder Dipper writes drafts to, so it is there before Cube starts.
mkdir -p "$DIPPER_DATA_DIR/cube-drafts"
# Do not publish a port until the database accepts only this stack's password. Leave
# Postgres stopped if the offline upgrade fails. Its volume holds the accounts and usage.
docker compose stop postgres
if ! said=$(docker compose run --rm --no-deps -T postgres bash -s <stack/postgres-password.sh 2>&1); then
  printf '%s\n' "$said" "Could not prepare the sign-in database, for the reason above. Postgres is stopped." >&2
  exit 1
fi
# Cube reads Acme's file as it was when Cube started, so the stack restarts.
start=(docker compose up -d --wait --force-recreate --build)
if [[ -n ${DIPPER_CLIENT_DIR:-} ]]; then
  # Insert the client's Cube settings after the base and before the other overrides.
  COMPOSE_FILE=${COMPOSE_FILE%%:*}:-:${COMPOSE_FILE#*:} bash stack/cube-settings.sh "${start[@]}"
else
  "${start[@]}"
fi
if [[ ${1:-} != --no-sandbox ]]; then
  build_sandbox --quiet >/dev/null
fi

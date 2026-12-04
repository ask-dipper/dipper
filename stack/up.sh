#!/usr/bin/env bash
# `pnpm stack`: starts the local stack (compose.yaml) for the client stack/client.sh chose. For
# Acme it first loads the lake in ~/.dipper/acme and makes Acme's repo there. Another client's
# folder is used in place: nothing here copies, resets, or writes to it.
set -euo pipefail

if [[ -z ${DIPPER_CLIENT_DIR:-} ]]; then
  pnpm acme
  pnpm acme:repo
fi
# Cube mounts the folder Dipper writes drafts to, so it is there before Cube starts.
mkdir -p "$DIPPER_DATA_DIR/cube-drafts"
# Cube reads the lake as it was when Cube started, so the stack restarts.
docker compose up -d --wait --force-recreate --build
# The image each code run and statistics call starts from (concept/sandbox.md). Nothing runs from
# it until code.run or a stats command.
docker build --quiet --tag "$DIPPER_SANDBOX_IMAGE" --file stack/sandbox/Dockerfile . >/dev/null

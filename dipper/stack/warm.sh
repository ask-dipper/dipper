#!/usr/bin/env bash
# Starts what stack/test.sh waits for longest on a fresh CI machine: pulling its images and
# building the sandbox. stack.yml leaves this running behind its setup steps. Docker joins a
# second request for the same pull or build to the first, so stack/test.sh just asks again.
set -euo pipefail
cd "$(dirname "$0")/.."
DIPPER_DATA_DIR=/nonexistent docker compose --env-file /dev/null \
  -f compose.yaml -f stack/acme.compose.yaml pull --quiet cube postgres &
docker build --quiet --tag dipper-ci-sandbox:local --file stack/sandbox/Dockerfile . &
wait

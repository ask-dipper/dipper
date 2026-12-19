#!/usr/bin/env bash
# Each test run owns its Acme lake, client repo, Compose project, and sandbox image.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
work=$(mktemp -d "${TMPDIR:-/tmp}/dipper-stack.XXXXXXXXXX")
work=$(cd "$work" && pwd -P)
export DIPPER_DATA_DIR=$work/acme
export DIPPER_CLIENT_DIR=$DIPPER_DATA_DIR/repo
export DIPPER_TEST_DATA_DIR=$DIPPER_DATA_DIR DIPPER_TEST_REPO=$DIPPER_CLIENT_DIR
project="dipper-test-$(node -p 'crypto.randomUUID()')"
export DIPPER_TEST_SANDBOX_IMAGE=$project-sandbox:local
sandbox_label=org.dipper.test-run=$project

# Docker allocates each loopback port atomically. Compose remembers the mappings.
export DIPPER_CUBE_PORT=0 DIPPER_POSTGRES_PORT=0 DIPPER_PROXY_PORT=0
compose=(docker compose --env-file /dev/null -p "$project" -f compose.yaml -f stack/acme.compose.yaml)

cleanup() {
  local status=$? cleanup_status=0 containers id image
  trap - EXIT
  # Stop anything the run started and left behind, such as a test worker that never exited.
  if [[ -n ${worker:-} ]]; then kill -TERM -- "-$worker" 2>/dev/null || true; fi
  if [[ -e $work/starting ]]; then
    "${compose[@]}" down --volumes --remove-orphans || cleanup_status=1
    # An interrupted code.run may outlive its Docker client. Sandbox containers inherit this label.
    containers=$(docker container ls -aq --filter "label=$sandbox_label") || cleanup_status=1
    for id in $containers; do
      docker container rm -f "$id" >/dev/null || cleanup_status=1
    done
    for image in "$project-smokescreen" "$DIPPER_TEST_SANDBOX_IMAGE"; do
      if docker image inspect "$image" >/dev/null 2>&1; then
        docker image rm "$image" >/dev/null || cleanup_status=1
      fi
    done
  fi
  rm -rf -- "$work" || cleanup_status=1
  if (( status != 0 )); then exit "$status"; fi
  exit "$cleanup_status"
}
trap cleanup EXIT

# Experiments run the agent on the same disposable stack as tests, never the developer's
# Acme. Hold the optional key out of the environment until the worker starts.
if [[ ${1:-} == --experiment ]]; then
  experiment_key=${DIPPER_TYPESAFE_API_KEY:-}
  unset DIPPER_TYPESAFE_API_KEY DOCKER_CONTEXT DOCKER_HOST
  socket=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
  if [[ $socket != unix:///* ]]; then
    echo 'Acme experiments need a local Docker socket.' >&2
    exit 2
  fi
  export DOCKER_HOST=$socket
fi

address() {
  local mapped
  mapped=$("${compose[@]}" port "$1" "$2")
  if [[ ! $mapped =~ ^127\.0\.0\.1:[1-9][0-9]*$ ]]; then
    echo "Unexpected published address for $1: $mapped" >&2
    return 1
  fi
  echo "$mapped"
}

run_stack() {
  set +m
  mkdir -p "$DIPPER_DATA_DIR/cube-drafts"
  node scripts/acme-repo.ts "$DIPPER_CLIENT_DIR"
  (cd fixtures/client/generator && uv run --project "$root" --locked --group acme python -m acme_seed.load "$DIPPER_DATA_DIR")
  # Build the marts from the same client revision that Cube will mount.
  export DIPPER_DUCKLAKE_CATALOG=$DIPPER_DATA_DIR/catalog.duckdb DIPPER_LAKE_DATA_PATH=$DIPPER_DATA_DIR/data
  uv run --project "$root" --locked --group acme dbt build --quiet \
    --project-dir "$DIPPER_CLIENT_DIR/transform" --profiles-dir "$DIPPER_CLIENT_DIR/transform" \
    --target-path "$work/dbt" --log-path "$work/logs"
  # Load test-only tables before Cube opens the read-only catalog.
  (cd fixtures/client/generator && uv run --project "$root" --locked --group acme python -c '
from pathlib import Path
from sys import argv
from acme_seed.load import open_lake
with open_lake(Path(argv[1])) as lake:
    for path in argv[2:]:
        lake.execute(Path(path).read_text())
' "$DIPPER_DATA_DIR" "$root/stack/cube-join-fixture.sql")

  touch "$work/starting"
  "${compose[@]}" up -d --wait --build
  docker build --quiet --label "$sandbox_label" --tag "$DIPPER_TEST_SANDBOX_IMAGE" --file stack/sandbox/Dockerfile .
  local cube postgres proxy
  cube=$(address cube 4000)
  postgres=$(address postgres 5432)
  proxy=$(address smokescreen 4750)
  export DIPPER_TEST_CUBE_URL="http://$cube/cubejs-api/v1" DIPPER_TEST_PROXY_URL="http://$proxy"
  export DIPPER_TEST_DATABASE_URL="postgres://dipper:local-dev-only@$postgres/dipper"
  if [[ ${1:-} == --experiment ]]; then
    DIPPER_TYPESAFE_API_KEY=$experiment_key node scripts/evals/experiment.ts --worker "$2"
  else
    # Browser tests share a finished UI bundle instead of racing Vite's dependency
    # optimizer when parallel test servers start with a cold cache.
    pnpm --filter @dipper/ui exec vite build
    CI=1 pnpm exec node scripts/checks/run-tests.ts "$@"
  fi
}

# Wait on a process group so cancellation also stops dbt, Compose, or Bun before teardown.
stop() {
  trap '' INT TERM HUP
  kill -TERM -- "-$worker" 2>/dev/null || true
  wait "$worker" || true
  exit "$1"
}
set -m
run_stack "$@" &
worker=$!
trap 'stop 130' INT
trap 'stop 143' TERM
trap 'stop 129' HUP
wait "$worker"

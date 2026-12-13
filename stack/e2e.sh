#!/usr/bin/env bash
# Run Dipper's commands against a disposable, local Pipelines DuckLake and a synthetic HTTPS API.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
bucket=false
keep=false
args=(scripts/e2e/main.ts)
while (($#)); do
  case $1 in
    --bucket) bucket=true; shift ;;
    --keep) keep=true; shift ;;
    --path|--timeout-minutes)
      if (($# < 2)); then echo "$1 needs a value." >&2; exit 2; fi
      args+=("$1" "$2"); shift 2 ;;
    --help|-h)
      echo 'Usage: pnpm e2e [--bucket] [--path petstore|shopify|history-trim] [--timeout-minutes N] [--keep]'
      exit 0 ;;
    *) echo "Unknown end-to-end argument: $1" >&2; exit 2 ;;
  esac
done

# Never load a client's .env, the repo's .env, warehouse settings, or a remote Docker endpoint.
clean=(env -i "PATH=$PATH" "HOME=$HOME" "TMPDIR=${TMPDIR:-/tmp}")
endpoint=$("${clean[@]}" docker context inspect --format '{{(index .Endpoints "docker").Host}}')
if [[ $endpoint != unix:///* ]]; then
  echo 'The end-to-end check needs a local Docker socket.' >&2
  exit 2
fi
if ! pipelines=$(cd "${DIPPER_E2E_PIPELINES_DIR:-$root/../pipelines}" 2>/dev/null && pwd -P) ||
   [[ ! -f $pipelines/scripts/run_context.py ]]; then
  echo 'Set DIPPER_E2E_PIPELINES_DIR to a Pipelines checkout.' >&2
  exit 2
fi

if [[ $bucket == true ]]; then
  if [[ $keep == true || ${#args[@]} != 1 ]]; then
    echo 'Run --bucket on its own.' >&2
    exit 2
  fi
  exec "${clean[@]}" bash "$root/stack/e2e-bucket.sh" "$pipelines"
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/dipper-e2e.XXXXXXXXXX")
work=$(cd "$work" && pwd -P)
client=$work/client
sources=$work/sources
project=dipper-e2e-$("${clean[@]}" node -p 'crypto.randomUUID()')
platform_project=$project-pipelines
cube_project=$project-cube
compose=$pipelines/deploy/compose
printf 'End-to-end files: %s\n' "$work"

platform() {
  "${clean[@]}" \
    ANALYTICS_ENVIRONMENT=development ANALYTICS_PROJECT="$platform_project" CLIENT_DIR="$client" \
    CLIENT_REPO_HOST_DIR="$client" SOURCE_SETTINGS_HOST_DIR="$sources" \
    SOURCE_SETTINGS_KEY_HOST_PATH="$work/private/key.pem" \
    DAGSTER_POSTGRES_PASSWORD="$dagster_password" DAGSTER_PORT=0 \
    DUCKLAKE_CATALOG_PASSWORD_HOST_PATH="$work/catalog-password" \
    DUCKLAKE_READER_PASSWORD_HOST_PATH="$work/reader-password" \
    INGESTION_IMAGE="$platform_project-ingestion:local" \
    TRANSFORMATIONS_IMAGE="$platform_project-transformations:local" \
    E2E_TLS_DIR="$work/tls" E2E_SHOPIFY_TESTS="$pipelines/packages/ingestion/tests" \
    python3 "$pipelines/scripts/run_context.py" --env-file /dev/null -p "$platform_project" \
    -f "$compose/compose.yaml" -f "$compose/host.yaml" -f "$compose/ducklake.yaml" \
    -f "$root/stack/e2e/pipelines.compose.yaml" -- "$@"
}

cube() {
  "${clean[@]}" DIPPER_CLIENT_DIR="$client" DIPPER_DATA_DIR="$work" DIPPER_CUBE_PORT=0 \
    DIPPER_LAKE_VOLUME="${platform_project}_lake" DIPPER_LAKE_NETWORK="${platform_project}_network" \
    bash "$root/stack/cube-settings.sh" docker compose --env-file /dev/null -p "$cube_project" \
    -f "$root/compose.yaml" -f - -f "$root/stack/lake.compose.yaml" "$@"
}

platform_started=false
cube_started=false
cleanup() {
  local status=$? cleanup_status=0
  trap - EXIT
  if [[ $keep == true ]]; then
    printf 'Kept local Compose projects %s and %s.\n' "$platform_project" "$cube_project"
    exit "$status"
  fi
  if [[ $cube_started == true ]]; then
    if ((status != 0)); then cube logs --no-color >"$work/cube.log" 2>&1 || true; fi
    cube down --volumes --remove-orphans || cleanup_status=1
  fi
  if [[ $platform_started == true ]]; then
    if ((status != 0)); then platform logs --no-color >"$work/pipelines.log" 2>&1 || true; fi
    # Dagster launches its own containers, outside Compose. Stop the launcher before removing them.
    platform stop daemon webserver || cleanup_status=1
    local runs id service image
    runs=$("${clean[@]}" docker container ls -aq --filter "label=analytics/project=$platform_project") || cleanup_status=1
    for id in $runs; do
      "${clean[@]}" docker container rm -f "$id" >/dev/null || cleanup_status=1
    done
    platform down --volumes --remove-orphans || cleanup_status=1
    for service in ingestion transformations toolkit control-plane; do
      image=$platform_project-$service:local
      if "${clean[@]}" docker image inspect "$image" >/dev/null 2>&1; then
        "${clean[@]}" docker image rm "$image" >/dev/null || cleanup_status=1
      fi
    done
  fi
  if ((status != 0)); then exit "$status"; fi
  exit "$cleanup_status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

umask 077
mkdir -p "$sources" "$work/private" "$work/input" "$work/cube-drafts" "$work/tls"
# Pipelines runs as a non-root container user. Keep the enclosing host folder private,
# but allow readers of the mounted synthetic repo to read it.
(
  umask 022
  cp -R "$root/stack/e2e/client" "$client"
  cp "$root/fixtures/client/cube.js" "$client/cube.js"
)
printf '{}\n' >"$work/input/e2e_petstore.json"
# Generated for this run only. Writers and readers never share the same login.
dagster_password=$("${clean[@]}" openssl rand -hex 24)
cube_secret=$("${clean[@]}" openssl rand -hex 32)
reader_password=$("${clean[@]}" openssl rand -hex 24)
"${clean[@]}" openssl rand -hex 24 >"$work/catalog-password"
printf '%s\n' "$reader_password" >"$work/reader-password"
"${clean[@]}" openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=petstore.e2e.test \
  -addext subjectAltName=DNS:petstore.e2e.test,DNS:fixture.myshopify.com \
  -keyout "$work/tls/server.key" -out "$work/tls/server.crt" 2>"$work/certificate.log"
# The containers read the mounted certificate and database password files as non-root.
chmod 644 "$work/catalog-password" "$work/reader-password" "$work/tls/server.crt"
{
  printf 'CUBEJS_API_SECRET=%s\n' "$cube_secret"
  printf 'CUBEJS_DB_TYPE=duckdb\nCUBEJS_DB_DUCKDB_EXTENSIONS=ducklake,postgres\n'
  printf 'PGHOST=e2e-lake-catalog\nPGPORT=5432\nPGDATABASE=ducklake\nPGUSER=ducklake_reader\n'
  printf 'PGPASSWORD=%s\n' "$reader_password"
} >"$client/.env"
umask 022
"${clean[@]}" git -C "$client" init --quiet --initial-branch=main
"${clean[@]}" git -C "$client" add --all
"${clean[@]}" git -C "$client" -c user.name=Setup -c user.email=setup@e2e.test \
  -c commit.gpgsign=false commit --quiet -m 'Start the synthetic client'

address() {
  local port
  port=$("$@")
  if [[ ! $port =~ ^127\.0\.0\.1:[1-9][0-9]*$ ]]; then
    printf 'The %s stack did not bind to a loopback port.\n' "$1" >&2
    return 1
  fi
  printf '%s\n' "$port"
}

platform_started=true
platform build
# Exercise an actual offline upgrade with this run's synthetic files. Keep the new private key
# with ingestion and give the writer only the encrypted directory and the public key.
image=$platform_project-ingestion:local
offline=("${clean[@]}" docker run --rm --network none --read-only)
"${offline[@]}" --user 0:0 --entrypoint sh \
  --mount "type=bind,source=$work/input,target=/input" \
  --mount "type=bind,source=$work/private,target=/private" \
  --mount "type=bind,source=$sources,target=/output" "$image" -ec '
    chown 10001:10001 /input /input/e2e_petstore.json /private /output
  '
tool=analytics_ingestion.kit.prepare_settings
"${offline[@]}" --cap-drop ALL --entrypoint python \
  --mount "type=bind,source=$work/private,target=/private" \
  "$image" -m "$tool" create-key /private/key.pem
"${offline[@]}" --cap-drop ALL --entrypoint python \
  --mount "type=bind,source=$work/input,target=/input,readonly" \
  --mount "type=bind,source=$work/private/key.pem,target=/key.pem,readonly" \
  --mount "type=bind,source=$sources,target=/output" \
  "$image" -m "$tool" prepare /input /output /key.pem
"${offline[@]}" --user 0:0 --entrypoint sh \
  --mount "type=bind,source=$sources,target=/fixture" "$image" -ec "
    chown $(id -u):10001 /fixture /fixture/e2e_petstore.json /fixture/source-settings.pub
    chmod 2750 /fixture
    chmod 0640 /fixture/e2e_petstore.json /fixture/source-settings.pub
  "
# Docker Desktop maps the container group to wheel on macOS. The host then clears setgid
# on writes. Within this private synthetic workspace use the writer's own group instead.
if [[ $(uname -s) == Darwin ]]; then
  chgrp "$(id -g)" "$sources"
  chmod 2750 "$sources"
fi
platform up --detach --wait --wait-timeout 240
# This current snapshot is unrelated to the Shopify fixture. The trim must leave it alone.
platform exec -T ingestion python -c '
import os
import dlt
from analytics_ingestion.kit.runtime import target
snapshot = target(os.environ, "trim_fixture").source_pipeline("raw_trim_fixture")
snapshot.run(dlt.resource([{"value": 71}, {"value": 84}], name="current_snapshot"))
'
cube_started=true
cube up --detach --wait --wait-timeout 150 cube
dagster_address=$(address platform port webserver 3000)
cube_address=$(address cube port cube 4000)
"${clean[@]}" DIPPER_REPO="$client" DIPPER_DATA_DIR="$work" \
  DIPPER_CUBE_URL="http://$cube_address/cubejs-api/v1" DIPPER_CUBE_SECRET="$cube_secret" \
  DIPPER_DAGSTER_URL="http://$dagster_address" DIPPER_PIPELINES_CONTRACT="$pipelines/contract.json" \
  DIPPER_SOURCE_SETTINGS_DIR="$sources" CUBEJS_DB_TYPE=duckdb CUBEJS_DB_DUCKDB_EXTENSIONS=ducklake,postgres \
  pnpm --dir "$root" exec node "${args[@]}" --report "$work/report.md"

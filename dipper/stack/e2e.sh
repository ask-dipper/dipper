#!/usr/bin/env bash
# Run Dipper's commands against a disposable, local Dipper Connectors DuckLake and a synthetic HTTPS API.
# With --motherduck, the warehouse is a disposable MotherDuck database instead (docs/motherduck-check.md).
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
bucket=false
token_file=
keep=false
args=(scripts/e2e/main.ts)
while (($#)); do
  case $1 in
    --bucket) bucket=true; shift ;;
    --keep) keep=true; shift ;;
    --motherduck)
      if (($# < 2)); then echo "$1 needs the file that holds the token." >&2; exit 2; fi
      token_file=$2; shift 2 ;;
    --path|--timeout-minutes)
      if (($# < 2)); then echo "$1 needs a value." >&2; exit 2; fi
      args+=("$1" "$2"); shift 2 ;;
    --help|-h)
      echo 'Usage: pnpm e2e [--bucket] [--motherduck TOKEN_FILE] [--path petstore|shopify|history-trim] [--timeout-minutes N] [--keep]'
      exit 0 ;;
    *) echo "Unknown end-to-end argument: $1" >&2; exit 2 ;;
  esac
done

# Never load a client's .env, the repo's .env, warehouse settings, or a remote Docker endpoint.
# shellcheck source=stack/scratch.sh
source "$root/stack/scratch.sh"
clean=(env -i "PATH=$PATH" "HOME=$HOME" "TMPDIR=${TMPDIR:-/tmp}")
endpoint=$("${clean[@]}" docker context inspect --format '{{(index .Endpoints "docker").Host}}')
if [[ $endpoint != unix:///* ]]; then
  echo 'The end-to-end check needs a local Docker socket.' >&2
  exit 2
fi
connectors=$(dirname "$root")/connectors

if [[ $bucket == true ]]; then
  if [[ $keep == true || -n $token_file || ${#args[@]} != 1 ]]; then
    echo 'Run --bucket on its own.' >&2
    exit 2
  fi
  exec "${clean[@]}" bash "$root/stack/e2e-bucket.sh"
fi

warehouse=ducklake
catalog=lake
writer_token=
reader_token=
if [[ -n $token_file ]]; then
  # shellcheck source=stack/private-settings.sh
  source "$root/stack/private-settings.sh"
  take_token() {
    case $1 in
      motherduck_token|MOTHERDUCK_TOKEN) writer_token=$2 ;;
      motherduck_read_token|MOTHERDUCK_READ_TOKEN) reader_token=$2 ;;
    esac
  }
  each_private_setting "$token_file" take_token || exit 2
  if [[ -z $writer_token ]]; then
    echo "$token_file needs a motherduck_token= line (docs/motherduck-check.md)." >&2
    exit 2
  fi
  warehouse=motherduck
  catalog=dipper_e2e_$("${clean[@]}" openssl rand -hex 8)
  if [[ -z $reader_token ]]; then
    echo 'No motherduck_read_token= line: Cube reads with the writing token, so this run does not check a read scaling token.'
    reader_token=$writer_token
  fi
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/dipper-e2e.XXXXXXXXXX")
work=$(cd "$work" && pwd -P)
client=$work/client
sources=$work/sources
results=$work/function-results
project=dipper-e2e-$("${clean[@]}" node -p 'crypto.randomUUID()')
platform_project=$project-connectors
cube_project=$project-cube
sandbox_image=$project-sandbox:local
compose=$connectors/deploy/compose
printf 'End-to-end files: %s\n' "$work"

overlays=(-f "$compose/compose.yaml" -f "$compose/host.yaml" -f "$compose/$warehouse.yaml"
  -f "$compose/rehearsal.yaml" -f "$root/stack/e2e/connectors.compose.yaml")
[[ $warehouse == ducklake ]] || overlays+=(-f "$root/stack/e2e/motherduck.compose.yaml")

platform() {
  "${clean[@]}" \
    ANALYTICS_ENVIRONMENT=development ANALYTICS_PROJECT="$platform_project" CLIENT_DIR="$client" \
    CLIENT_REPO_HOST_DIR="$client" SOURCE_SETTINGS_HOST_DIR="$sources" \
    SOURCE_SETTINGS_KEY_HOST_PATH="$work/private/key.pem" FUNCTION_RESULTS_HOST_DIR="$results" \
    DAGSTER_POSTGRES_PASSWORD="$dagster_password" DAGSTER_PORT=0 DOCKER_SOCKET_GID="$socket_group" \
    DUCKLAKE_CATALOG_PASSWORD_HOST_PATH="$work/catalog-password" \
    DUCKLAKE_READER_PASSWORD_HOST_PATH="$work/reader-password" \
    MOTHERDUCK_DATABASE="$catalog" MOTHERDUCK_TOKEN_HOST_PATH="$work/motherduck-token" \
    INGESTION_IMAGE="$platform_project-ingestion:local" \
    TRANSFORMATIONS_IMAGE="$platform_project-transformations:local" \
    REHEARSAL_TLS_DIR="$work/tls" REHEARSAL_FIXTURE_IMAGE="$platform_project-ingestion:local" \
    python3 "$connectors/scripts/run_context.py" --env-file /dev/null -p "$platform_project" \
    "${overlays[@]}" -- "$@"
}

lake=(-f "$root/stack/lake.compose.yaml")
[[ $warehouse == ducklake ]] || lake=()

cube() {
  "${clean[@]}" DIPPER_CLIENT_DIR="$client" DIPPER_DATA_DIR="$work" DIPPER_CUBE_PORT=0 \
    DIPPER_POSTGRES_PORT=0 DIPPER_STACK_PASSWORD_FILE="$work/postgres-password" \
    DIPPER_LAKE_VOLUME="${platform_project}_lake" DIPPER_LAKE_NETWORK="${platform_project}_network" \
    bash "$root/stack/cube-settings.sh" docker compose --env-file /dev/null -p "$cube_project" \
    -f "$root/compose.yaml" -f "$root/stack/postgres.compose.yaml" -f - ${lake[@]+"${lake[@]}"} "$@"
}

# Only this container and Dipper Connectors' own see the writing token, as a mounted file.
motherduck() {
  "${clean[@]}" docker run --rm --interactive --entrypoint python \
    --mount "type=bind,source=$work/motherduck-token,target=/run/secrets/motherduck_token,readonly" \
    "$platform_project-ingestion:local" - "$1" "$catalog" <"$root/stack/e2e/motherduck.py"
}

# The group that owns the Docker socket in the engine's own machine, which the image says once built.
# Dagster's containers join it to start the loads. Docker Desktop's is 0, and Colima's is not.
socket_group=0
platform_started=false
cube_started=false
database_started=false
cleanup() {
  local status=$? cleanup_status=0
  trap - EXIT
  if [[ $keep == true ]]; then
    printf 'Kept local Compose projects %s and %s.\n' "$platform_project" "$cube_project"
    [[ $database_started == false ]] || printf 'Kept the MotherDuck database %s.\n' "$catalog"
    exit "$status"
  fi
  if [[ $cube_started == true ]]; then
    if ((status != 0)); then cube logs --no-color >"$work/cube.log" 2>&1 || true; fi
    cube down --volumes --remove-orphans || cleanup_status=1
  fi
  if [[ $platform_started == true ]]; then
    if ((status != 0)); then platform logs --no-color >"$work/connectors.log" 2>&1 || true; fi
    # Dagster launches its own containers, outside Compose. Stop the launcher before removing them.
    platform stop daemon webserver || cleanup_status=1
    local runs id image
    runs=$("${clean[@]}" docker container ls -aq --filter "label=analytics/project=$platform_project") || cleanup_status=1
    for id in $runs; do
      "${clean[@]}" docker container rm -f "$id" >/dev/null || cleanup_status=1
    done
    platform down --volumes --remove-orphans || cleanup_status=1
    if [[ $database_started == true ]] && ! motherduck drop; then
      echo "Cleanup failed. In MotherDuck, run DROP DATABASE $catalog;" >&2
      cleanup_status=1
    fi
    for image in "$platform_project"-{ingestion,transformations,toolkit,control-plane}:local "$sandbox_image"; do
      if "${clean[@]}" docker image inspect "$image" >/dev/null 2>&1; then
        "${clean[@]}" docker image rm "$image" >/dev/null || cleanup_status=1
      fi
    done
  fi
  if [[ $warehouse == motherduck ]]; then rm -f -- "$work/motherduck-token" "$client/.env"; fi
  if ((status != 0)); then exit "$status"; fi
  exit "$cleanup_status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

umask 077
mkdir -p "$sources" "$results" "$work/private" "$work/input" "$work/cube-drafts" "$work/tls"
# Dipper Connectors runs as a non-root container user. Keep the enclosing host folder private,
# but allow readers of the mounted synthetic repo to read it.
(
  umask 022
  cp -R "$root/stack/e2e/client" "$client"
  if [[ $warehouse == ducklake ]]; then
    cp "$root/fixtures/client/cube.js" "$client/cube.js"
  else
    # As `pnpm client:new --warehouse motherduck` writes it.
    cat >"$client/cube.js" <<'JS'
const dipper = require("/stack/cube/dipper.js");
module.exports = {
  contextToGroups: ({ securityContext }) => securityContext.groups ?? [],
  ...dipper({ model: "/cube/conf/model" }),
  driverFactory: () => dipper.motherDuckDriver(process.env),
};
JS
    for file in client.yaml model/cubes/trim-orders.yml; do
      sed -e "s/^warehouse: ducklake$/warehouse: $warehouse/" -e "s/sql_table: lake\./sql_table: $catalog./" \
        "$root/stack/e2e/client/$file" >"$client/$file"
    done
  fi
)
printf '{}\n' >"$work/input/e2e_petstore.json"
# Generated for this run only. Writers and readers never share the same login.
dagster_password=$("${clean[@]}" openssl rand -hex 24)
cube_secret=$("${clean[@]}" openssl rand -hex 32)
reader_password=$("${clean[@]}" openssl rand -hex 24)
# Dipper's own database, which keeps the action log every shared change is written to first.
postgres_password=$("${clean[@]}" openssl rand -hex 32)
printf '%s\n' "$postgres_password" >"$work/postgres-password"
"${clean[@]}" openssl rand -hex 24 >"$work/catalog-password"
printf '%s\n' "$reader_password" >"$work/reader-password"
"${clean[@]}" openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=petstore.e2e.test \
  -addext subjectAltName=DNS:petstore.e2e.test,DNS:fixture.myshopify.com \
  -keyout "$work/tls/server.key" -out "$work/tls/server.crt" 2>"$work/certificate.log"
# The containers read the mounted certificate and database password files as non-root.
printf '%s\n' "$writer_token" >"$work/motherduck-token"
chmod 644 "$work/motherduck-token" "$work/postgres-password" "$work/catalog-password" "$work/reader-password" "$work/tls/server.crt"
{
  printf 'CUBEJS_API_SECRET=%s\n' "$cube_secret"
  if [[ $warehouse == ducklake ]]; then
    printf 'CUBEJS_DB_TYPE=duckdb\nCUBEJS_DB_DUCKDB_EXTENSIONS=ducklake,postgres\n'
    printf 'PGHOST=e2e-lake-catalog\nPGPORT=5432\nPGDATABASE=ducklake\nPGUSER=ducklake_reader\n'
    printf 'PGPASSWORD=%s\n' "$reader_password"
  else
    printf 'CUBEJS_DB_TYPE=duckdb\nCUBEJS_DB_DUCKDB_EXTENSIONS=motherduck\nCUBEJS_DB_NAME=%s\n' "$catalog"
    printf 'CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN=%s\n' "$reader_token"
  fi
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
socket_group=$("${offline[@]}" --cap-drop ALL --entrypoint stat \
  --mount type=bind,source=/var/run/docker.sock,target=/docker.sock,readonly "$image" -c %g /docker.sock)
"${offline[@]}" --user 0:0 --entrypoint sh \
  --mount "type=bind,source=$work/input,target=/input" \
  --mount "type=bind,source=$work/private,target=/private" \
  --mount "type=bind,source=$sources,target=/output" "$image" -ec '
    chown 10001:10001 /input /input/e2e_petstore.json /private /output
  '
# Dipper Connectors' guide gives operators this command (docs/encrypted-source-settings.md there).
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
# function.write leaves results here for ingestion, which only reads them.
"${offline[@]}" --user 0:0 --entrypoint sh \
  --mount "type=bind,source=$results,target=/results" "$image" -ec "
    chown $(id -u):10001 /results
    chmod 2750 /results
  "
# Docker Desktop maps the container group to wheel on macOS. The host then clears setgid
# on writes. Within this private synthetic workspace use the writer's own group instead.
if [[ $(uname -s) == Darwin ]]; then
  chgrp "$(id -g)" "$sources" "$results"
  chmod 2750 "$sources" "$results"
fi
if [[ $warehouse == motherduck ]]; then
  # The image's public certificates, and the fixture's own.
  "${offline[@]}" --entrypoint python "$image" -c 'import certifi; print(certifi.contents())' |
    cat - "$work/tls/server.crt" >"$work/tls/trusted.crt"
  chmod 644 "$work/tls/trusted.crt"
  database_started=true
  motherduck create
fi
platform up --detach --wait --wait-timeout 240
# This current snapshot is unrelated to the Shopify fixture. The trim must leave it alone.
if [[ $warehouse == ducklake ]]; then
  platform exec -T ingestion python - <"$root/stack/e2e/snapshot.py"
fi
"${clean[@]}" docker build --quiet --tag "$sandbox_image" --file "$root/stack/sandbox/Dockerfile" "$root" >/dev/null
cube_started=true
cube up --detach --wait --wait-timeout 150 cube postgres
dagster_address=$(address platform port webserver 3000)
cube_address=$(address cube port cube 4000)
database_address=$(address cube port postgres 5432)
"${clean[@]}" DIPPER_REPO="$client" DIPPER_DATA_DIR="$work" \
  DIPPER_CUBE_URL="http://$cube_address/cubejs-api/v1" DIPPER_CUBE_SECRET="$cube_secret" \
  DIPPER_AUTH_DATABASE_URL="postgres://dipper:$postgres_password@$database_address/dipper" \
  DIPPER_DAGSTER_URL="http://$dagster_address" DIPPER_CONNECTORS_CONTRACT="$connectors/contract.json" \
  DIPPER_SOURCE_SETTINGS_DIR="$sources" DIPPER_FUNCTION_RESULTS_DIR="$results" \
  DIPPER_SANDBOX_IMAGE="$sandbox_image" DIPPER_SANDBOX_ALLOW_NO_RUNTIME=1 CUBEJS_DB_TYPE=duckdb CUBEJS_DB_NAME="$catalog" \
  CUBEJS_DB_DUCKDB_EXTENSIONS="$([[ $warehouse == ducklake ]] && echo ducklake,postgres || echo motherduck)" \
  pnpm --dir "$root" exec node "${args[@]}" --report "$work/report.md"
if [[ $warehouse == motherduck ]]; then
  motherduck expire
  echo 'MotherDuck read an earlier snapshot, and expired the old ones without changing the current rows.'
fi

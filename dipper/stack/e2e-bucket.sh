#!/usr/bin/env bash
# Called by e2e.sh after checking that Docker is local. Only disposable fixture settings enter.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
# The toolkit release whose ingestion image writes the lake.
release=pipelines-v8.1.0
work=$(mktemp -d "${TMPDIR:-/tmp}/dipper-e2e.XXXXXXXX")
# Use the same physical path for Docker mounts and the local-run check.
work=$(cd "$work" && pwd -P)
project=dipper-bucket-$(node -p 'crypto.randomUUID()')
export FIXTURE=$work LOADER_IMAGE=dipper-bucket-loader:${release#pipelines-v}
export DIPPER_CLIENT_DIR=$work/client DIPPER_DATA_DIR=$work DIPPER_CUBE_PORT=0
export DIPPER_LAKE_NETWORK=${project}_default
export DUCKLAKE_DATA_PATH=s3://fixture/data/ DIPPER_LAKE_READER_SETTINGS_HOST_PATH=$work/reader.json
export DIPPER_READY_QUERY='{"measures":["orders.count"],"dimensions":["orders.order_id"],"filters":[{"member":"orders.order_id","operator":"equals","values":["bucket-2999"]}],"limit":1}'
platform() { docker compose --env-file /dev/null -p "$project" -f "$root/stack/e2e/bucket.compose.yaml" "$@"; }
cube() {
  bash "$root/stack/cube-settings.sh" docker compose --env-file /dev/null -p "$project-cube" \
    -f "$root/compose.yaml" -f - -f "$root/stack/lake-bucket.compose.yaml" \
    -f "$root/stack/e2e/bucket-health.compose.yaml" "$@"
}
cleanup() {
  local status=$?
  trap - EXIT
  cube down --volumes >/dev/null || status=1
  platform down --volumes >/dev/null || status=1
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT
umask 077
mkdir -p "$work/connectors" "$work/cube-drafts" "$work/sources"
git -C "$root/.." archive "$release:pipelines" | tar -x -C "$work/connectors"
if ! docker image inspect "$LOADER_IMAGE" >/dev/null 2>&1; then
  docker build --build-arg PROJECT_DIR=packages/ingestion --target runtime -t "$LOADER_IMAGE" \
    -f "$work/connectors/deploy/compose/Dockerfile.python" "$work/connectors"
fi
# The parent temp directory protects the files on the host. Container users read the mounts.
cp -R "$root/stack/e2e/client" "$work/client"
cp "$root/fixtures/client/cube.js" "$work/client/cube.js"
chmod -R a+rX "$work/client"
chmod a+r "$work/connectors/deploy/compose/ducklake-catalog.sql"
git -C "$work/client" init -q
for role in writer reader; do
  openssl rand -hex 24 > "$work/$role-password"
  port=9000
  if [[ $role == reader ]]; then port=9001; fi
  printf '{"endpoint_url":"http://object-store:%s","region":"us-east-1","access_key_id":"fixture%s","secret_access_key":"fixture%spassword"}\n' \
    "$port" "$role" "$role" > "$work/$role.json"
  chmod 644 "$work/$role-password"
  # Only the non-root fixture loader needs the writer file. Keep Cube's reader private.
  if [[ $role == writer ]]; then chmod 644 "$work/$role.json"; fi
done
export DIPPER_CUBE_SECRET
DIPPER_CUBE_SECRET=$(openssl rand -hex 32)
{
  printf 'CUBEJS_API_SECRET=%s\nPGPASSWORD=%s\n' "$DIPPER_CUBE_SECRET" "$(<"$work/reader-password")"
  printf 'CUBEJS_DB_TYPE=duckdb\nPGHOST=catalog\nPGPORT=5432\nPGDATABASE=ducklake\nPGUSER=ducklake_reader\n'
  printf 'NO_PROXY=*\nno_proxy=*\nCUBEJS_TELEMETRY=false\n'
} > "$work/client/.env"
platform up -d --wait catalog object-store reader
platform run --rm --no-deps -T load < "$root/stack/e2e/bucket-load.py"
cube build cube
docker run --rm --network none --entrypoint node dipper-cube-lake:v1.8.15 -e '
  const { DuckDBInstance } = require("@duckdb/node-api");
  (async () => {
    const conn = await (await DuckDBInstance.create()).connect();
    await conn.run("SET autoinstall_known_extensions=false");
    for (const extension of ["httpfs", "postgres", "ducklake"]) await conn.run("LOAD " + extension);
  })();'
cube up -d --wait --wait-timeout 120 cube
address=$(cube port cube 4000)
[[ $address =~ ^127\.0\.0\.1:[1-9][0-9]*$ ]]
export DIPPER_CUBE_URL=http://$address/cubejs-api/v1 DIPPER_REPO=$work/client
export CUBEJS_DB_TYPE=duckdb CUBEJS_DB_DUCKDB_EXTENSIONS=ducklake,postgres,httpfs
export DIPPER_CONNECTORS_CONTRACT=$work/connectors/contract.json
export DIPPER_SOURCE_SETTINGS_DIR=$work/sources
node "$root/scripts/e2e/main.ts" --bucket
cube logs --no-color cube > "$work/healthy.log"
sed 's/fixturereaderpassword/invalidfixturepassword/' "$work/reader.json" > "$work/bad.json"
export DIPPER_LAKE_READER_SETTINGS_HOST_PATH=$work/bad.json
cube rm -s -f cube
cube up -d cube
# Inspect Docker's actual probe result. Compose's --wait deadline can expire
# while the container is still starting, before any final health transition.
id=$(cube ps -q cube)
deadline=$((SECONDS + 90))
while [[ $(docker inspect -f '{{.State.Health.Status}}' "$id") == starting && $SECONDS -lt $deadline ]]; do
  sleep 1
done
health=$(docker inspect -f '{{.State.Health.Status}}' "$id")
if [[ $health != unhealthy ]]; then
  echo "Expected unhealthy with invalid reader credentials, got $health." >&2
  exit 1
fi
cube logs --no-color cube > "$work/cube.log"
if ! grep -Fq 'DuckLake read failed' "$work/cube.log" || grep -Eq 'fixturereader|invalidfixturepassword' "$work/healthy.log" "$work/cube.log"; then
  echo 'The failed reader did not produce a sanitized DuckLake read error.' >&2
  exit 1
fi
echo 'Bucket reader passed the modeled, SQL, mart, permissions and bad-key readiness checks.'

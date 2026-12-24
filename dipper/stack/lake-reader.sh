#!/usr/bin/env bash
# Run between Dipper Connectors lake-cutover bucket|disk and lake-cutover finish.
# Leave launches paused on failure. Correct the settings and rerun this step.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DIPPER_CLIENT_DIR:?Select the client repo first}"
file=$DIPPER_CLIENT_DIR/.env
[[ -f $file && ! -L $file ]] || exit 2
if ! stack/client.sh bash -s <<'CHECK'
[[ -n $DIPPER_LAKE_NETWORK && -n $DIPPER_READY_QUERY && ${CUBEJS_DB_TYPE:-duckdb} == duckdb ]]
CHECK
then
  echo "Check the DuckLake client, network and readiness query." >&2
  exit 2
fi
export DIPPER_LAKE_VOLUME='' DIPPER_LAKE_READER_SETTINGS_HOST_PATH='' DUCKLAKE_DATA_PATH=''
if [[ $# == 3 && $1 == bucket && $3 =~ ^/[a-zA-Z0-9_./-]+$ ]]; then
  DUCKLAKE_DATA_PATH=$2
  DIPPER_LAKE_READER_SETTINGS_HOST_PATH=$3
elif [[ $# == 2 && $1 == disk && $2 =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]]; then
  DIPPER_LAKE_VOLUME=$2
  docker volume inspect "$2" >/dev/null
else
  echo "Usage: stack/lake-reader.sh bucket s3://bucket/prefix/ /absolute/reader.json | disk volume" >&2
  exit 2
fi
# Validate the target with the same rules as startup before persisting it.
stack/client.sh true
tmp=$(mktemp "$file.XXXXXX")
trap 'rm -f "$tmp"' EXIT
awk '!/^(DIPPER_LAKE_VOLUME|DIPPER_LAKE_READER_SETTINGS_HOST_PATH|DUCKLAKE_DATA_PATH)=/' "$file" >"$tmp"
printf '%s\n' "DUCKLAKE_DATA_PATH=$DUCKLAKE_DATA_PATH" \
  "DIPPER_LAKE_VOLUME=$DIPPER_LAKE_VOLUME" \
  "DIPPER_LAKE_READER_SETTINGS_HOST_PATH=$DIPPER_LAKE_READER_SETTINGS_HOST_PATH" >>"$tmp"
mv "$tmp" "$file"
# Insert the client's Cube settings after the base and before lake overrides.
stack/client.sh bash -s <<'UP'
COMPOSE_FILE=${COMPOSE_FILE%%:*}:-:${COMPOSE_FILE#*:} \
  bash stack/cube-settings.sh docker compose up -d --build --no-deps --force-recreate --wait cube
UP
if [[ $1 == disk ]]; then
  # Check all restored files as the running reader, including old snapshots.
  stack/client.sh docker compose exec -T cube node -e '
    const fs = require("node:fs");
    let count = 0;
    function check(dir) {
      for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
        const file = dir + "/" + entry.name;
        if (entry.isDirectory()) check(file);
        else {
          if (!entry.isFile()) throw Error("Unexpected lake entry " + file);
          fs.closeSync(fs.openSync(file, "r"));
          count++;
        }
      }
    }
    check("/lake/data");
    if (!count) throw Error("Empty lake volume");
  '
fi

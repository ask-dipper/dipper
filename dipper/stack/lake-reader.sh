#!/usr/bin/env bash
# `dipper host lake-reader`: points a client's Cube at the lake's new root. Run it between Dipper
# Connectors' lake-cutover bucket|disk and lake-cutover finish. For disk, it first opens every
# file in the volume as Cube would, and changes nothing when one fails. It then saves the three
# settings it owns in the client's .env and recreates Cube, which must answer DIPPER_READY_QUERY.
# Running it again repeats every step, so it also completes a switch that stopped partway.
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
  echo "Usage: dipper host lake-reader --client <client> bucket s3://bucket/prefix/ /absolute/reader.json | disk <volume>" >&2
  exit 2
fi
# Validate the target with the same rules as startup before using it.
stack/client.sh true
if [[ $1 == disk ]]; then
  # Check all restored files, including old snapshots', in a new Cube container with the volume
  # mounted. The running Cube and the client's .env stay as they are.
  if ! stack/client.sh docker compose run --rm --no-deps -T --entrypoint node cube -e '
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
    try {
      check("/lake/data");
      if (!count) throw Error("Empty lake volume");
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
    console.log("Cube can open all " + count + " files in the lake volume.");
  ' </dev/null; then
    echo "The restored files in $2 failed their check. Cube still uses its old settings. Keep launches paused, correct the files or their permissions, and run this again." >&2
    exit 1
  fi
fi
tmp=$(mktemp "$file.XXXXXX")
trap 'rm -f "$tmp"' EXIT
awk '!/^(DIPPER_LAKE_VOLUME|DIPPER_LAKE_READER_SETTINGS_HOST_PATH|DUCKLAKE_DATA_PATH)=/' "$file" >"$tmp"
printf '%s\n' "DUCKLAKE_DATA_PATH=$DUCKLAKE_DATA_PATH" \
  "DIPPER_LAKE_VOLUME=$DIPPER_LAKE_VOLUME" \
  "DIPPER_LAKE_READER_SETTINGS_HOST_PATH=$DIPPER_LAKE_READER_SETTINGS_HOST_PATH" >>"$tmp"
mv "$tmp" "$file"
# Insert the client's Cube settings after the base and before lake overrides.
if ! stack/client.sh bash -s <<'UP'
COMPOSE_FILE=${COMPOSE_FILE%%:*}:-:${COMPOSE_FILE#*:} \
  bash stack/cube-settings.sh docker compose up -d --build --no-deps --force-recreate --wait cube
UP
then
  echo "The new reader settings are saved, but Cube did not become ready with them. Keep launches paused, correct the cause, and run this again." >&2
  exit 1
fi
echo "Cube reads the lake at its new root. Now run lake-cutover finish in Dipper Connectors."

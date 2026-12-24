#!/usr/bin/env bash
# `dipper host lake-reader`: points a client's Cube at the lake's new root. Run it between Dipper
# Connectors' lake-cutover bucket|disk and lake-cutover finish. For disk, it first compares the
# volume with the lake's catalog (stack/lake-check.sh), and changes nothing when that fails. It
# then saves the three settings it owns in the client's .env and recreates Cube, which must answer
# DIPPER_READY_QUERY. Running it again repeats every step, so it also completes a switch that
# stopped partway.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DIPPER_CLIENT_DIR:?Select the client repo first}"
file=$DIPPER_CLIENT_DIR/.env
if [[ ! -f $file || -L $file ]]; then
  echo "$file must be a regular file, not a link. Nothing was changed." >&2
  exit 2
fi
export DIPPER_LAKE_VOLUME='' DIPPER_LAKE_READER_SETTINGS_HOST_PATH='' DUCKLAKE_DATA_PATH=''
if [[ $# == 3 && $1 == bucket && $3 =~ ^/[a-zA-Z0-9_./-]+$ ]]; then
  DUCKLAKE_DATA_PATH=$2
  DIPPER_LAKE_READER_SETTINGS_HOST_PATH=$3
  back="run lake-cutover disk in Dipper Connectors, then lake-reader with disk and the lake volume"
elif [[ $# == 2 && $1 == disk && $2 =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]]; then
  DIPPER_LAKE_VOLUME=$2
  back="run lake-cutover bucket in Dipper Connectors, then lake-reader with bucket, the prefix and the reader settings file"
  docker volume inspect "$2" >/dev/null
else
  echo "Usage: dipper host lake-reader --client <client> bucket s3://bucket/prefix/ /absolute/reader.json | disk <volume>" >&2
  exit 2
fi
# Check the target, not the saved reader settings it replaces, with the same rules as startup.
if ! stack/client.sh bash -s <<'CHECK'
[[ -n $DIPPER_LAKE_NETWORK && -n $DIPPER_READY_QUERY && ${CUBEJS_DB_TYPE:-duckdb} == duckdb ]]
CHECK
then
  echo "Check the DuckLake client, network, readiness query and new root. Nothing was changed." >&2
  exit 2
fi
# Runs Compose with the client's Cube settings after the base and before lake overrides.
cube() {
  stack/client.sh bash -s -- "$@" <<'COMPOSE'
COMPOSE_FILE=${COMPOSE_FILE%%:*}:-:${COMPOSE_FILE#*:} \
  bash stack/cube-settings.sh docker compose "$@"
COMPOSE
}
# Node passes an empty program, so an unreadable check must stop here.
check=$(bash stack/lake-check.sh)
if [[ -z $check ]]; then
  echo "stack/lake-check.sh gave no check to run. Nothing was changed." >&2
  exit 1
fi
# The running Cube and the client's .env stay as they are until this passes.
if [[ $1 == disk ]] && ! cube run --rm --no-deps -T --entrypoint node cube -e "$check"; then
  echo "The lake on $2 failed its check. The client's .env and Cube are unchanged. Keep launches paused, correct what is named above, and run this again. To go back instead, $back." >&2
  exit 1
fi
tmp=$(mktemp "$file.XXXXXX")
trap 'rm -f "$tmp"' EXIT
# Read bytes, since a value may not be valid UTF-8.
LC_ALL=C awk '!/^(DIPPER_LAKE_VOLUME|DIPPER_LAKE_READER_SETTINGS_HOST_PATH|DUCKLAKE_DATA_PATH)=/' "$file" >"$tmp"
printf '%s\n' "DUCKLAKE_DATA_PATH=$DUCKLAKE_DATA_PATH" \
  "DIPPER_LAKE_VOLUME=$DIPPER_LAKE_VOLUME" \
  "DIPPER_LAKE_READER_SETTINGS_HOST_PATH=$DIPPER_LAKE_READER_SETTINGS_HOST_PATH" >>"$tmp"
# client.sh accepts only modes 0600, which mktemp gives, and 0400.
if [[ -n $(find "$file" -perm 0400) ]]; then
  chmod 0400 "$tmp"
fi
# Never ask before replacing a read-only file. A refusal would still count as success.
mv -f "$tmp" "$file"
if ! cube up -d --build --no-deps --force-recreate --wait cube; then
  echo "The new reader settings are saved, but Cube did not become ready with them. Keep launches paused, correct the cause, and run this again. To go back instead, $back." >&2
  exit 1
fi
echo "Cube reads the lake at its new root. Now run lake-cutover finish in Dipper Connectors."

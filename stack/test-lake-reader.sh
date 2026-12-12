#!/usr/bin/env bash
set -euo pipefail
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
export DIPPER_CLIENT_DIR=$dir PATH=$dir:$PATH
git init -q "$dir"
mkdir "$dir/model"
touch "$dir/cube.js" "$dir/reader.json"
echo .env >"$dir/.gitignore"
echo "DIPPER_HOST=$(uname -n)" >"$dir/dipper.env"
umask 077
cat >"$dir/.env" <<'ENV'
CUBEJS_API_SECRET=fixture
DIPPER_PORT_OFFSET=5
DIPPER_LAKE_VOLUME=old
DIPPER_LAKE_NETWORK=shared
DIPPER_READY_QUERY=probe
ENV
cat >"$dir/docker" <<'STUB'
#!/usr/bin/env bash
echo "$1 $2" >>"$DIPPER_CLIENT_DIR/actions"
if [[ $2 == exec ]]; then exit 7; fi
STUB
chmod +x "$dir/docker"
if stack/lake-reader.sh bucket invalid "$dir/reader.json"; then exit 1; fi
grep -qx DIPPER_LAKE_VOLUME=old "$dir/.env"
stack/lake-reader.sh bucket s3://fixture/data/ "$dir/reader.json"
grep -qx "DIPPER_LAKE_READER_SETTINGS_HOST_PATH=$dir/reader.json" "$dir/.env"
grep -qx DIPPER_LAKE_VOLUME= "$dir/.env"
status=0
stack/lake-reader.sh disk restored || status=$?
[[ $status == 7 ]]
grep -qx DIPPER_LAKE_VOLUME=restored "$dir/.env"
grep -qx DIPPER_LAKE_READER_SETTINGS_HOST_PATH= "$dir/.env"
grep -qx DIPPER_LAKE_NETWORK=shared "$dir/.env"
[[ $(grep -cx 'compose up' "$dir/actions") == 2 ]]

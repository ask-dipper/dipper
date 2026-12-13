#!/usr/bin/env bash
set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dir=$work/client
umask 077
export DIPPER_CLIENT_DIR=$dir PATH=$dir:$PATH
git init -q "$dir"
mkdir "$dir/model"
touch "$dir/cube.js" "$work/reader.json"
echo .env >"$dir/.gitignore"
echo "DIPPER_HOST=$(uname -n)" >"$dir/dipper.env"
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
if stack/lake-reader.sh bucket invalid "$work/reader.json"; then exit 1; fi
grep -qx DIPPER_LAKE_VOLUME=old "$dir/.env"
chmod 644 "$work/reader.json"
if stack/lake-reader.sh bucket s3://fixture/data/ "$work/reader.json"; then exit 1; fi
grep -qx DIPPER_LAKE_VOLUME=old "$dir/.env"
[[ ! -e $dir/actions ]]
chmod 600 "$work/reader.json"
stack/lake-reader.sh bucket s3://fixture/data/ "$work/reader.json"
grep -qx "DIPPER_LAKE_READER_SETTINGS_HOST_PATH=$work/reader.json" "$dir/.env"
grep -qx DIPPER_LAKE_VOLUME= "$dir/.env"
status=0
stack/lake-reader.sh disk restored || status=$?
[[ $status == 7 ]]
grep -qx DIPPER_LAKE_VOLUME=restored "$dir/.env"
grep -qx DIPPER_LAKE_READER_SETTINGS_HOST_PATH= "$dir/.env"
grep -qx DIPPER_LAKE_NETWORK=shared "$dir/.env"
[[ $(grep -cx 'compose up' "$dir/actions") == 2 ]]

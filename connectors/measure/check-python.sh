#!/bin/sh
# NOT FOR MERGE. Runs the tests MEASURE_ARGS names with the profiling plugin.
set -eu
export ANALYTICS_CLIENT_CONFIG="$PWD/tests/client.yaml" PYTHONPATH="$PWD"
. ./measure.env
for i in 1 2 3; do
    s=$(date +%s.%N)
    python -c "import analytics_transformations.build_manifest"
    e=$(date +%s.%N)
    echo "IMPORT $s $e"
done
files=${MEASURE_FILES:-}
[ -n "$files" ] || files=$(python ../../scripts/shard_tests.py files "$MEASURE_SHARD")
rc=0
# shellcheck disable=SC2086
pytest -p measure_plugin --no-loadscope-reorder --durations=0 --durations-min=0.5 -ra ${MEASURE_OPTIONS:-} $files || rc=$?
echo MEASURE-BEGIN
cat /tmp/measure/*.jsonl | gzip -9 | base64 -w 4000
echo MEASURE-END
exit "$rc"

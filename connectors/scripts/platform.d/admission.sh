# shellcheck shell=sh
# summary: Check which runs each Dagster instance admits, without a stack
# targets: local ci

compose build webserver || exit $?
# The installed coordinator reads this checkout's instance files and limits.
docker run --rm --network none -e PYTHONPATH=/workspace/scripts \
    -v "$PWD/scripts:/workspace/scripts:ro" \
    -v "$PWD/deploy/dagster:/workspace/deploy/dagster:ro" \
    analytics-control-plane:local python /workspace/deploy/dagster/check-concurrency.py

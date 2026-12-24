# shellcheck shell=sh
# summary: Start services and wait until they are healthy
# targets: local ci development

check_config() {
    compose run --rm --no-deps --pull never -T \
        --entrypoint analytics-client-config ingestion check /etc/analytics/client.yaml >/dev/null
}

# The running Dagster launches each new run by tag. Never build a candidate
# under that tag until we know it can read the client's settings. A subshell
# keeps the temporary override out of the subsequent compose up.
check_build() (
    live=$(compose config --format json ingestion | python3 -c \
        'import json, sys; print(json.load(sys.stdin)["services"]["ingestion"]["image"])') || exit $?
    candidate=$(python3 -c 'import uuid; print("analytics-ingestion:preflight-" + uuid.uuid4().hex)') || exit $?
    export INGESTION_IMAGE="$candidate"
    trap 'docker image rm "$candidate" >/dev/null 2>&1 || :' EXIT
    compose build ingestion || exit $?
    check_config || exit $?
    docker tag "$candidate" "$live"
)

up_build=--build
if [ "${1:-}" = --no-build ]; then
    up_build=--no-build
    shift
    check_config || exit $?
else
    check_build || exit $?
fi
compose up "$up_build" --detach --wait --wait-timeout 240 "$@"

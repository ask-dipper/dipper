# shellcheck shell=sh
# summary: Start services and wait until they are healthy
# targets: local ci development

up_build=--build
if [ "${1:-}" = --no-build ]; then
    up_build=--no-build
    shift
else
    compose build ingestion || exit $?
fi
# Check the new parser against the mounted client.yaml before replacing any
# running location. Don't start dbt or the warehouse to read one file.
compose run --rm --no-deps --pull never -T \
    --entrypoint analytics-client-config ingestion check /etc/analytics/client.yaml >/dev/null || exit $?
compose up "$up_build" --detach --wait --wait-timeout 240 "$@"

# shellcheck shell=sh
# summary: Run CI checks and integration with cleanup: verify [--base REV | --config-only | --stack-only]
# targets: ci

# --config-only checks the scripts and the Compose configuration, and
# --stack-only runs the stack. CI runs the two, each package and the upgrade
# rehearsal in jobs of their own, side by side (ADR 0083, scripts/ci_lanes.py).
verify_only=
if [ "$#" -eq 1 ] && { [ "$1" = --config-only ] || [ "$1" = --stack-only ]; }; then
    verify_only=$1
    shift
elif [ "$#" -ne 0 ] && { [ "$#" -ne 2 ] || [ "$1" != --base ] || [ -z "$2" ]; }; then
    echo 'Usage: scripts/platform ci verify [--base REV | --config-only | --stack-only]' >&2
    exit 2
fi

# Without a base this is the full check, which runs only in CI (CI is set there).
if [ "$#" -eq 0 ] && [ -z "${CI:-}" ]; then
    echo 'The full check runs only in CI. Here, name a base: verify --base main' >&2
    exit 2
fi

if [ "$verify_only" != --stack-only ]; then
    sh scripts/validate-scripts.sh || exit $?
    sh scripts/validate-config.sh || exit $?
    [ -z "$verify_only" ] || exit 0
fi

if [ "$(uname -s)" = Linux ] && [ -z "${DOCKER_SOCKET_GID:-}" ]; then
    DOCKER_SOCKET_GID=$(stat -c '%g' /var/run/docker.sock)
    export DOCKER_SOCKET_GID
fi

verify_cleanup() {
    verify_rc=$?
    trap - EXIT
    # GitHub throws the machine away after the job.
    [ "$verify_rc" -ne 0 ] || [ "${GITHUB_ACTIONS:-}" != true ] || exit 0
    compose logs --no-color || :
    # Dagster launches run containers outside compose; remove them so that
    # compose can also remove the volumes they mount.
    verify_runs=$(docker ps -aq --filter "label=analytics/project=$ANALYTICS_PROJECT") || verify_runs=
    # shellcheck disable=SC2086 # One container ID per word.
    [ -z "$verify_runs" ] || docker rm -f $verify_runs >/dev/null || :
    # Only the default project keeps named volumes for reuse.
    verify_down=--volumes
    [ "$ANALYTICS_PROJECT" != analytics-ci ] || verify_down=
    # shellcheck disable=SC2086 # Empty when volumes are kept.
    compose down $verify_down || { [ "$verify_rc" -ne 0 ] || verify_rc=1; }
    exit "$verify_rc"
}
trap verify_cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Integration does not make unrelated packages relevant. With no base, in CI,
# this still runs every package and every dbt test.
[ -n "$verify_only" ] || ./scripts/platform ci check "$@" || exit $?
# The upgrade rehearsal has its own project and cleanup (ADR 0075). It goes
# first, so two stacks never run at once. With a base, it runs only for a
# change to what it runs or to the upgrade code; CI rehearses main each night.
verify_upgrade=true
if [ "$#" -eq 2 ]; then
    verify_upgrade=$(python3 scripts/ci_docs.py "$2" | sed -n 's/^upgrade=//p')
fi
if [ -n "$verify_only" ]; then
    :
elif [ "$verify_upgrade" = false ]; then
    echo 'This change leaves the upgrade rehearsal to the nightly run.'
else
    ./scripts/platform ci upgrade || exit $?
fi
# Every image at once; the steps below find them built.
compose --profile toolkit build || exit $?
./scripts/platform ci admission || exit $?
./scripts/platform ci up --no-build || exit $?
./scripts/platform ci smoke || exit $?
./scripts/platform ci load-record || exit $?

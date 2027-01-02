#!/bin/sh
# On Linux, scripts/platform gives Dagster the group that owns Docker's socket,
# which it needs to start runs, unless the shell or the env file names one.
set -eu
socket_work=$(mktemp -d)
trap 'rm -rf "$socket_work"' EXIT
mkdir "$socket_work/bin"
# shellcheck disable=SC2016 # The stand-in expands it.
printf '#!/bin/sh\necho "$SOCKET_SYSTEM"\n' > "$socket_work/bin/uname"
printf '#!/bin/sh\necho 4321\n' > "$socket_work/bin/stat"
chmod +x "$socket_work/bin/uname" "$socket_work/bin/stat"
unset DOCKER_SOCKET_GID
(umask 077 && cp deploy/compose/.env.local.example "$socket_work/env")

# socket_group SYSTEM EXPECTED [NAME=VALUE]
socket_group() {
    socket_found=$(env "SOCKET_SYSTEM=$1" ${3:+"$3"} PATH="$socket_work/bin:$PATH" \
        ANALYTICS_ENV_FILE="$socket_work/env" \
        ./scripts/platform local compose config --format json webserver |
        python3 -c 'import json, sys; print(*json.load(sys.stdin)["services"]["webserver"]["group_add"])')
    if [ "$socket_found" != "$2" ]; then
        echo "Expected group $2 on $1, found: $socket_found" >&2
        exit 1
    fi
}
socket_group Linux 4321
socket_group Darwin 0
socket_group Linux 99 DOCKER_SOCKET_GID=99
echo DOCKER_SOCKET_GID=77 >> "$socket_work/env"
socket_group Linux 77
echo 'Dagster joins the group that owns the Docker socket'

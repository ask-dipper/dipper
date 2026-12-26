#!/bin/sh
# Exercise environment selection without starting a container.
set -eu
entrypoint_source=$(pwd)/scripts/container-entrypoint.sh
entrypoint_fixture=$(mktemp -d)
trap 'rm -rf "$entrypoint_fixture"' EXIT
mkdir "$entrypoint_fixture/bin"
for entrypoint_command in dagster dagster-webserver dagster-daemon; do
    printf '#!/bin/sh\necho executed\n' > "$entrypoint_fixture/bin/$entrypoint_command"
    chmod +x "$entrypoint_fixture/bin/$entrypoint_command"
done
export PATH="$entrypoint_fixture/bin:$PATH"

# Run capacity lives in the instance files; Dagster processes need only an explicit
# environment.
for entrypoint_command in dagster dagster-webserver dagster-daemon; do
    for entrypoint_environment in '' local ci development production invalid; do
        entrypoint_expected=2
        case "$entrypoint_environment" in
            local|ci|development|production) entrypoint_expected=0 ;;
        esac
        env ANALYTICS_ENVIRONMENT="$entrypoint_environment" \
            sh "$entrypoint_source" "$entrypoint_command" \
            > "$entrypoint_fixture/output" 2>&1 && entrypoint_rc=0 || entrypoint_rc=$?
        test "$entrypoint_rc" = "$entrypoint_expected"
        if [ "$entrypoint_expected" = 0 ]; then
            grep -qx executed "$entrypoint_fixture/output"
        elif grep -qx executed "$entrypoint_fixture/output"; then
            echo 'A missing environment reached the workload' >&2
            exit 1
        fi
    done
done
# Database initialization and ordinary diagnostics need no environment.
env -u ANALYTICS_ENVIRONMENT sh "$entrypoint_source" true
env -u ANALYTICS_ENVIRONMENT sh "$entrypoint_source" serve-location example 2>/dev/null && result=0 || result=$?
test "$result" = 2
echo 'Container entrypoint requires an explicit environment for Dagster processes'

# A clean shutdown through Dagster replaces only the code server. A crash
# returns the failing status to Compose. A run must execute exactly once.
export ANALYTICS_ENVIRONMENT=ci
export INVOCATIONS="$entrypoint_fixture/calls"
cat > "$entrypoint_fixture/bin/dagster" <<'SH'
#!/usr/bin/env python3
import os
import signal
import sys
from pathlib import Path

# Dagster maps TERM to its INT handler. An ignored INT would also ignore
# the signal Docker sends to stop the service.
if signal.getsignal(signal.SIGINT) == signal.SIG_IGN:
    sys.exit(18)
calls = Path(os.environ["INVOCATIONS"])
with calls.open("a") as out:
    print(*sys.argv[1:], file=out)
if len(calls.read_text().splitlines()) > 1:
    sys.exit(17)
SH
sh "$entrypoint_source" serve-location example && result=0 || result=$?
test "$result" = 17
test "$(grep -Fxc 'api grpc --lazy-load-user-code -h 0.0.0.0 -p 4000 -m example' "$INVOCATIONS")" = 2
: > "$INVOCATIONS"
cat > "$entrypoint_fixture/bin/mktemp" <<'SH'
#!/bin/sh
dirname "$INVOCATIONS"
SH
chmod +x "$entrypoint_fixture/bin/mktemp"
sh "$entrypoint_source" dagster api execute_run
test "$(cat "$INVOCATIONS")" = 'api execute_run'
echo 'Only a clean code server exit starts another server'

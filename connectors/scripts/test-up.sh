#!/bin/sh
# A failed candidate configuration check must not replace a working stack.
set -eu
calls=$(mktemp)
trap 'rm -f "$calls"' EXIT
compose() {
    echo "$*" >> "$calls"
    case "$1" in
        run) return 1 ;;
    esac
}
if ( . scripts/platform.d/up.sh ); then
    echo 'Started despite a failed configuration check' >&2
    exit 1
fi
grep '^build ingestion$' "$calls" >/dev/null
grep 'analytics-client-config ingestion check /etc/analytics/client.yaml' "$calls" >/dev/null
if grep '^up ' "$calls"; then exit 1; fi

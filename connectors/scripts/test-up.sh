#!/bin/sh
# Model image tags as files containing the image ID. Even a failed check must
# leave the old tag intact: Dagster launches run containers from it.
set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export INGESTION_IMAGE=live
echo old > "$work/live"
compose() {
    case "$1" in
        config) echo '{"services":{"ingestion":{"image":"live"}}}' ;;
        build) echo new > "$work/$INGESTION_IMAGE" ;;
        run)
            grep -q '^new$' "$work/$INGESTION_IMAGE" || return 2
            return "$validation"
            ;;
        up) cat "$work/$INGESTION_IMAGE" > "$work/started" ;;
    esac
}
docker() {
    case "$1" in
        tag) cp "$work/$2" "$work/$3" ;;
        image) rm "$work/$3" ;;
        *) exit 2 ;;
    esac
}
validation=1
if ( . scripts/platform.d/up.sh ); then
    echo 'Started despite a failed configuration check' >&2
    exit 1
fi
grep -q '^old$' "$work/live"
[ "$(ls "$work")" = live ]
validation=0
( . scripts/platform.d/up.sh )
grep -q '^new$' "$work/live"
grep -q '^new$' "$work/started"
[ "$(find "$work" -type f | wc -l)" -eq 2 ]

#!/usr/bin/env bash
# Writes the private blocked-names list the push hook needs (docs/publish-safely.md) into the
# current clone, from the comma-separated DIPPER_BLOCKED_NAMES variable of a cloud environment.
# Without the variable it changes nothing, so a clone that already has the file keeps it.
# Never print the names.
set -euo pipefail

names=$(printf '%s' "${DIPPER_BLOCKED_NAMES:-}" | tr ',' '\n' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e '/^$/d')
if [ -z "$names" ]; then
  exit 0
fi

umask 077
file="$(git rev-parse --path-format=absolute --git-common-dir)/blocked-names"
rm -f "$file"
printf '%s\n' "$names" >"$file"

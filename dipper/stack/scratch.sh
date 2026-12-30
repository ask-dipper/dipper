#!/usr/bin/env bash
# Sourced by test.sh and e2e.sh, which give containers files from a temporary folder. On a Mac,
# Docker runs in a virtual machine that sees only the folders shared with it, and macOS's own
# temporary folder may not be one. Docker then gives the container an empty folder and no error. So
# on a Mac they use a folder under home, unless TMPDIR already names one someone chose.
mac_temporary='^(/private)?(/tmp|/var/folders/[^/]+/[^/]+/T)/?$'
if [[ $(uname -s) == Darwin && ${TMPDIR:-/tmp} =~ $mac_temporary ]]; then
  export TMPDIR=$HOME/.cache/dipper-scratch
  mkdir -p "$TMPDIR"
  # macOS never empties this one, so drop what a stopped run left behind a week ago.
  find "$TMPDIR" -mindepth 1 -maxdepth 1 -mtime +7 -exec rm -rf {} +
fi

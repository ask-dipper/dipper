#!/usr/bin/env bash
# Compose reads this overlay on stdin (-f -). Only names go into YAML. Resolve
# each one from this client, even if the shell has a different warehouse login.
set -euo pipefail
# shellcheck source=stack/private-settings.sh
source "$(dirname "$0")/private-settings.sh"

names=()
cube_setting() {
  case $1 in
    CUBEJS_CACHE_AND_QUEUE_DRIVER) return 0 ;; # The stack fixes this to memory.
    CUBEJS_*|DIPPER_READY_QUERY|SNOWFLAKE_PRIVATE_KEY_BASE64)
      # The parser accepts only shell identifiers. Keep the first assignment.
      if [[ " ${names[*]-} " != *" $1 "* ]]; then
        export "$1=$2"
        names+=("$1")
      fi
      ;;
  esac
}
each_private_setting "${DIPPER_CLIENT_DIR:?}/.env" cube_setting

overlay=$'services:\n  cube:\n    environment:\n      CUBEJS_CACHE_AND_QUEUE_DRIVER: memory'
for name in "${names[@]-}"; do
  [[ -n $name ]] || continue
  overlay+=$'\n'"      $name:"
done
exec "$@" <<<"$overlay"

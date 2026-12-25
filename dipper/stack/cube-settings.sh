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
    CUBEJS_*|DIPPER_READY_QUERY|PGHOST|PGPORT|PGDATABASE|PGUSER|PGPASSWORD|SNOWFLAKE_PRIVATE_KEY_BASE64)
      # The parser accepts only shell identifiers. Keep the first assignment.
      if [[ " ${names[*]-} " != *" $1 "* ]]; then
        export "$1=$2"
        names+=("$1")
      fi
      ;;
  esac
}
each_private_setting "${DIPPER_CLIENT_DIR:?}/.env" cube_setting

# An old login may still be present after switching warehouses.
overlay=$'services:\n  cube:\n    environment:\n      CUBEJS_CACHE_AND_QUEUE_DRIVER: memory'
shopt -s nocasematch
motherduck=false
[[ ${CUBEJS_DB_TYPE:-} != snowflake && ${CUBEJS_DB_DUCKDB_EXTENSIONS:-} == *motherduck* ]] && motherduck=true
for name in "${names[@]-}"; do
  case $name in
    "") continue ;;
    PG*) [[ ${CUBEJS_DB_TYPE:-} == snowflake || $motherduck == true ]] && continue ;;
    # With this token and no database of its own, Cube's DuckDB reads MotherDuck, whatever else is set.
    CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN) [[ $motherduck == true ]] || continue ;;
    CUBEJS_DB_SNOWFLAKE_*|SNOWFLAKE_PRIVATE_KEY_BASE64) [[ ${CUBEJS_DB_TYPE:-} == snowflake ]] || continue ;;
  esac
  overlay+=$'\n'"      $name:"
done
exec "$@" <<<"$overlay"

#!/usr/bin/env bash
# Opt-in development drill only. No default client, connection or database.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
# shellcheck source=stack/private-settings.sh
source stack/private-settings.sh

fail() { echo "$1" >&2; exit 1; }

if [[ $# != 7 || $1 != --development || $4 != --connection || $6 != --reader ]]; then
  fail "Usage: pnpm e2e:snowflake --development ORG-ACCOUNT DATABASE --connection SETUP --reader /absolute/settings-folder"
fi
account=$2
database=$3
connection=$5
reader=$7
identifier='^[A-Z_][A-Z0-9_]*$'
[[ $account =~ ^[A-Z0-9_]+-[A-Z0-9_]+$ && $database =~ $identifier && $connection =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$ ]] ||
  fail "Give an explicit development account, database and setup connection."
[[ $reader == /* && -d $reader && ! -e $reader/client.yaml ]] ||
  fail "Give a dedicated development reader directory, never a client repo."

# Validate only the eight Snowflake settings. Use the same file and parser as
# stack/cube-settings.sh. Keep the key out of the setup and Dipper processes.
names=" "
role=""
user=""
check_reader() {
  [[ $names != *" $1 "* ]] || return 1
  names+="$1 "
  case $1 in
    CUBEJS_DB_TYPE) [[ $2 == snowflake ]] ;;
    CUBEJS_DB_NAME) [[ $2 == "$database" ]] ;;
    CUBEJS_DB_SNOWFLAKE_ACCOUNT) [[ $2 == "$account" ]] ;;
    CUBEJS_DB_SNOWFLAKE_AUTHENTICATOR) [[ $2 == SNOWFLAKE_JWT ]] ;;
    CUBEJS_DB_SNOWFLAKE_WAREHOUSE) [[ $2 =~ $identifier ]] ;;
    CUBEJS_DB_USER) [[ $2 =~ $identifier ]] && user=$2 ;;
    CUBEJS_DB_SNOWFLAKE_ROLE)
      case $2 in PUBLIC|ACCOUNTADMIN|ORGADMIN|SECURITYADMIN|USERADMIN|SYSADMIN) return 1 ;; esac
      [[ $2 =~ $identifier ]] && role=$2 ;;
    SNOWFLAKE_PRIVATE_KEY_BASE64) return 0 ;;
    *) return 1 ;;
  esac
}
each_private_setting "$reader/.env" check_reader || fail "Use only matching development Snowflake reader settings."
for key in CUBEJS_DB_TYPE CUBEJS_DB_NAME CUBEJS_DB_USER CUBEJS_DB_SNOWFLAKE_{ACCOUNT,AUTHENTICATOR,WAREHOUSE,ROLE} SNOWFLAKE_PRIVATE_KEY_BASE64; do
  [[ $names == *" $key "* ]] || fail "Missing reader setting $key."
done

# Pin every session to the selected development target. Only this identity
# creates the schema and grants access. No passwords or key paths in arguments.
setup() {
  snow sql --connection "$connection" --account "$account" --database "$database" --format JSON --stdin 2>/dev/null
}
preflight="SELECT IFF(UPPER(CURRENT_ORGANIZATION_NAME() || '-' || CURRENT_ACCOUNT_NAME()) = '$account'
  AND CURRENT_DATABASE() = '$database' AND UPPER(CURRENT_ROLE()) <> '$role'
  AND UPPER(CURRENT_USER()) <> '$user', 'OK', 'STOP') AS DIPPER_PREFLIGHT;"
if ! setup <<<"$preflight" | grep -E '"DIPPER_PREFLIGHT"[[:space:]]*:[[:space:]]*"OK"' >/dev/null; then
  fail "Check the Snowflake CLI, development account, database and separate setup user and role."
fi

suffix=$(openssl rand -hex 8 | tr '[:lower:]' '[:upper:]')
schema="$database.DIPPER_CHECK_$suffix"
project="dipper-snowflake-$(echo "$suffix" | tr '[:upper:]' '[:lower:]')"
work=$(mktemp -d)
export DIPPER_REPO="$work/snowflake-check" DIPPER_DATA_DIR="$work/data" DIPPER_CUBE_PORT=0
export DIPPER_CLIENT_DIR="$DIPPER_REPO"
compose=(docker compose --env-file /dev/null -p "$project" -f compose.yaml)
created=false
started=false
cleanup() {
  local result=$?
  trap - EXIT
  if $started && ! "${compose[@]}" down --volumes >/dev/null 2>&1; then
    echo "Remove the drill's Docker Compose project $project." >&2
    result=1
  fi
  if $created && ! setup <<<"DROP SCHEMA $schema;" >/dev/null; then
    echo "Cleanup failed. As the setup user on $account, run DROP SCHEMA $schema;" >&2
    result=1
  fi
  rm -rf -- "$work"
  if [[ $result == 0 ]]; then echo "Snowflake drill passed and cleaned up at $(git rev-parse HEAD)."; fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$DIPPER_DATA_DIR/cube-drafts"
node scripts/e2e/snowflake.ts prepare "$DIPPER_REPO" "$schema"
echo "Testing $(git rev-parse HEAD) in $schema using Compose project $project."
setup <<<"CREATE TRANSIENT SCHEMA $schema;" >/dev/null || fail "Could not create the development schema."
created=true

# A wrong primary role or user sees no rows, even if it has broader privileges.
setup >/dev/null <<SQL || fail "Could not seed the disposable schema or grant reader access."
USE SECONDARY ROLES NONE;
CREATE TABLE $schema.ORDER_ROWS AS
$(cat fixtures/snowflake/orders.sql);
CREATE SECURE VIEW $schema.ORDERS AS SELECT * FROM $schema.ORDER_ROWS
  WHERE CURRENT_ROLE() = '$role' AND CURRENT_USER() = '$user';
GRANT USAGE ON SCHEMA $schema TO ROLE $role;
GRANT SELECT ON VIEW $schema.ORDERS TO ROLE $role;
SQL

signing=$(openssl rand -hex 32)
started=true
# Use the dedicated reader's settings, but mount only the generated model.
DIPPER_CLIENT_DIR="$reader" CUBEJS_API_SECRET="$signing" bash stack/cube-settings.sh \
  env DIPPER_CLIENT_DIR="$DIPPER_REPO" "${compose[@]}" -f stack/snowflake.compose.yaml -f - \
  up -d --no-deps --wait cube >/dev/null 2>&1 || fail "The development Cube did not become ready."
address=$("${compose[@]}" port cube 4000)
[[ $address =~ ^127\.0\.0\.1:[1-9][0-9]*$ ]] || fail "Expected one local Cube port."
DIPPER_CUBE_SECRET="$signing" DIPPER_CUBE_URL="http://$address/cubejs-api/v1" \
  CUBEJS_DB_NAME="$database" CUBEJS_DB_TYPE=snowflake \
  node scripts/e2e/snowflake.ts verify "$DIPPER_REPO" "$schema"

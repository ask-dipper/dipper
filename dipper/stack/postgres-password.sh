#!/usr/bin/env bash
# Only inside the one-off Postgres container. A fresh volume gets POSTGRES_PASSWORD_FILE
# from the image entrypoint when it starts. An existing cluster needs a role change first.
set -euo pipefail
if [[ ! -s $PGDATA/PG_VERSION ]]; then
  exit 0
fi

# No published port, no TCP listener. psql hashes the password before sending it over the
# private socket. Its two prompts read the file via stdin without a terminal or a SQL literal.
# The server's log goes to a file: it holds the password's hash when the change fails, and
# stack/up.sh shows what this prints. A server that never started has logged no such thing.
log=$(gosu postgres mktemp)
if ! gosu postgres pg_ctl -D "$PGDATA" -l "$log" -w start -o "-c listen_addresses='' -c unix_socket_directories=/var/run/postgresql"; then
  cat "$log" >&2
  exit 1
fi
trap 'gosu postgres pg_ctl -D "$PGDATA" -m fast -w stop' EXIT
cat "$POSTGRES_PASSWORD_FILE" "$POSTGRES_PASSWORD_FILE" |
  gosu postgres psql -X -w -h /var/run/postgresql -U dipper -d dipper -v ON_ERROR_STOP=1 -c '\password dipper'

#!/usr/bin/env bash
# `dipper host backup [--client <client>] [--to <folder>] [--database -]`: copies what only this machine holds for
# one stack, through stack/client.sh: its Postgres (accounts, usage, pins, alerts, routines, app
# rows) and its data folder (conversations, attachments, drafts). It writes to a new private folder,
# never inside a git repo, and says how to restore it. It reads a running stack and stops nothing.
# With `--database -` it reads the database's pg_dump from its input, for an account without Docker.
set -euo pipefail
umask 077

fail() {
  echo "$1" >&2
  exit "${2:-1}"
}

to=$HOME/.dipper/backups/$COMPOSE_PROJECT_NAME
given=
while (($#)); do
  case "$1 ${2:-}" in
    "--database -") given=true ;;
    "--to "?*) to=$2 ;;
    *) fail "Usage: dipper host backup [--client <client>] [--to <folder>] [--database -]" 2 ;;
  esac
  shift 2
done
[[ $to == /* ]] || to=$PWD/$to

# Only the stack's own database is this script's to copy, over its container's private socket, so no
# password is read or passed here.
if [[ -z ${DIPPER_AUTH_DATABASE_PASSWORD_FILE:-} ]]; then
  fail "DIPPER_AUTH_DATABASE_URL names a database this stack doesn't run. Back it up where it is hosted."
fi
[[ -d $DIPPER_DATA_DIR ]] || fail "There is no data folder $DIPPER_DATA_DIR."
data=$(cd "$DIPPER_DATA_DIR" && pwd -P)

# The first folder on the way that exists says where the backup would land.
parent=$to
while [[ ! -d $parent ]]; do parent=$(dirname "$parent"); done
real=$(cd "$parent" && pwd -P)
if git -c safe.directory="*" -C "$real" rev-parse --git-dir >/dev/null 2>&1; then
  fail "$to is inside a git repo. A backup holds conversations and accounts: choose a folder outside every repo." 2
fi
if [[ $real/ == "$data"/* ]]; then
  fail "$to is inside the data folder it would copy. Choose another folder." 2
fi

mkdir -p "$to"
backup=$to/$(date -u +%Y%m%dT%H%M%SZ)
mkdir "$backup"
staged=$backup/.staged
finish() {
  local code=$?
  rm -rf -- "$staged"
  if ((code != 0)); then
    rm -rf -- "$backup"
    echo "No backup was made." >&2
  fi
}
trap finish EXIT
# Without these, a signal ends the script with the last command's status, which may be 0.
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

if [[ -n $given ]]; then
  cat >"$backup/database.dump"
  # Whoever made it has checked it further.
  [[ $(head -c 5 "$backup/database.dump" | tr -d '\0') == PGDMP ]] || fail "The input isn't a pg_dump archive."
else
  docker compose exec -T postgres pg_dump --username=dipper --dbname=dipper --format=custom \
    >"$backup/database.dump" || fail "Couldn't copy the database. Is the stack running?"
  # A dump that pg_restore can list is whole enough to restore.
  docker compose exec -T postgres pg_restore --list <"$backup/database.dump" >/dev/null ||
    fail "The database copy can't be read back."
fi

# A server may be writing as this reads. GNU tar's exit 1 says only that a file changed meanwhile.
allowed=0
if [[ $(tar --version) == *"GNU tar"* ]]; then allowed=1; fi
archive=$backup/data.tar
tar_or_changed() {
  local code=0
  tar "$@" || code=$?
  ((code <= allowed)) || fail "Couldn't copy $data."
}
tar_or_changed -cf "$archive" --exclude='*.sqlite' --exclude='*.sqlite-wal' --exclude='*.sqlite-shm' \
  --exclude='*.lock' --exclude='home-mirror.duckdb*' --exclude='*/function-results/*.jsonl' -C "$data" .
mkdir "$staged"
# A server may have these open, and copying a file could miss what its write-ahead log holds.
copy_sqlite='
  import { backup, DatabaseSync } from "node:sqlite";
  const [file, copy] = process.argv.slice(1);
  const source = new DatabaseSync(file, { readOnly: true });
  await backup(source, copy);
  source.close();
'
while IFS= read -r -d '' file; do
  relative=${file#"$data"/}
  mkdir -p "$staged/$(dirname "$relative")"
  node --input-type=module -e "$copy_sqlite" "$file" "$staged/$relative"
done < <(find "$data" -type f -name '*.sqlite' -print0)
(cd "$staged" && find . -type f -print0 | tar -rf "$archive" --null -T -)
gzip "$archive"

client=${DIPPER_CLIENT_DIR:-}
settings=${client:+DIPPER_CLIENT_DIR=$(printf %q "$client") }
cat >"$backup/RESTORE.md" <<EOF
# Restore this backup

Stack: $COMPOSE_PROJECT_NAME. Data folder: $data. Run every command from a checkout of the Dipper
release that made it, or a newer one. Test it on an isolated stack first.

1. Stop the web app.
2. Move the current data folder aside, and unpack this one in its place:

   \`\`\`sh
   mv $(printf %q "$data") $(printf %q "$data.before-restore").\$(date +%s)
   (umask 077 && mkdir -p $(printf %q "$data"))
   tar -xpzf $(printf %q "$backup/data.tar.gz") -C $(printf %q "$data")
   \`\`\`

3. Start the stack with \`pnpm dipper host stack${client:+ --client $(printf %q "$client")}\`. Run it even when the stack is
   up: Cube still reads the folder you moved until it restarts.
4. Set the current database aside, and restore this one into an empty one. A database that a newer
   release has changed can't be restored over:

   \`\`\`sh
   ${settings}stack/client.sh docker compose exec -T postgres \\
     psql --username=dipper --dbname=postgres --set=ON_ERROR_STOP=1 \\
     --command="ALTER DATABASE dipper RENAME TO dipper_before_\$(date +%s)" \\
     --command='CREATE DATABASE dipper'
   ${settings}stack/client.sh docker compose exec -T postgres \\
     pg_restore --username=dipper --dbname=dipper --exit-on-error --single-transaction \\
     < $(printf %q "$backup/database.dump")
   \`\`\`

5. Start the web app. Sign in, and open a conversation and an alert from before the backup.

It doesn't hold the client's repo, the .env files, the database password, the source keys, the
warehouse or lake outside the data folder, or Dipper Connectors. Keep their own copies. Dipper fills Home's
copy of its numbers again by itself.
EOF

echo "Backed up $COMPOSE_PROJECT_NAME to $backup"
echo "It holds conversations and accounts. Keep it on encrypted storage. RESTORE.md there says how to restore it."

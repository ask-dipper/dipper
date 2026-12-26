// Puts a copy that left a client's machine back over that client, which `dipper host setup` made
// (docs/new-client.md#get-a-client-back). Nothing is deleted: what was there moves aside first.
import { accountOf } from "../host-setup/account.ts";
import { CONTAINER_USER, placesOf } from "../host-setup/layout.ts";
import type { Machine } from "../host-setup/machine.ts";
import { keep } from "../host-setup/secrets.ts";
import { readSaved } from "../host-setup/setup.ts";

/** What saved AI keys and sign-ins are encrypted with. Every other password can be a new one. */
const KEY_NAME = "DIPPER_AUTH_SECRET";

/**
 * Its words are the client, the restored folder and the time. Root runs it. Only the client's own
 * account writes in the client's folders, where a link could send root elsewhere.
 */
const RESTORE = `
umask 077
c=$1 from=$2 stamp=$3 a=analytics-$1 d=dipper-$1
home=/srv/$c repo=/srv/$c/projects/clients/$c data=/srv/$c/.dipper/clients/$c
dumps=$from/var/cache/$c-backup/dumps
as() { runuser -u "$c" -- env HOME="$home" XDG_RUNTIME_DIR="/run/user/$(id -u "$c")" "$@"; }
volume() { docker volume inspect --format '{{.Mountpoint}}' "\${a}_$1"; }

newest=$(find "$from$home/.dipper/backups/daily" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | sort | tail -n 1)
lake=$(volume lake) state=$(volume ingestion-state)
for each in "$newest/database.dump" "$newest/data.tar.gz" "$dumps/ducklake.dump" "$dumps/dagster.dump" \\
  "$from$repo/dipper.env" "$from$lake" "$from$state"; do
  [[ -e $each ]] || { echo "The copy has no $each." >&2; exit 1; }
done

for postgres in "$d-postgres-1" "$a-postgres-1"; do
  docker start "$postgres" >/dev/null
  for _ in {1..60}; do
    ! docker exec "$postgres" pg_isready --quiet --host=127.0.0.1 || break
    sleep 1
  done
done
as systemctl --user stop "$c-web.service"
# A load has a container of its own, on the same network.
network=$(docker inspect --format '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$a-postgres-1" | head -n 1)
{
  docker ps --format '{{.Names}}' --filter "network=$network"
  docker ps --format '{{.Names}}' --filter "label=com.docker.compose.project=$a"
  docker ps --format '{{.Names}}' --filter "label=com.docker.compose.project=$d"
} | sort -u | { grep -vxE "($d|$a)-postgres-1" || true; } | xargs -r docker stop >/dev/null

# <container> <owner> <database> <dump>
database() {
  sql() { docker exec "$1" psql --quiet --no-align --tuples-only --username="$2" --dbname=postgres --set=ON_ERROR_STOP=1 --command="$3"; }
  if [[ -n $(sql "$1" "$2" "SELECT 1 FROM pg_database WHERE datname = '$3'") ]]; then
    sql "$1" "$2" "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$3'" >/dev/null
    sql "$1" "$2" "ALTER DATABASE $3 RENAME TO $3_before_$stamp"
  fi
  # --create keeps the database's owner, and who else may read it.
  docker exec -i "$1" pg_restore --username="$2" --dbname=postgres --create --exit-on-error <"$4"
}
database "$d-postgres-1" dipper dipper "$newest/database.dump"
database "$a-postgres-1" dagster dagster "$dumps/dagster.dump"
database "$a-postgres-1" dagster ducklake "$dumps/ducklake.dump"

for folder in "$lake" "$state"; do
  [[ ! -e $folder ]] || mv -T "$folder" "$folder.before-restore.$stamp"
  cp -a "$from$folder" "$folder"
done

# <folder>: moves it aside, and unpacks the archive it is given in its place.
unpack() {
  as /bin/bash -ec '[[ ! -e $1 ]] || mv -T "$1" "$1.before-restore.$2"; mkdir -p "$1"; tar -xpf - -C "$1"' unpack "$1" "$stamp"
}
gzip -dc "$newest/data.tar.gz" | unpack "$data"
tar -C "$from$repo" -cf - . | unpack "$repo"

# A restart asks Dagster about running loads unless its whole stack is stopped.
docker ps --quiet --filter "label=com.docker.compose.project=$a" | xargs -r docker stop >/dev/null
`;

/** The line of the settings that gives a name. */
function lineOf(settings: string, name: string): string {
  const line = settings.split("\n").find((each) => each.startsWith(`${name}=`));
  if (line === undefined) {
    throw new Error(`The settings give no ${name}.`);
  }
  return line;
}

/** Puts the copy's data back. The client is stopped afterwards, until setup starts it again. */
export async function restore(
  machine: Machine,
  {
    client,
    from,
    stamp,
  }: { readonly client: string; readonly from: string; readonly stamp: string },
): Promise<void> {
  const { registry, secrets, settings, repo } = placesOf(client);
  if (!machine.exists(registry)) {
    throw new Error(
      `${client} isn't set up on this machine. Run host setup first, with the --offset it had before.`,
    );
  }
  const copied = `${from}${secrets}`;
  if (!machine.exists(`${copied}/web.conf`) || !machine.exists(`${copied}/key.pem`)) {
    throw new Error(`${from} holds no copy of ${client}. Give the folder restic restored to.`);
  }
  // The repo's ports are in its .env, which comes back with it.
  const portOf = async (file: string) =>
    lineOf(await machine.read(`${file}/.env`), "DIPPER_PORT_OFFSET")
      .split("=")[1]
      ?.trim() ?? "";
  const { offset } = await readSaved(machine, registry);
  const before = await portOf(`${from}${repo}`);
  if (before !== String(offset)) {
    throw new Error(
      `The copy uses --offset ${before}, and ${client} was set up here with ${String(offset)}. They must match.`,
    );
  }
  await machine.run("bash", ["-euo", "pipefail", "-c", RESTORE, "restore", client, from, stamp]);

  const uid = Number(await machine.run("id", ["-u", client]));
  const account = accountOf(machine, client, uid);
  // Ingestion reads the keys Dipper saved through this group, which the account can't unpack.
  await account.run(
    "/",
    'chgrp -R "$2" "$1"; find "$1" -type d -exec chmod 2750 {} +',
    [settings, String(CONTAINER_USER)],
    { group: String(CONTAINER_USER) },
  );
  const host = (await machine.run("hostname", ["-s"])).trim();
  await account.run(repo, 'sed -i "s/^DIPPER_HOST=.*/DIPPER_HOST=$1/" dipper.env', [host]);

  const key = lineOf(await machine.read(`${copied}/web.conf`), KEY_NAME);
  const now = (await machine.read(`${secrets}/web.conf`)).trim().split("\n");
  const web = now.map((line) => (line.startsWith(`${KEY_NAME}=`) ? key : line));
  await keep(machine, client, "web", `${web.join("\n")}\n`);
  await keep(machine, client, "source-key", await machine.read(`${copied}/key.pem`));
}

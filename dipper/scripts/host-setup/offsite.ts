// The copy of a client that leaves its machine: one encrypted restic repository with everything a new
// machine needs to run the client again, its passwords included.
import { placesOf } from "./layout.ts";

const BACKUPS = (client: string): string => `/srv/${client}/.dipper/backups/daily`;

/**
 * Root runs it at the end of each backup, from a file only root can change. The lake's catalog is
 * copied before its files: files are only added under a new name, and one that the newest snapshot
 * uses is deleted days later at the earliest, so the catalog never names a file that isn't there.
 */
export const offsiteScript = (client: string): string => `#!/bin/bash
# Written by dipper host setup, for ${client}. Copies the client off this machine with restic.
set -euo pipefail
umask 077
while IFS= read -r line; do export "\${line?}"; done <"$CREDENTIALS_DIRECTORY/${client}-offsite"
export RESTIC_CACHE_DIR=$CACHE_DIRECTORY/restic
work=$CACHE_DIRECTORY/dumps
rm -rf "$work" && mkdir "$work"
trap 'rm -rf "$work"' EXIT

for database in ducklake dagster; do
  docker exec analytics-${client}-postgres-1 pg_dump --username=dagster --dbname=$database \\
    --format=custom >"$work/$database.dump"
  docker exec -i analytics-${client}-postgres-1 pg_restore --list <"$work/$database.dump" >/dev/null
done
newest=$(find ${BACKUPS(client)} -mindepth 1 -maxdepth 1 -type d -name '20*Z' | sort | tail -n 1)
[[ -n $newest ]]
volume() { docker volume inspect --format '{{.Mountpoint}}' "analytics-${client}_$1"; }
paths=("$work" "$newest" ${placesOf(client).repo} ${placesOf(client).secrets}
  "$(volume lake)" "$(volume ingestion-state)")

restic cat config >/dev/null 2>&1 || restic init
restic unlock --quiet
restic backup --quiet --host ${client} --tag dipper "\${paths[@]}"
restic forget --quiet --host ${client} --tag dipper --group-by host --prune \\
  --keep-daily 7 --keep-weekly 5 --keep-monthly 12
restic check --quiet
echo "Copied ${client} off this machine."
`;

/** Runs the script after the backup it extends, so a failed copy is a failed backup. */
export const offsiteUnit = (client: string): string => `[Service]
CacheDirectory=${client}-backup
CacheDirectoryMode=0700
LoadCredentialEncrypted=${client}-offsite
ExecStart=${placesOf(client).offsite}
`;

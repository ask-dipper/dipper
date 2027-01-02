#!/bin/sh
# Faults against a built image: run.sh <image> [part of a test's name].
# No real credentials, client files or connections.
set -eu
cd "$(dirname "$0")"
image=${1:?image}
shift
net=load-drill-$$
docker network create --internal "$net" >/dev/null
trap 'docker rm -fv "$net-db" "$net-worker" >/dev/null 2>&1 || :; docker network rm "$net" >/dev/null' EXIT
docker run -d --name "$net-db" --network "$net" --network-alias postgres --cpus=.5 \
 --memory=540m --tmpfs /var/lib/postgresql:size=256m \
 -e POSTGRES_USER=dagster -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18.7 >/dev/null
for _ in $(seq 1 40); do
 docker exec "$net-db" pg_isready -q -U dagster -h 127.0.0.1 && break
 sleep 1
done
docker run --rm --init --network "$net" --name "$net-worker" --memory=1200m --cpus=1.5 \
 --tmpfs /tmp:mode=1777 --read-only -v "$PWD:/tests:ro" \
 -e DAGSTER_POSTGRES_PASSWORD=fixture \
 --entrypoint sh "$image" -c 'ln -s /worker/node_modules /tmp/node_modules; cp /tests/drill.ts /tmp/drill.ts; exec node /tmp/drill.ts "$@"' drill "$@"

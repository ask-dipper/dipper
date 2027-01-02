#!/bin/sh
# Run against an already-built worker image. No production config or connections.
set -eu
cd "$(dirname "$0")"
net=roster-smoke-$$
docker network create \
 --internal $net
trap 'docker rm -fv "$net-db" "$net-worker" >/dev/null 2>&1 || :; docker network rm "$net"' EXIT
docker run -d \
 --name "$net-db" \
 --network $net \
 --network-alias postgres \
 --cpus=.5 \
 --memory=540m \
 --tmpfs /var/lib/postgresql:size=256m \
 -e POSTGRES_USER=dagster -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18.7
for i in $(seq 1 40); do docker exec "$net-db" pg_isready -U dagster -h 127.0.0.1 && break; sleep 1; done
timeout 160 docker run --rm \
 --init \
 --network $net \
 --name "$net-worker" \
 --memory=1200m \
 --cpus=1 \
 --tmpfs /tmp:mode=1777 \
 --read-only -v "$PWD:/tests:ro" -e DAGSTER_POSTGRES_PASSWORD=fixture -e ROSTER_FIRST=2023-05-09 -e ROSTER_VERSION=test -e ANALYTICS_CLIENT_CONFIG=/tmp/client.yaml -e ROSTER_TIMEZONE=America/Los_Angeles \
 --entrypoint sh "${1:?worker image}" -c 'python /tests/unit.py && python /tests/smoke.py'

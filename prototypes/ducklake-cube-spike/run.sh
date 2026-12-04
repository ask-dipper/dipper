#!/usr/bin/env bash
# PROTOTYPE: wipes ./data and the Postgres container, then runs every check.
set -euo pipefail
cd "$(dirname "$0")"
export LOCAL_LAKE_PATH="$PWD/data/lake/"
STORAGE="${STORAGE:-local}"   # local | s3
if [ "$STORAGE" = s3 ]; then export LAKE_DATA_PATH="s3://lake/"; else export LAKE_DATA_PATH="$LOCAL_LAKE_PATH"; fi
echo "storage: $LAKE_DATA_PATH"

[ -d .venv ] || { uv venv -q --python 3.12 .venv && uv pip install -q --python .venv/bin/python "duckdb<2" "dlt[ducklake]>=1.32" dbt-duckdb requests; }

docker compose down -v -t 1 >/dev/null 2>&1 || true
rm -rf data cube/.cubestore && mkdir -p data/lake  # .cubestore = dev-mode Cube Store data
docker compose up -d --wait postgres s3 >/dev/null
uv run -q --no-project --python 3.12 --with boto3 python -c "import boto3; boto3.client('s3', endpoint_url='http://localhost:7070', aws_access_key_id='spike', aws_secret_access_key='spikesecret', region_name='us-east-1').create_bucket(Bucket='lake')"

.venv/bin/python -c "import lake; lake.connect().execute('CREATE SCHEMA lake.raw'); print('catalog created, format', lake.catalog_version())"
# Read-only catalog logins. `reader` (Cube's login) also gets SELECT on tables DuckLake
# creates later, such as inlined-data tables; `reader_nodefault` gets only today's tables.
docker compose exec -T postgres psql -U lake -q -v ON_ERROR_STOP=1 -c "
  CREATE ROLE reader LOGIN PASSWORD 'reader';
  CREATE ROLE reader_nodefault LOGIN PASSWORD 'reader_nodefault';
  GRANT USAGE ON SCHEMA lake TO reader, reader_nodefault;
  GRANT SELECT ON ALL TABLES IN SCHEMA lake TO reader, reader_nodefault;
  ALTER DEFAULT PRIVILEGES FOR ROLE lake IN SCHEMA lake GRANT SELECT ON TABLES TO reader;"
.venv/bin/python load.py 1
(cd dbt && ../.venv/bin/dbt run --profiles-dir . -q)

docker compose up -d cube >/dev/null
for _ in $(seq 1 90); do curl -sf -m 2 -o /dev/null localhost:4000/readyz && break; sleep 1; done

.venv/bin/python checks.py
.venv/bin/python lockdown.py
.venv/bin/python merge.py
